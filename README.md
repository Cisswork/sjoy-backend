# Video Calling Backend

Node.js (Express 5) + MySQL/MariaDB + Socket.IO. Port **3115**, base path **`/v1`**.
The API contract is the "API flow — auth, user, host" document; this file only lists setup and what differs from it.

## Setup

```bash
npm install
# .env is already created (DB_* point at the hosted database sjoy-db)
npm run db:setup     # tables, sample gifts and coin packages (creates the database only if it is missing)
npm run dev          # http://localhost:3115/v1
```

Development login (`NODE_ENV=development` only): every number gets OTP **123456** (`OTP_DEV_CODE`), also printed in the console.

## API docs

- **Swagger UI:** `/docs` (live: https://sjoybackend.cyberimpulses.com/docs). Click *Authorize*, paste the `accessToken`
  (and `x-dev-key` for dev routes), then *Try it out*. On by default except in production (`API_DOCS=true|false`).
- **OpenAPI JSON:** `/docs/openapi.json`, which Postman can import (Import → Link).
- **[API.md](API.md):** the same reference as one readable file, with parameters, example responses and error codes.
- **[API-app.md](API-app.md):** the same without the admin panel API. Give this one to the mobile app teams.

The source is `src/docs/openapi.js`. After changing a route, update it and run `npm run docs`: it regenerates both
files and fails if a route in `src/routes` is missing from the spec (or the spec lists a route that does not exist).

### Database

The database `sjoy-db` is created in the hosting panel; its user only has rights on that database,
so `db:setup` does not try `CREATE DATABASE` when it already exists. For a local MySQL/MariaDB instead,
point `DB_*` at it; `db:setup` creates the database if the user is allowed to.

## Admin panel API (`/v1/admin`)

The web admin panel (`../sjoy-frontend`) calls these routes. Admins are separate from app users. They sign in
with an email and password, with no OTP, and their token works only on `/v1/admin`.

The first Super Admin is made on the server with the CLI; after that a Super Admin adds, edits, disables and
resets admins in the panel (*Admins*). New and reset passwords are generated and shown once; the admin changes
it in the panel under *My account*. The CLI stays for when nobody can log in:

```bash
npm run admin -- create --email you@example.com --name "Your Name"                    # Super Admin
npm run admin -- create --email mod@example.com --name "Mod Name" --role moderator   # super_admin|finance|moderator|support
npm run admin -- list
npm run admin -- reset-password --email mod@example.com   # new password, signs them out everywhere
npm run admin -- disable --email mod@example.com          # and enable
```

| Role | Can |
| --- | --- |
| Super Admin | everything: also prices and settings, coin packages, gifts, admin accounts and the audit log |
| Moderator | dashboard, users (suspend / block / reactivate), host KYC review and ID documents, reports (read the chat, decide), end live calls and rooms |
| Finance | dashboard, users and hosts read only; payouts (settle, and the bank / UPI details), payments, add / remove coins; sees prices |
| Support | dashboard, users, hosts, payouts, payments, reports and live calls, read only (no ID documents, no bank / UPI details, no reported chats) |

The rules are in `src/services/admin/permissions.js`, and Swagger lists the roles on each route.

- **Login:** `POST /v1/admin/auth/login` returns an `sjadm_…` Bearer token. A session ends after 12 hours,
  or after 2 hours unused. After 5 wrong passwords the account is locked for 15 minutes. The database keeps only
  a SHA-256 of the token.
- **Audit log:** every change is written to `audit_logs` in the same transaction as the change itself: account
  status, host approve/reject, opening a KYC document or a payout's bank / UPI details, payouts paid or rejected,
  price and catalog changes (only the fields that changed, before and after), admin accounts, logins and password
  changes, report decisions, ended calls and rooms, and manual coin changes. Super Admin reads it at `GET /v1/admin/audit-logs`.
- **Payouts** are paid outside the app. `POST /v1/admin/payouts/:id/paid` records the transfer reference (UTR)
  and the rupees sent (`payout_requests.reference`, `paid_amount_inr`, `processed_by`); reject gives the coins
  back to the host's earnings. Both send the host a push.
- **Prices and catalog:** `PATCH /v1/admin/settings` and the coin package / gift routes. Calls, room entries,
  gifts and orders keep the price they started with. Packages and gifts are hidden, never deleted.
- **Reports:** `GET /v1/admin/reports` is the queue (open ones oldest first); every report has a `subject`, the person it
  is about (the reported user, the other side of a reported call, or a room's host). `GET /v1/admin/reports/:id` shows
  the evidence: for a chat, the last 50 messages up to the report, only to Super Admin and Moderator, only if the
  reporter is in that chat, and each opening is audited (`report.chat_view`). `POST /v1/admin/reports/:id/review`
  closes it as `dismissed`, `warned` (the app gets the socket event `account.warning` with the admin's message and a
  push; never who reported), `suspended` or `blocked` (through the normal status change; a stricter status is kept), and
  can close the person's other open reports with the same decision. Each reporter gets a push that it was reviewed.
- **Live:** `GET /v1/admin/live` lists ringing and active calls, live rooms (listeners, gift coins) and match searches.
  `POST /v1/admin/calls/:id/end` and `/rooms/:id/end` need a reason; the apps get `call.ended` with `endReason: "admin"`
  or `room.ended` with `reason: "admin"`. Coins already charged stay charged; room entry fees are not refunded.
- **Manual coins:** `POST /v1/admin/users/:id/coins` adds (`refund` or `correction`) or removes (`correction`) coins with
  a reason. It writes `coin_adjustments` (reason, admin), a wallet ledger row the app shows ("Refund", "Coins added by
  support", "Coins removed by support") and the audit log, in one transaction. It never takes a balance below 0.
  Rolling back the phase 3 migration is refused while `coin_adjustments` has rows.
- **KYC files** are not public. They are served at `GET /v1/admin/hosts/:id/kyc/:kycId/:document` with
  `Cache-Control: no-store`, only to roles that may see them.
- **Client IPs:** the panel forwards the browser's IP in `X-Forwarded-For`. Run the API with `TRUST_PROXY=1`,
  or rate limits and the audit log record the panel's IP for every admin.

## Testing everything end to end

Use a local or throwaway database, never the shared one:

```powershell
$env:BILLING_INTERVAL_SECONDS=3; $env:RING_TIMEOUT_SECONDS=4; npm start
# second terminal
npm run smoke
```

Covers auth, profile, host apply/approve, call billing, reject/cancel/missed,
low-balance auto-end, chat + voice notes (signed links), block, rooms + paid entry + gifts, match, VIP, payouts,
reports, suspension (ends the live call), refresh/logout, and socket events. It creates throwaway accounts.

`npm run smoke:wejoy` (same server running) covers host photos and cover video with admin review (needs ffmpeg,
which `npm install` brings), call ratings, the home feeds and popularity, boost, stage seats, room chat and its moderation,
gifts to a host on a seat, the notice, levels and frames, uploads, banners and the new settings.

`npm run smoke:admin` (same server running) covers the admin API. It covers login and lock-out, sessions,
the Support and Moderator limits, user search and the detail tabs, suspend/block/reactivate (the app then gets
`ACCOUNT_SUSPENDED`), KYC approve/reject, document access, the dashboard, payouts (who sees bank details, paid
with a reference, reject returns the coins), payments, settings, coin packages, gifts, admin accounts, the
audit log, reports review (warn, suspend, close the others, who may read the chat), ending live calls and rooms
(with socket events) and manual coin changes. It creates throwaway admins directly in the database, then disables them; it changes one price
and puts it back.

## Production checklist

- `NODE_ENV=production` (also the default when unset). Fixed OTP and `/v1/dev` routes only exist with `NODE_ENV=development`;
  the server prints a big warning if they are on while `PUBLIC_BASE_URL` is not localhost.
- New random values for `JWT_ACCESS_SECRET`, `OTP_SECRET`, `DATA_ENCRYPTION_KEY` (32+ characters).
  Back up `DATA_ENCRYPTION_KEY`: payout bank/UPI details are encrypted with it (`decryptJson` in `src/lib/secretBox.js`).
- Behind nginx / a load balancer: `TRUST_PROXY=1`, or every user shares one IP for rate limits.
- Run **one** API process. Presence (disconnect timers, the sweep) and Socket.IO rooms are in memory;
  PM2 cluster mode or several instances need a Socket.IO Redis adapter first.
- Back up `storage/private` (KYC documents, voice notes) together with the database.
- `AGORA_APP_ID` and `AGORA_APP_CERTIFICATE` set (see below), or calls have no audio/video.
- ffmpeg for host cover videos. Without it, photo uploads work and video uploads give `VIDEO_PROCESSING_UNAVAILABLE` (503).
  `npm ci` often leaves the optional `ffmpeg-static` without its binary (newer npm skips install scripts, or skips the
  package). Set it up once, outside `node_modules` so later `npm ci` runs keep it, then restart (arm64 servers: `-arm64.gz`):
  `mkdir -p ~/bin && curl -fL -o ~/bin/ffmpeg.gz https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffmpeg-linux-x64.gz && gunzip -f ~/bin/ffmpeg.gz && chmod +x ~/bin/ffmpeg`
  and `FFMPEG_PATH=/home/<site user>/bin/ffmpeg` in `.env`. Or `apt install ffmpeg` (no `FFMPEG_PATH` needed).
- Back up `uploads/` (avatars, host photos and videos, banner and gift files) together with the database.

## Voice and video (Agora)

`src/services/rtc.js` makes Agora tokens (package `agora-token`) from `AGORA_APP_ID` and `AGORA_APP_CERTIFICATE`
(Agora console > project > App ID and Primary Certificate; the project must use "App ID + Token").
The certificate is a secret: it stays in the server `.env`, never in the apps or in git. Without both keys the
server still runs, but `rtc` objects come back with `provider: "pending"` and an empty token (it prints a warning at start).

- Channel = the call or room id (`call_7`, `room_3`). The user joins with their account id as an Agora **user account**
  (`usr_12`): `joinChannelWithUserAccount`, never an int uid.
- Calls: both sides get a publisher token (`POST /v1/calls/:id/rtc`, only while the call is active; also `rtc` in a match result).
- Rooms: host = publisher, listeners = subscriber (`POST /v1/rooms/:id/rtc`). Agora enforces subscriber only after Agora support
  turns on co-host authentication for the project; until then the app keeps a listener's mic off.
- A token lasts 1 hour (`expiresAt`). On Agora's `onTokenPrivilegeWillExpire` the app asks the same `/rtc` route again and calls `renewToken`.
- Billing and ending calls stay on our server; Agora only carries the audio/video.

## Dev-only routes (testing stand-ins for the payment webhook and the admin panel)

Enabled only when `NODE_ENV=development` and `ENABLE_DEV_ROUTES=true`.
Every request needs header `x-dev-key: <DEV_ROUTES_KEY from .env>`.

| Route | Does |
| --- | --- |
| `POST /v1/dev/hosts/:userId/approve` | approve host application |
| `POST /v1/dev/hosts/:userId/reject` `{reason}` | reject host application |
| `POST /v1/dev/payments/orders/:id/mark-paid` | what the payment webhook will do (adds coins / VIP days) |
| `POST /v1/dev/payments/orders/:id/mark-failed` | mark order failed |
| `POST /v1/dev/rooms/:id/paid` `{isPaid}` | make a room paid (needs `roomEntryFeeCoins` set) |
| `POST /v1/dev/payouts/:id/paid` / `reject` | settle a payout (reject credits earnings back) |
| `POST /v1/dev/users/:userId/status` `{status}` | active / suspended / blocked (suspend/block also ends their calls, room, search and sockets) |
| `PATCH /v1/dev/config` | change rates, host share, VIP, room fee |

## Additions to the contract

- `POST /v1/rooms/:id/rtc` — Agora token for a voice room (`role`: `publisher` for host, `subscriber` for listener). The contract has one only for calls.
- `rtc` objects also carry `appId` (the Agora App ID, for `RtcEngineContext`).
- Voice notes are private. `voiceUrl` is a signed link (`/v1/media/voice/...?exp=&sig=`) valid for 24 hours; no auth header needed,
  Range requests work. After it expires the link returns 403 `LINK_EXPIRED`: reload the messages (lists and `chat.message` events
  always carry a fresh link). Avatars stay public under `/uploads`.
- Extra error codes: `ACCOUNT_SUSPENDED` / `ACCOUNT_BLOCKED` (403), `PROFILE_INCOMPLETE` (403, display name missing),
  `HOST_UNAVAILABLE` (409, host offline/busy), `INVALID_STATE` (409, e.g. cancel a call that is not ringing),
  `TOO_MANY_REQUESTS` (429, also after 5 wrong OTP attempts), `INTERNAL` (500).
- Rate limits (429 `TOO_MANY_REQUESTS`, production values; development allows 50x): OTP send 20/h per IP,
  verify/refresh 60/15 min per IP; per account: messages 60/min, voice notes 20/min, new chats 30/min, block 30/min,
  calls 20/min, match 60/min, room create/join 30/min, gifts 60/min, orders 20/h, reports 20/h.
- `GET /v1/hosts/:id` returns 404 when either side has blocked the other (same as the host list).
- Call objects also carry `durationSeconds`, `endReason`, `startedAt`, `endedAt`, `createdAt`, and `hostEarnings` when the viewer is the host.
- Lists return newest first; `nextCursor` is opaque — pass it back as `?cursor=`.
- Match: while `status` is `searching`, the app calls `POST /v1/match/start` again every ~3 s (there is no "offered" socket event).
- A listener removed by the host cannot rejoin that room. A listener is in one room at a time.
- Empty conversations (no message yet) are not listed.
- `POST /v1/auth/otp/verify` also returns `isNewUser` (true when that login created the account).
- The account also carries `gender` (optional, `female` / `male` / `other`, set with `PATCH /v1/me`; `null` clears it),
  `ageConfirmedAt`, `createdAt` and `updatedAt`.
- Host application: needs a display name (`PROFILE_INCOMPLETE`) and the 18+ confirmation (`AGE_NOT_CONFIRMED`);
  applying while one is pending or after approval returns 409 `ALREADY_PENDING` / `ALREADY_APPROVED`. `fullName` 2–64
  characters, `age` 18–80, optional `gender`, each document up to 8 MB. The application status carries `gender` and
  `reviewedAt`; the ID documents are never sent back to the app.

## Socket.IO

Connect with `io('http://<host>:3115', { auth: { token: accessToken } })`.

| Event | Payload |
| --- | --- |
| `chat.message` | `{ conversationId, message }` |
| `call.incoming`, `call.accepted`, `call.rejected`, `call.ended` | the call object |
| `call.low_balance` | `{ callId, coinBalance, ratePerMinute, endsAt }` |
| `match.accepted` | `{ call, rtc }` (to the host) |
| `room.listener_joined` | `{ roomId, listener, listenerCount }` |
| `room.listener_left` | `{ roomId, userId, listenerCount, removed }` |
| `room.ended` | `{ roomId, reason? }` (`reason: "admin"` when an admin ended it) |
| `account.warning` | `{ message }`: an admin's warning after a report; show it to the user |
| `host.verification` | `{ status: "approved" }` or `{ status: "rejected", rejectReason }`: the host application was reviewed; refresh `GET /host/verification` and `GET /me` |
| `room.gift` | `{ roomId, gift, sender, hostId }` |

If an app's socket stays disconnected for `DISCONNECT_GRACE_SECONDS` (60), its active call ends,
it leaves rooms and its live room ends, so nobody is billed for a dead call. Every 15 s the server also
looks for accounts with an open call, room or match search and no socket (after a restart, or an app that
never connected) and starts the same timer, so the app must keep its socket connected during calls and rooms.

## Not done yet (waiting on client decisions)

- **SMS provider** (`src/services/sms.js`): production throws `SMS_NOT_CONFIGURED` until MSG91/Twilio + DLT templates are set.
- **Payment provider**: orders stay `provider: "pending"`; add the webhook that calls `markOrderPaid()` in `src/services/payments.js`.
  Note: iOS/Play store rules may require in-app purchase for coins and VIP.
- **Push**: set `FIREBASE_SERVICE_ACCOUNT_PATH`; without it pushes are only logged.
- **Payout rules**: no minimum payout and no coin-to-rupee rate are set yet; the admin enters the rupees sent.
