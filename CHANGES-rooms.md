# Voice rooms: backend return doc

**For:** the Flutter team
**Answers:** "Voice rooms — backend build spec (Flutter handoff)"
**Status:** done and tested. Every path and field name from spec §10 is kept, so no breaking rename is needed.

The JSON samples below are real responses from the test server. Agora tokens are replaced with `<agora token>`, and the gift list is shortened.

---

## 1. What changed from the old rooms API

If the app already used the rooms API, these are the only things to update.

| # | Change | Before | Now |
| --- | --- | --- | --- |
| 1 | `POST /rooms/:id/rtc` → `role` | `"publisher"` / `"subscriber"` | **`"host"` / `"audience"`** |
| 2 | `room.ended` → `reason` | missing for host end, `"admin"` for admin | **always sent**: `host_ended`, `admin_closed`, `host_left`, `empty` |
| 3 | `GET /rooms/:id` for an ended room | 200 with `status: "ended"` | **404 `NOT_FOUND`** |
| 4 | `POST /rooms/:id/join` response | room + listeners | adds **`coinsCharged`** and **`coinBalance`** |
| 5 | `POST /rooms/:id/gifts` response | gift, coinsCharged, coinBalance | adds **`hostEarningsCredited`** |
| 6 | Room object | no times | adds **`createdAt`** and **`endedAt`** (`null` while live) |
| 7 | Gift object | no flag | adds **`isActive`** (always `true` in the app) |
| 8 | Unknown or hidden gift | 404 `NOT_FOUND` | **400 `VALIDATION`** |
| 9 | Remove / end by someone who is not this room's host | `HOST_NOT_APPROVED` for non-hosts | **403 `FORBIDDEN`** for everyone who is not this room's host |
| 10 | `room.updated` payload | `roomId, isPaid, entryFee` | adds **`listenerLimit`, `vipSeats`**. Also sent when an admin changes the fee or seat settings |
| 11 | Create room | name check only | also checks **18+ confirmation** (`AGE_NOT_CONFIRMED`) |
| 12 | Send gift | 18+ only | also needs a **display name** (`PROFILE_INCOMPLETE`), the same as join |

---

## 2. Routes

Base `/v1`. Every route needs `Authorization: Bearer <accessToken>`.

Every error has this shape:

```json
{ "error": { "code": "INSUFFICIENT_COINS", "message": "Not enough coins. Please recharge." } }
```

### Room object

Used by list, create, detail, join and end.

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string | `room_69` |
| `name` | string | 1–32 characters |
| `status` | `"live"` \| `"ended"` | |
| `isPaid` | bool | `true` only when the room is paid **and** a global fee is set |
| `entryFee` | int | What join charges right now: `0`, or the global `roomEntryFeeCoins` |
| `listenerCount` | int | |
| `listenerLimit` | int \| null | `null` = no limit (global setting) |
| `vipSeats` | int | The last seats of the limit that only VIP members can take |
| `host` | Peer | `{ id, displayName, avatarUrl, isVip }` |
| `createdAt` | ISO time | **new** |
| `endedAt` | ISO time \| null | **new**; `null` while live |

### 2.1 List live rooms: `GET /rooms?cursor=&limit=20`

- Only live rooms, newest first. `limit` is at most 50.
- Rooms of a host blocked either way are hidden.
- Pass `nextCursor` back as `cursor`. `null` means the end of the list.

```json
{
  "items": [
    {
      "id": "room_69",
      "name": "Night talk",
      "status": "live",
      "isPaid": false,
      "entryFee": 0,
      "listenerCount": 0,
      "listenerLimit": null,
      "vipSeats": 0,
      "host": { "id": "usr_701", "displayName": "Maya", "avatarUrl": "", "isVip": false },
      "createdAt": "2026-12-18T09:57:12.440Z",
      "endedAt": null
    }
  ],
  "nextCursor": null
}
```

### 2.2 Create: `POST /rooms` `{ "name": "Night talk" }`

- Approved host only.
- The room always starts `live`, free, with `entryFee: 0`.
- The host's availability becomes `busy`.
- The host's sockets join the room channel automatically.

Response `200`: the room object.

```json
{
  "id": "room_69",
  "name": "Night talk",
  "status": "live",
  "isPaid": false,
  "entryFee": 0,
  "listenerCount": 0,
  "listenerLimit": null,
  "vipSeats": 0,
  "host": { "id": "usr_701", "displayName": "Maya", "avatarUrl": "", "isVip": false },
  "createdAt": "2026-12-18T09:57:12.440Z",
  "endedAt": null
}
```

| Code | HTTP | When |
| --- | --- | --- |
| `HOST_NOT_APPROVED` | 403 | Not an approved host |
| `VALIDATION` | 400 | Empty name, or longer than 32 characters (`"Room name can be at most 32 characters"`) |
| `AGE_NOT_CONFIRMED` | 403 | 18+ not confirmed |
| `PROFILE_INCOMPLETE` | 403 | No display name |
| `ALREADY_IN_CALL` | 409 | The host already has a live room (`"You already have a live room"`) **or** is in a 1:1 call. We use this one code for both cases, not `ROOM_ALREADY_LIVE`. |
| `TOO_MANY_REQUESTS` | 429 | More than 30 creates + joins per minute |

### 2.3 Detail: `GET /rooms/:id`

The room object plus `listeners`. VIP listeners come first, then everyone else in the order they joined.

```json
{
  "id": "room_69",
  "name": "Night talk",
  "status": "live",
  "isPaid": true,
  "entryFee": 20,
  "listenerCount": 2,
  "listenerLimit": null,
  "vipSeats": 0,
  "host": { "id": "usr_701", "displayName": "Maya", "avatarUrl": "", "isVip": false },
  "createdAt": "2026-12-18T09:57:12.440Z",
  "endedAt": null,
  "listeners": [
    { "id": "usr_703", "displayName": "Arjun", "avatarUrl": "", "isVip": false },
    { "id": "usr_702", "displayName": "Ria", "avatarUrl": "", "isVip": false }
  ]
}
```

| Code | HTTP | When |
| --- | --- | --- |
| `NOT_FOUND` | 404 | The room does not exist, **has ended** (`"This room has ended"`), or the host and you blocked each other |

### 2.4 Join: `POST /rooms/:id/join` (body `{}`)

**Money rules:**
1. The server checks that the room is live, nobody is blocked, 18+ is confirmed and you have a name.
2. It saves your seat, **then** charges `entryFee` (`room_entry`) and credits the host's share (`room_entry_earn`).
3. If the charge fails, the seat is rolled back, so you are **not** in the room.

**Other rules:**
- Joining again while still inside charges nothing (`coinsCharged: 0`).
- Leaving and joining again charges again.
- A listener is in one room at a time. Joining room B takes you out of room A, and room A gets `room.listener_left`.
- Your sockets join the room channel automatically. Everyone in the room gets `room.listener_joined`.

Response `200`: the detail object plus **`coinsCharged`** and **`coinBalance`** (your balance after the join).

Paid join, 20 coins:

```json
{
  "id": "room_69",
  "name": "Night talk",
  "status": "live",
  "isPaid": true,
  "entryFee": 20,
  "listenerCount": 2,
  "listenerLimit": null,
  "vipSeats": 0,
  "host": { "id": "usr_701", "displayName": "Maya", "avatarUrl": "", "isVip": false },
  "createdAt": "2026-12-18T09:57:12.440Z",
  "endedAt": null,
  "listeners": [
    { "id": "usr_703", "displayName": "Arjun", "avatarUrl": "", "isVip": false },
    { "id": "usr_702", "displayName": "Ria", "avatarUrl": "", "isVip": false }
  ],
  "coinsCharged": 20,
  "coinBalance": 180
}
```

The same user joining again while inside gets `"coinsCharged": 0, "coinBalance": 180`. A free room always gives `"coinsCharged": 0`.

| Code | HTTP | When |
| --- | --- | --- |
| `AGE_NOT_CONFIRMED` | 403 | |
| `PROFILE_INCOMPLETE` | 403 | |
| `INSUFFICIENT_COINS` | 402 | Not enough coins for the fee. You are not in the room. |
| `ROOM_ENDED` | 409 | |
| `ROOM_FULL` | 409 | Every seat is taken, VIP seats too (`"This room is full"`). |
| `VIP_SEATS_ONLY` | 409 | Only VIP seats are free and the user is not VIP: offer VIP. Added later, see `CHANGES-flutter-gaps.md` §6. |
| `USER_BLOCKED` | 403 | The host and you blocked each other |
| `FORBIDDEN` | 403 | **Not in the spec:** the host removed you from this room (`"The host removed you from this room"`), or you are this room's host |
| `NOT_FOUND` | 404 | |
| `TOO_MANY_REQUESTS` | 429 | More than 30 creates + joins per minute |

### 2.5 Leave: `POST /rooms/:id/leave`

Response `{ "ok": true }`.
- No refund.
- Calling it when you are not inside is fine and returns the same response.
- Everyone in the room gets `room.listener_left` with `removed: false`.

Errors: `NOT_FOUND` 404 (unknown room).

### 2.6 RTC: `POST /rooms/:id/rtc`

Only for the host or a current listener of a **live** room.

Host:

```json
{
  "provider": "agora",
  "appId": "<AGORA_APP_ID>",
  "channel": "room_69",
  "token": "<agora token>",
  "uid": "usr_701",
  "role": "host",
  "expiresAt": "2026-12-18T10:57:12.569Z"
}
```

Listener:

```json
{
  "provider": "agora",
  "appId": "<AGORA_APP_ID>",
  "channel": "room_69",
  "token": "<agora token>",
  "uid": "usr_702",
  "role": "audience",
  "expiresAt": "2026-12-18T10:57:12.578Z"
}
```

**How to join with Agora:**
- Use the live-broadcasting channel profile.
- `role: "host"`: client role broadcaster. `role: "audience"`: client role audience.
- Call `joinChannelWithUserAccount(token, channel, uid)`. `uid` is the user id string, the same as 1:1 calls.
- `channel` is always the room id.
- The token lasts 1 hour. On `onTokenPrivilegeWillExpire`, call `/rtc` again and pass the new token to `renewToken`.

**Audience tokens have no publish rights.** Agora only enforces this when "co-host authentication" is turned on for the project in the Agora console (Agora support enables it). Until then, the app must also keep a listener's mic off.

| Code | HTTP | When |
| --- | --- | --- |
| `NOT_FOUND` | 404 | |
| `ROOM_ENDED` | 409 | |
| `FORBIDDEN` | 403 | Not the host and not inside (`"Join the room first"`) |

### 2.7 Gift catalogue: `GET /gifts`

Active gifts only, in the order the admin set.

```json
{
  "items": [
    { "id": "gft_1", "name": "Rose", "icon": "🌹", "priceCoins": 10, "isActive": true },
    { "id": "gft_2", "name": "Chocolate", "icon": "🍫", "priceCoins": 20, "isActive": true },
    { "id": "gft_3", "name": "Teddy", "icon": "🧸", "priceCoins": 50, "isActive": true },
    { "id": "gft_4", "name": "Crown", "icon": "👑", "priceCoins": 100, "isActive": true }
  ]
}
```

### 2.8 Send gift: `POST /rooms/:id/gifts` `{ "giftId": "gft_1" }`

- Only a listener **inside** this live room can send. The host cannot gift.
- Always one gift, to this room's host.
- The sender's debit (`gift`) and the host's credit (`gift_earn`) happen in one transaction.
- Everyone in the room gets `room.gift`.

```json
{
  "gift": { "id": "gft_1", "name": "Rose", "icon": "🌹", "priceCoins": 10, "isActive": true },
  "coinsCharged": 10,
  "coinBalance": 170,
  "hostEarningsCredited": 4
}
```

| Code | HTTP | When |
| --- | --- | --- |
| `INSUFFICIENT_COINS` | 402 | |
| `FORBIDDEN` | 403 | Not inside the room, or you are the host (`"Only listeners inside this room can send gifts"`) |
| `ROOM_ENDED` | 409 | |
| `VALIDATION` | 400 | Missing or bad `giftId`, or the gift is unknown or hidden (`"This gift is not available"`) |
| `AGE_NOT_CONFIRMED` / `PROFILE_INCOMPLETE` | 403 | |
| `NOT_FOUND` | 404 | Unknown room |
| `TOO_MANY_REQUESTS` | 429 | More than 60 gifts per minute |

### 2.9 Remove listener (host): `POST /rooms/:id/listeners/:userId/remove`

```json
{ "ok": true, "listenerCount": 0 }
```

- Everyone in the room gets `room.listener_left` with `removed: true`, including the removed user.
- The removed user cannot join this room again.

Errors: `FORBIDDEN` 403 (not this room's host), `NOT_FOUND` 404 (unknown room, or that user is not inside), `ROOM_ENDED` 409.

### 2.10 End room (host): `POST /rooms/:id/end`

Response: the full room object with `status: "ended"` and `endedAt`. This is more than the spec's `{ id, status, endedAt }`, but those three fields are there.

```json
{
  "id": "room_69",
  "name": "Night talk",
  "status": "ended",
  "isPaid": false,
  "entryFee": 0,
  "listenerCount": 0,
  "listenerLimit": null,
  "vipSeats": 0,
  "host": { "id": "usr_701", "displayName": "Maya", "avatarUrl": "", "isVip": false },
  "createdAt": "2026-12-18T09:57:12.440Z",
  "endedAt": "2026-12-18T09:57:12.760Z"
}
```

- Everyone is taken out and gets `room.ended` with `reason: "host_ended"`.
- No entry-fee refunds.
- Ending a room that already ended returns it again, with no error.
- The host's availability goes back to what they chose before (`online` or `offline`), unless they are in a 1:1 call.

Errors: `FORBIDDEN` 403 (not this room's host), `NOT_FOUND` 404.

---

## 3. Socket events

- Connect with `auth: { token }`.
- **You do not need to emit anything to subscribe.** The server adds your sockets to the room channel on create and join, and takes them out on leave, remove and end.
- After a reconnect, the server puts your sockets back into every live room you host or sit in.

| Event | Payload | Who gets it |
| --- | --- | --- |
| `room.listener_joined` | `{ roomId, listener: Peer, listenerCount }` | Everyone in the room |
| `room.listener_left` | `{ roomId, userId, listenerCount, removed }` | Everyone in the room. `removed: true` when the host removed them; the removed user gets it too. |
| `room.gift` | `{ roomId, gift, sender: Peer, hostId }` | Everyone in the room |
| `room.updated` | `{ roomId, isPaid, entryFee, listenerLimit, vipSeats }` | Everyone in the room. Sent when an admin makes the room paid or free, or changes the entry fee (paid rooms) or the seat settings (all rooms). People already inside are never charged. |
| `room.ended` | `{ roomId, reason }` | Everyone in the room, then the channel closes |

`room.ended` reasons:

| `reason` | When |
| --- | --- |
| `host_ended` | The host ended it, or the host deleted their account |
| `admin_closed` | SJoy closed it (admin panel), or the host's account was suspended or blocked |
| `host_left` | The host's app was offline (no socket) for `DISCONNECT_GRACE_SECONDS` (default 60 s) |
| `empty` | Nobody was listening for 30 minutes |

Treat any unknown reason like `host_ended`, so a value added later does not break the app.

Samples:

```json
// room.listener_joined
{ "roomId": "room_69", "listener": { "id": "usr_703", "displayName": "Arjun", "avatarUrl": "", "isVip": false }, "listenerCount": 1 }

// room.listener_left (left by themselves)
{ "roomId": "room_69", "userId": "usr_703", "listenerCount": 1, "removed": false }

// room.listener_left (removed by the host)
{ "roomId": "room_69", "userId": "usr_702", "listenerCount": 0, "removed": true }

// room.updated
{ "roomId": "room_69", "isPaid": true, "entryFee": 20, "listenerLimit": null, "vipSeats": 0 }

// room.gift
{
  "roomId": "room_69",
  "gift": { "id": "gft_1", "name": "Rose", "icon": "🌹", "priceCoins": 10, "isActive": true },
  "sender": { "id": "usr_702", "displayName": "Ria", "avatarUrl": "", "isVip": false },
  "hostId": "usr_701"
}

// room.ended
{ "roomId": "room_69", "reason": "host_ended" }
{ "roomId": "room_70", "reason": "host_left" }
```

---

## 4. Global config keys

Read them from `GET /config` (no auth needed).

| Key | Meaning |
| --- | --- |
| `roomEntryFeeCoins` | The one entry fee for every paid room (`null` = not set; then no room can be made paid) |
| `roomListenerLimit` | Seats per room (`null` = no limit) |
| `roomVipSeats` | The last seats of the limit that are kept for VIP members |
| `hostSharePercent` | The host's share of entry fees and gifts (the same as calls, default 40) |

Each room also carries its own current `entryFee`, `listenerLimit` and `vipSeats`, so the app can show the room's values directly.

---

## 5. Auto-end policy (spec §8)

- **Host app gone:** if the host has no socket connection for `DISCONNECT_GRACE_SECONDS` (default 60 s), the room ends with reason `host_left`. A short network drop that reconnects within that time changes nothing.
- **Listener app gone:** after the same time, the listener is taken out (`room.listener_left`, `removed: false`). Nobody stays a "ghost" listener.
- **Empty room:** with no listener for 30 minutes (since the start, or since the last listener left), the room ends with reason `empty`. This stops a host from staying busy forever.
- Otherwise a room stays live until the host ends it or an admin closes it.

The app should keep its socket connected while on a room screen.

---

## 6. Admin side

The admin panel uses these. The app never calls them.

| Action | API |
| --- | --- |
| Global entry fee and seats | `PATCH /admin/settings` `{ roomEntryFeeCoins, roomListenerLimit, roomVipSeats }` |
| Make a live room paid or free | `POST /admin/rooms/:id/entry` `{ "isPaid": true }`. It is named `/entry`, not `/paid`. It is refused (409) while `roomEntryFeeCoins` is not set. |
| Close a room | `POST /admin/rooms/:id/end` `{ "reason": "..." }` → `room.ended` with `admin_closed` |
| Gifts | `GET/POST /admin/gifts`, `PATCH /admin/gifts/:id` (name, icon, priceCoins, isActive, sortOrder). Gifts are hidden, never deleted. |

Every change sends `room.updated` (or `room.ended`) to the rooms it affects.

---

## 7. Where we differ from the spec (please note)

1. **One error code for "already live":** `ALREADY_IN_CALL` covers both "you already have a live room" and "you are in a call". The message tells them apart.
2. **Host share is rounded, not floored.** The rule is `round(price × hostSharePercent / 100)`, the same as calls. With 40% the results are the same for 10 and 20 coins (4 and 8); for 9 coins the host gets 4 (floor would give 3).
3. **After ending a room**, the host goes back to the availability they chose (`online` or `offline`), not always `online`.
4. **Removed users cannot rejoin** the same room (`FORBIDDEN`).
5. **One room at a time** for a listener: joining a second room leaves the first.
6. **VIP seats are built** (global `roomListenerLimit` / `roomVipSeats`, VIP listeners shown first). There is no queue-skipping beyond that, as the spec asks.

---

## 8. Test results (spec §9)

Run on the test server with the automated smoke tests: **app 321/321 passed, admin 323/323 passed.**

| # | Test | Result |
| --- | --- | --- |
| 1 | Host creates a room → it appears on `GET /rooms` with `entryFee: 0` | ✅ |
| 2 | User joins a free room → no wallet change; RTC role `audience` with a valid token | ✅ |
| 3 | Admin makes the room paid with fee 20 → `room.updated`; a new joiner is charged 20 once and gets `coinBalance` | ✅ |
| 4 | Same user, still inside, joins again → no second charge (`coinsCharged: 0`) | ✅ |
| 5 | Leave, then join the paid room again → charged again (402 when coins run out) | ✅ |
| 6 | Not enough coins → `INSUFFICIENT_COINS`, and the user is not in the room | ✅ |
| 7 | Gift → sender charged the price, host earnings + share (`gift_earn`), `room.gift` to the room | ✅ |
| 8 | Host removes a listener → `room.listener_left` with `removed: true` | ✅ |
| 9 | Host ends → listeners and host get `room.ended` (`host_ended`); the room leaves the list; detail is 404 | ✅ |
| 10 | Non-host cannot end or remove (`FORBIDDEN`) | ✅ |
| 11 | Unapproved host cannot create (`HOST_NOT_APPROVED`) | ✅ |

**Also tested:**
- Host earnings show `room_entry_earn` and `gift_earn` in `GET /host/earnings`.
- Fee or seat changes in admin Settings send `room.updated`.
- Admin close sends `admin_closed`.
- The host's app going offline sends `host_left`.
- An empty room ends with `empty`.
- Blocked users cannot see or join the room.
- `ROOM_FULL` and VIP seats work.
- A gift from the host, or of an unknown gift, is refused.
- RTC for an outsider or an ended room is refused.
