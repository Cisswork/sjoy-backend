# Video Calling Backend

Node.js (Express 5) + MySQL/MariaDB + Socket.IO. Port **3112**, base path **`/v1`**.
The API contract is the "API flow — auth, user, host" document; this file only lists setup and what differs from it.

## Setup

```bash
npm install
# .env is already created; set DB_PASSWORD (and DB_USER if not root)
npm run db:setup     # creates database video_calling, tables, sample gifts and coin packages
npm run dev          # http://localhost:3112/v1
```

Development login: every number gets OTP **123456** (`OTP_DEV_CODE`), also printed in the console.

### Database user

If `root` login fails, create an app user once (run in HeidiSQL / `mariadb.exe -u root -p`):

```sql
CREATE USER 'video_app'@'localhost' IDENTIFIED BY 'choose-a-password';
GRANT ALL PRIVILEGES ON video_calling.* TO 'video_app'@'localhost';
```

Then set `DB_USER=video_app` and `DB_PASSWORD=...` in `.env`.

## Testing everything end to end

```powershell
$env:BILLING_INTERVAL_SECONDS=3; $env:RING_TIMEOUT_SECONDS=4; npm start
# second terminal
npm run smoke
```

144 checks: auth, profile, host apply/approve, call billing, reject/cancel/missed,
low-balance auto-end, chat + voice notes, block, rooms + paid entry + gifts, match, VIP, payouts,
reports, suspension, refresh/logout, and socket events. It creates throwaway accounts in the dev DB.

## Dev-only routes (stand-ins for the admin panel and payment webhook)

Enabled only when `NODE_ENV` is not `production` and `ENABLE_DEV_ROUTES=true`.
Every request needs header `x-dev-key: <DEV_ROUTES_KEY from .env>`.

| Route | Does |
| --- | --- |
| `POST /v1/dev/hosts/:userId/approve` | approve host application |
| `POST /v1/dev/hosts/:userId/reject` `{reason}` | reject host application |
| `POST /v1/dev/payments/orders/:id/mark-paid` | what the payment webhook will do (adds coins / VIP days) |
| `POST /v1/dev/payments/orders/:id/mark-failed` | mark order failed |
| `POST /v1/dev/rooms/:id/paid` `{isPaid}` | make a room paid (needs `roomEntryFeeCoins` set) |
| `POST /v1/dev/payouts/:id/paid` / `reject` | settle a payout (reject credits earnings back) |
| `POST /v1/dev/users/:userId/status` `{status}` | active / suspended / blocked |
| `PATCH /v1/dev/config` | change rates, host share, VIP, room fee |

## Additions to the contract

- `POST /v1/rooms/:id/rtc` — RTC token for a voice room (`role`: `publisher` for host, `subscriber` for listener). The contract has one only for calls.
- Extra error codes: `ACCOUNT_SUSPENDED` / `ACCOUNT_BLOCKED` (403), `PROFILE_INCOMPLETE` (403, display name missing),
  `HOST_UNAVAILABLE` (409, host offline/busy), `INVALID_STATE` (409, e.g. cancel a call that is not ringing),
  `TOO_MANY_REQUESTS` (429, also after 5 wrong OTP attempts), `INTERNAL` (500).
- Call objects also carry `durationSeconds`, `endReason`, `startedAt`, `endedAt`, `createdAt`, and `hostEarnings` when the viewer is the host.
- Lists return newest first; `nextCursor` is opaque — pass it back as `?cursor=`.
- Match: while `status` is `searching`, the app calls `POST /v1/match/start` again every ~3 s (there is no "offered" socket event).
- A listener removed by the host cannot rejoin that room. A listener is in one room at a time.
- Empty conversations (no message yet) are not listed.

## Socket.IO

Connect with `io('http://<host>:3112', { auth: { token: accessToken } })`.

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
it leaves rooms and its live room ends, so nobody is billed for a dead call.

## Not done yet (waiting on client decisions)

- **SMS provider** (`src/services/sms.js`): production throws `SMS_NOT_CONFIGURED` until MSG91/Twilio + DLT templates are set.
- **Payment provider**: orders stay `provider: "pending"`; add the webhook that calls `markOrderPaid()` in `src/services/payments.js`.
  Note: iOS/Play store rules may require in-app purchase for coins and VIP.
- **RTC provider**: `rtc` objects return `provider: "pending"` and an empty token.
- **Push**: set `FIREBASE_SERVICE_ACCOUNT_PATH`; without it pushes are only logged.
- **Admin panel APIs**: the service functions used by the dev routes are ready to reuse.
