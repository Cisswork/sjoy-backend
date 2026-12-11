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

The source is `src/docs/openapi.js`. After changing a route, update it and run `npm run docs`: it regenerates API.md
and fails if a route in `src/routes` is missing from the spec (or the spec lists a route that does not exist).

### Database

The database `sjoy-db` is created in the hosting panel; its user only has rights on that database,
so `db:setup` does not try `CREATE DATABASE` when it already exists. For a local MySQL/MariaDB instead,
point `DB_*` at it; `db:setup` creates the database if the user is allowed to.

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

## Production checklist

- `NODE_ENV=production` (also the default when unset). Fixed OTP and `/v1/dev` routes only exist with `NODE_ENV=development`;
  the server prints a big warning if they are on while `PUBLIC_BASE_URL` is not localhost.
- New random values for `JWT_ACCESS_SECRET`, `OTP_SECRET`, `DATA_ENCRYPTION_KEY` (32+ characters).
  Back up `DATA_ENCRYPTION_KEY`: payout bank/UPI details are encrypted with it (`decryptJson` in `src/lib/secretBox.js`).
- Behind nginx / a load balancer: `TRUST_PROXY=1`, or every user shares one IP for rate limits.
- Run **one** API process. Presence (disconnect timers, the sweep) and Socket.IO rooms are in memory;
  PM2 cluster mode or several instances need a Socket.IO Redis adapter first.
- Back up `storage/private` (KYC documents, voice notes) together with the database.

## Dev-only routes (stand-ins for the admin panel and payment webhook)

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

- `POST /v1/rooms/:id/rtc` — RTC token for a voice room (`role`: `publisher` for host, `subscriber` for listener). The contract has one only for calls.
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
| `room.ended` | `{ roomId }` |
| `room.gift` | `{ roomId, gift, sender, hostId }` |

If an app's socket stays disconnected for `DISCONNECT_GRACE_SECONDS` (60), its active call ends,
it leaves rooms and its live room ends, so nobody is billed for a dead call. Every 15 s the server also
looks for accounts with an open call, room or match search and no socket (after a restart, or an app that
never connected) and starts the same timer, so the app must keep its socket connected during calls and rooms.

## Not done yet (waiting on client decisions)

- **SMS provider** (`src/services/sms.js`): production throws `SMS_NOT_CONFIGURED` until MSG91/Twilio + DLT templates are set.
- **Payment provider**: orders stay `provider: "pending"`; add the webhook that calls `markOrderPaid()` in `src/services/payments.js`.
  Note: iOS/Play store rules may require in-app purchase for coins and VIP.
- **RTC provider**: `rtc` objects return `provider: "pending"` and an empty token.
- **Push**: set `FIREBASE_SERVICE_ACCOUNT_PATH`; without it pushes are only logged.
- **Admin panel APIs**: the service functions used by the dev routes are ready to reuse.
