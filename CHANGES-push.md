# SJoy: push notifications (Firebase) + device tokens

**Date:** 17 Dec 2026
**Applies to:** sjoy-backend (no admin panel change, no database migration)
**Firebase project:** `sjoy-73040`

The backend now sends real push notifications through Firebase Cloud Messaging (FCM). The service-account key was checked against Firebase: it authenticates, and a test message was accepted. Before this change pushes were only written to the log.

---

## 1. Server setup (once)

The key file is a **secret**. It goes only into the backend's `storage/` folder, which git ignores. Never put it in git, docs, chat groups or the mobile apps.

1. Upload the JSON file you downloaded from Firebase (`sjoy-73040-firebase-adminsdk-....json`) to the server as:
   ```
   ~/htdocs/sjoy-backend/storage/firebase/service-account.json
   ```
   Then make it readable only by the backend user:
   ```bash
   chmod 600 storage/firebase/service-account.json
   ```
2. Add this line to the server's `.env`. A relative path starts at the backend folder.
   ```
   FIREBASE_SERVICE_ACCOUNT_PATH=storage/firebase/service-account.json
   ```
3. Deploy and restart:
   ```bash
   git pull
   pm2 restart sjoy-backend --update-env
   pm2 logs sjoy-backend --lines 20 --nostream
   ```
   The log must show `[push] Firebase ready (project sjoy-73040)`. If it shows `Firebase init failed`, the path or the file is wrong.

If this key ever leaks, create a new one in the Firebase console (Project settings → Service accounts), replace the file on the server, and delete the old key there.

---

## 2. Device token API (app)

| Method | Path | When |
|---|---|---|
| PUT | `/me/device` `{ token, platform: "android" \| "ios" }` | After login, on every app start, and in `onTokenRefresh` |
| DELETE | `/me/device` | The user turns notifications off in the app (optional) |
| POST | `/auth/logout` | Logout. It also removes this login's token, so the app does nothing extra. |

How tokens are handled:

- **One token per login.** A new token from Firebase replaces the old one of the same login.
- **Same phone, different account.** If another account saved this token before (for example, the user logged out and a friend logged in), the token moves to the new account. The old account gets nothing on that phone.
- **Only logged-in devices get push.** After logout, or when the login expires (30 days without opening the app), that device gets nothing. An hourly job deletes such tokens.
- **Dead tokens are removed automatically.** These are tokens of an uninstalled app or that Firebase replaced, detected when Firebase refuses them.
- **Suspended accounts** can still save their token, so they hear when they are reinstated.
- **Limit:** 60 calls per hour for save and delete together.

---

## 3. Push notifications the backend sends

Every push has a title and a body (shown by the system), plus `data.type` to decide what a tap opens. All `data` values are strings.

| `data.type` | Other data | When | Android channel |
|---|---|---|---|
| `chat.message` | `conversationId` | New message | `messages` |
| `call.incoming` | `callId`, `callType` | Someone is calling the host. Dropped if it cannot arrive while the call still rings (30 s). | `calls` |
| `host.approved` / `host.rejected` | – | Host application result | `general` |
| `payout.paid` / `payout.rejected` | `payoutId` | Payout request settled | `general` |
| `wallet.credit` | `coins`, `orderId` (purchases only) | Coins added: purchase confirmed, refund or admin credit | `general` |
| `vip` | `vipExpiresAt`, `orderId` (purchases only) | VIP activated (bought or by admin), or ended by admin | `general` |
| `account.status` | `status` | Account suspended, blocked or active again | `general` |
| `account.warning` | – | Warning from SJoy after a report | `general` |
| `report.reviewed` | – | A report the user sent was reviewed | `general` |
| `test` | – | QA test push (§5) | `general` |

The same table is in `API-app.md`.

---

## 4. Flutter checklist

1. Use the Firebase config files of project **`sjoy-73040`**: `google-services.json` for Android and `GoogleService-Info.plist` for iOS.
2. Ask for notification permission. Android 13+ needs `POST_NOTIFICATIONS`; iOS always asks.
3. Create three Android channels with exactly these ids:
   - `calls`: high importance, ringtone sound
   - `messages`
   - `general`
4. Call `PUT /me/device` after login, on app start and in `onTokenRefresh`.
5. On a tap, or a message received while the app is open, route by `data.type` (§3). For `wallet.credit`, `vip` and `account.status`, refresh `GET /me`.
6. **iOS:** push works only after an **APNs key** is uploaded in Firebase (Project settings → Cloud Messaging → Apple app configuration). This needs the client's Apple Developer account.

**Incoming calls (decide in Batch 4).** `call.incoming` arrives as a normal high-priority notification, on the `calls` channel on Android. A full-screen ringing screen while the app is closed needs more work:
- Android: a full-screen call UI.
- iOS: CallKit with Apple VoIP push, which FCM does not send.

This is a Batch 4 decision.

---

## 5. QA: test push

```
POST /dev/push/test        header x-dev-key
{ "userId": "usr_12", "title": "Hello", "body": "Test" }      (title and body optional)
→ { "firebase": true, "devices": 1, "sent": 1, "failed": 0, "removed": 0 }
```

| Result | Meaning |
|---|---|
| `firebase: false` | The server has no working key (see §1) |
| `devices: 0` | That user has no logged-in device with a saved token: the app has not called `PUT /me/device` |
| `failed` / `removed` | Firebase refused the token; dead tokens are deleted (`removed`) |

---

## 6. Checks run

| Check | Result |
|---|---|
| Firebase key | Authenticates with project `sjoy-73040`; the call-push message shape is accepted |
| End to end, real Firebase | Backend started with the key (`Firebase ready`); test push → Firebase refused a fake token → backend deleted it |
| App API tests (`scripts/smoke-test.js`) | 274 / 274 passed (17 new: save, replace, two logins, stop, logout, token moving between accounts, suspended account, validation, dev test route) |
| Admin API tests (`scripts/admin-smoke-test.js`) | 321 / 321 passed (new: hourly cleanup of an expired login's device) |
| API docs vs routes (`npm run docs`) | Match, 124 endpoints (78 in `API-app.md`) |
