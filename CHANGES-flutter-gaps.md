# SJoy: Flutter dynamic gaps 3–7 (backend answer)

**For:** Flutter team (and backend reference)
**Date:** 18 Dec 2026
**Answers:** "Flutter dynamic gaps — items 3–8 (API + UI plan)"
**Applies to:** sjoy-backend (one database migration), admin panel (Reports page)

All the APIs below are built and tested. The sample JSON in this doc is real output from the test server. Field details are also in `API-app.md`.

---

## 1. Answers to your five questions

| # | Question | Answer |
|---|---|---|
| 1 | `GET /users/blocked`? | **Yes**, as you specified. Peer fields plus `isVip` and `blockedAt`. |
| 2 | Notification list + read APIs? | **Yes**: `GET /notifications`, `POST /notifications/:id/read`, `POST /notifications/read-all`, plus socket `notification.new`. The `type` values are the push `data.type` values, not the names in your draft (see §3). |
| 3 | Settings: new route or on `/me`? Which keys? | **New route** `GET/PATCH /me/settings`. v1 has **two keys: `pushEnabled`, `messagePreview`**. The other three are left out (see §4). |
| 4 | Report from Settings: `app`/`support` or email only? | **Option A**: `targetType: "app"`, `targetId: "support"`, `contextType: "settings"`, `contextId: "support"`. `details` is required. |
| 5 | `ROOM_FULL` only, or `VIP_SEATS_ONLY`? | **Both codes.** `VIP_SEATS_ONLY` when only VIP seats are free and the user is not VIP. `ROOM_FULL` when every seat is taken. |

---

## 2. Blocked users (item 3)

```http
GET /v1/users/blocked?cursor=&limit=50
Authorization: Bearer <accessToken>
```

`limit` is 1–100 (default 50).

```json
{
  "items": [
    { "id": "usr_744", "displayName": "Maya", "avatarUrl": "", "isVip": false, "blockedAt": "2026-12-18T11:19:20.652Z" },
    { "id": "usr_746", "displayName": "Ria",  "avatarUrl": "", "isVip": false, "blockedAt": "2026-12-18T11:19:20.620Z" }
  ],
  "nextCursor": null
}
```

- The list has only people **you** blocked, newest block first. It never shows who blocked you.
- `avatarUrl` is `""` when there is no photo. A deleted account shows as `"Deleted user"`; unblocking still works.
- Unblock with `DELETE /users/:id/block`, then reload the list (or remove the row).
- **Errors:** `VALIDATION` (bad `limit` or `cursor`), `UNAUTHORIZED`, `ACCOUNT_SUSPENDED` / `ACCOUNT_BLOCKED`.

---

## 3. Notification list (item 4)

```http
GET  /v1/notifications?cursor=&limit=30      (limit 1–50, default 30)
POST /v1/notifications/:id/read
POST /v1/notifications/read-all
```

### List response

```json
{
  "items": [
    {
      "id": "ntf_80",
      "type": "call.missed",
      "title": "Missed voice call",
      "body": "Asha tried to call you",
      "createdAt": "2026-12-18T11:19:19.978Z",
      "readAt": null,
      "data": { "callId": "call_251", "callType": "voice", "userId": "usr_745" }
    }
  ],
  "nextCursor": null,
  "unreadCount": 1
}
```

### Read responses

- **Read one:** returns `{ "ok": true, "unreadCount": 0 }`.
  - Reading a row that is already read changes nothing.
  - An unknown id, or someone else's, gives `404 NOT_FOUND "Notification not found"`.
- **Read all:** returns `{ "ok": true, "unreadCount": 0 }`.

### Types and where a tap goes

`type` is the same as the push `data.type`, and `data` holds the same ids as the push (all strings). This lets one routing function serve both a push tap and a list tap.

| `type` | `data` | Who | Tap opens |
|---|---|---|---|
| `call.missed` (**new**) | `callId`, `callType`, `userId` (the caller) | Host | Call history, or the caller |
| `host.approved` / `host.rejected` | – | Applicant | Host dashboard / host application |
| `payout.paid` / `payout.rejected` | `payoutId` | Host | Earnings → payouts |
| `wallet.credit` | `coins`, `orderId` (purchases only) | User | Wallet |
| `vip` | `vipExpiresAt`, `orderId` (purchases only) | User | VIP screen |
| `account.status` | `status` | User | Settings / account (refresh `GET /me`) |
| `account.warning` | – | User | Nowhere (show the text) / guidelines |
| `report.reviewed` | – | Reporter | Nowhere |
| `test` | – | QA | Nowhere |

Treat an unknown `type` as "open nothing", so new types later do not break old app versions.

### What is not in the list, and why

| Not saved | Why | Where the app shows it |
|---|---|---|
| Chat messages (`chat.message`) | Each message would be a row and would flood the list | Chat list `unreadCount` (`GET /conversations`) |
| Ringing calls (`call.incoming`) | Useless after the 30 s ring | Push, the socket, and `call.missed` if it was not picked up |
| `room` (from your draft) | The backend sends no room notifications | Room list / room events |

Please drop the `message`, `incoming_call` and `room` row types from the plan.

### Live updates and badge

- **Socket** `notification.new` gives `{ notification, unreadCount }` while the app is open. Put the row at the top and set the badge:

  ```json
  { "notification": { "id": "ntf_80", "type": "call.missed", "title": "Missed voice call", "body": "Asha tried to call you", "createdAt": "2026-12-18T11:19:19.978Z", "readAt": null, "data": { "callId": "call_251", "callType": "voice", "userId": "usr_745" } }, "unreadCount": 1 }
  ```
- **Badge:** use `unreadCount` from the list. `GET /notifications?limit=1` is enough to read it on app start. The read calls also return the new count.
- Rows are saved even when the user turned push off.
- Rows are kept **90 days**. Deleting the account deletes them.

### New push: missed call

The host now gets a `call.missed` push (Android channel `general`) in two cases:
- a call rang out (30 s);
- the caller hung up while it was ringing.

A call the host rejected is not a missed call.

---

## 4. Settings toggles (item 5)

```http
GET   /v1/me/settings
PATCH /v1/me/settings      body: any of the keys → all keys back
```

```json
{ "pushEnabled": true, "messagePreview": true }
```

| Key | Default | What the server does |
|---|---|---|
| `pushEnabled` | `true` | `false`: no push to **any** phone of this account. The notification list still fills. `account.status` (suspended / blocked / active again) and `account.warning` are always pushed. |
| `messagePreview` | `true` | `false`: a chat push says **"New message"** instead of the text. The title stays the sender's name. |

### Errors

| When | Response |
|---|---|
| Unknown key | `400 VALIDATION "Unknown setting: showOnlineStatus"` |
| Empty body | `400 VALIDATION "Send at least one setting"` |
| Not a boolean | `400 VALIDATION` |
| Too many changes | Rate limit 30 per minute |

### Flutter

- Load the settings when Settings opens and after login.
- PATCH each switch right away. On an error, put the switch back and show `error.message`.
- The settings are per **account**, so they are the same on every phone of the account.
- Use `pushEnabled` for the "Push notifications" switch. Keep calling `PUT /me/device` on start as now. `DELETE /me/device` is only for logout-type cases.
- The phone's own notification permission is separate. If the OS permission is off, nothing shows whatever this setting says.
- **Hosts:** with `pushEnabled: false` a host hears no incoming call while the app is closed. Show a short warning on that switch for approved hosts.

### Left out: `showOnlineStatus`, `readReceipts`, `privateProfile`

No feature exists for these, so a switch would do nothing. Please remove the three toggles.
- **Online status:** only hosts have one (online / busy / offline). Users never see each other's status, and a host already controls theirs with `PATCH /host/availability`.
- **Read receipts:** chat has no "seen" ticks. `POST /conversations/:id/read` only clears your own unread count.
- **Private profile:** there is no user profile page that others can open. Only hosts are listed.

If the client wants any of these as a real feature, it is a separate piece of work.

---

## 5. "Report a problem" from Settings (item 6)

```http
POST /v1/reports
```

```json
{
  "targetType": "app",
  "targetId": "support",
  "contextType": "settings",
  "contextId": "support",
  "reason": "Other",
  "details": "The wallet screen stays blank"
}
```

A successful report returns `{ "id": "rpt_145", "status": "open" }`.

| Rule | Error |
|---|---|
| `details` required, at least 5 characters (max 1000) | `400 VALIDATION "Describe the problem (at least 5 characters)"` |
| `targetId`, `contextType`, `contextId` must be exactly as above for `app` | `400 VALIDATION` |
| `contextType: "settings"` only with `targetType: "app"` | `400 VALIDATION` |
| `reason` from the same list as other reports (send `"Other"` unless the user picks one) | `400 VALIDATION` |
| Shares the 20 reports per hour limit | `429 TOO_MANY_REQUESTS` |

### Flutter

- In Settings → "Report a problem", pass these fixed values.
- Make the text box required.
- Keep `supportEmail` from `GET /config` as a second option (`mailto:`) if you like.

### Admin side

The report goes to the same **Reports** page, marked **"App problem"**, with a new filter "A problem with the app". There is no person to act on, so the admin only closes it. The user then gets the usual `report.reviewed` push and list row.

---

## 6. VIP seats (item 7)

`POST /rooms/:id/join` now has two different errors (both HTTP 409):

```json
{ "error": { "code": "VIP_SEATS_ONLY", "message": "This room is full. Only VIP seats are left. Become a VIP member to join." } }
```
```json
{ "error": { "code": "ROOM_FULL", "message": "This room is full" } }
```

| Code | When | App |
|---|---|---|
| `VIP_SEATS_ONLY` | Only the seats kept for VIP members are free, and the user is not VIP | Dialog with **Become VIP** (opens the VIP screen, `GET /vip`) and Cancel |
| `ROOM_FULL` | Every seat is taken, VIP seats too (VIP would not help) | Message only, no VIP button |

**Bug fixed:** before, a non-VIP user who tried a room where every seat was taken was told "Only VIP seats are left". Now that case is `ROOM_FULL`.

### Room tile label

Work out the label from the room fields, which are already in every room object:

```json
{ "listenerCount": 2, "listenerLimit": 2, "vipSeats": 1, "isPaid": false, "entryFee": 0 }
```

- **No limit:** `listenerLimit` is `null`.
- **Seats free for everyone:** `listenerLimit - vipSeats - listenerCount`, when it is above 0.
- **Seats free for VIP members:** `listenerLimit - listenerCount`.
- **"VIP seats only":** the first number is 0 or less and the second is above 0.
- **"Full":** both are 0 or less.

The label is only a hint. The join answer decides, and `room.updated` brings new limits. Always clear the loader on any join error.

---

## 7. Client requirements tracker (item 8)

This one is a Flutter document, so the backend has nothing to change. From the backend side, every API the app uses is live on the development server. The only exception is the SMS provider: every number logs in with the test code until the client gives an SMS account.

---

## 8. Changes at a glance

| Area | Change |
|---|---|
| New routes | `GET /users/blocked`, `GET /notifications`, `POST /notifications/:id/read`, `POST /notifications/read-all`, `GET /me/settings`, `PATCH /me/settings` |
| New socket event | `notification.new { notification, unreadCount }` |
| New push | `call.missed` (host) |
| Push behaviour | Follows `pushEnabled` and `messagePreview`. A push `data` value that is empty is now left out instead of being sent as the text `"null"`. |
| Reports | `targetType: "app"` + `contextType: "settings"` |
| Room join | New error `VIP_SEATS_ONLY`; `ROOM_FULL` now means really full |
| Dev (QA) | `POST /dev/push/test` also adds a `test` row to the list and returns `pushEnabled` and `notificationId`. New `POST /dev/jobs/cleanup-notifications`. |
| Database | New table `notifications`; `users.push_enabled`, `users.message_preview`; `reports` accepts `app` / `settings` |
| Admin panel | Reports: "A problem with the app" filter and label; the detail page handles a report with no person |

---

## 9. Deploy (server)

This change has a **database migration**: run it before restarting.

```bash
cd ~/htdocs/sjoy-backend
git pull
npm run db:migrate          # must print: Migrated ... 20261218000000_notifications_settings.js
pm2 restart sjoy-backend --update-env
pm2 logs sjoy-backend --lines 20 --nostream
```

Admin panel (Reports page change):

```bash
cd ~/htdocs/sjoy-frontend    # wherever sjoy-admin runs from
git pull && npm run build && pm2 restart sjoy-admin
```

Existing users get `pushEnabled: true` and `messagePreview: true`, so nothing changes for them until they touch a switch.

---

## 10. Tests run (local test database)

| Check | Result |
|---|---|
| App smoke test | **362 / 362**. New checks cover the blocked list (order, paging, "not who blocked you", unblock), the notification list (types, missed calls, paging, read / read-all, 404s, socket), settings (defaults, save, unknown key, push off still saves the row), app reports (valid, no details, wrong ids), and `VIP_SEATS_ONLY` vs `ROOM_FULL`. |
| Admin smoke test | **334 / 334**. New checks: app reports in the queue (filter, no person, note, warn refused, close), and the list rows for suspend / reactivate, refund and VIP on/off. |
| Migration | Applied, rolled back and applied again |
| API docs | `npm run docs`: 136 endpoints, routes match the spec |
| Admin panel | TypeScript check passes |
