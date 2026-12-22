# WeJoy-style update: backend return doc

**For:** the Flutter team (sections 1–4) and whoever deploys the server (section 6).
**Answers:** "WeJoy-style update — backend contract".
**Status:** built and tested on the local test database. App smoke test 426/426, admin smoke test 429/429, new WeJoy smoke test 176/176. The routes match the spec in `API.md` (191 endpoints). The app-only API is in `API-app.md` (119 endpoints), and Swagger is at `/docs`.

The field lists below are short. Full request and response samples are in `API-app.md`.

Two product choices were made:

- **Who can get a room gift:** the room host, or an approved host who sits on a stage seat.
- **Level:** `floor(sqrt(coins / 50))`. Coins here means the lifetime coins spent plus the coins earned. It is worked out again every 15 minutes.

---

## 1. Changes that need an app update

If the app already uses these routes, update these first.

| # | Where | Before | Now |
| --- | --- | --- | --- |
| 1 | `frame` on users, hosts and peers | — | `"king"`, `"queen"`, `"vip"` or **`null`** when there is none (never `""`) |
| 2 | Socket `room.gift` → `hostId` | always the room host | **the recipient** (the room host or a host on a seat). `recipient` is also sent |
| 3 | Sending a room gift | only listeners could send; the host got 403 | **the room host can send too**. Sending to yourself → **400 `VALIDATION`** |
| 4 | `POST /rooms/:id/rtc` → `role` | `host` / `audience` | adds **`speaker`**, someone on a stage seat. They publish like the host. Ask for the token again after `room.seats` moves you on or off a seat |
| 5 | `room.listener_joined` | `{ roomId, listener, listenerCount }` | adds **`user`** (the same Peer as `listener`) |
| 6 | `room.listener_left` | `{ roomId, userId, listenerCount, removed }` | adds **`user`** (Peer). A seat the user had is freed, and `room.seats` follows |
| 7 | `POST /rooms` (create) | room object | **the full room detail** (the same as `GET /rooms/:id`) |
| 8 | `room.updated` | `roomId, isPaid, entryFee, listenerLimit, vipSeats` | adds **`notice`** and **`seatCount`** |

---

## 2. New fields

### 2.1 `GET /config`

| Key | Default | Meaning |
| --- | --- | --- |
| `newHostDays` | 5 | The New tab shows hosts approved in the last this many days |
| `ratingMinCallSeconds` | 60 | Shorter calls cannot be rated |
| `hostMaxPhotos` | 10 | Gallery photos per host. Pending photos count toward this; rejected ones do not |
| `coverVideoMaxSeconds` | 15 | Longest cover video |
| `roomStageSeats` | 15 | Stage seats in every room. Seat numbers are **0-based** |
| `banners` | `[]` | Home banners: `{ id, title, subtitle, imageUrl, action }`. The `action` value means: `wallet`, `vip` or `match` opens that screen; an `https://…` value opens that link; `""` does nothing |

### 2.2 Host card

These fields appear in `GET /hosts`, `GET /hosts/:id`, favorites, the match offer and the call peer (when the peer is an approved host).

| Field | Type | Notes |
| --- | --- | --- |
| `rating` | number \| null | The average of call ratings. `null` before the first rating |
| `ratingCount` | int | |
| `hostApprovedAt` | ISO time \| null | |
| `popularityScore` | number | 0–100 plus the boost. Updated every 15 minutes |
| `level` | int | |
| `languages` | string[] | |
| `isBoosted` | bool | Set by SJoy. A boosted host comes first in For you and Popular |
| `frame` | string \| null | See row 1 above |
| `photos` | string[] | Approved photos only. The first one is the main photo |
| `coverVideoUrl` / `coverThumbUrl` | string \| null | The approved cover video (a 720p MP4) and its poster image |

`level` and `frame` are also on `GET /me` and on every Peer: room host, listeners, seats and chat senders.

### 2.3 `PATCH /me`

New field `languages`: a string array, up to 5. The same language twice (any case) is kept once. `null` or `[]` clears it.

---

## 3. New routes

### 3.1 Host feeds: `GET /hosts?feed=live|foryou|popular|new`

| Feed | Who | Order |
| --- | --- | --- |
| `live` | online hosts | boosted first, then popularity |
| `foryou` | all hosts | online, then busy, then offline; inside each group boosted first, then popularity |
| `popular` | hosts approved more than `newHostDays` ago | boosted first, then popularity |
| `new` | hosts approved in the last `newHostDays` | newest first |

The order can change between pages, because the score is updated every 15 minutes. The feed cursor is a position, so **the same host can appear on two pages: drop duplicates by `id`.** Without `feed`, the old list works as before.

### 3.2 Host photos and cover video (approved hosts only)

| Route | What it does |
| --- | --- |
| `GET /host/media` | My items in every status, with `rejectReason` |
| `POST /host/media` (multipart: `kind` = `photo` \| `video`, `file`) | Upload. Photo: JPG, PNG or WebP, up to 10 MB. Video: MP4, MOV, 3GP, WebM or MKV, up to 100 MB and `coverVideoMaxSeconds` + 1 s. The server makes the MP4 and the poster, which takes a few seconds |
| `PUT /host/media/order` `{ ids }` | Reorder photos. The first photo is the main one |
| `DELETE /host/media/:id` | Delete an item, in any status |

Every upload waits for an admin's approval. Until then the app shows it only to the host, as "pending".

- **Rejection:** the host gets the push `media.rejected` (`data: { mediaId, kind }`), and the push body is the reason. A tap opens My photos.
- **Video:** only one video can wait at a time. Once a new video is approved, it replaces the old cover video.

| Error | When |
| --- | --- |
| `MEDIA_LIMIT` (409) | The host already has `hostMaxPhotos` photos, or a video is already waiting for review |
| `VIDEO_TOO_LONG` (400) | The video is longer than `coverVideoMaxSeconds` + 1 s |
| `UNSUPPORTED_FORMAT` (400) | Not a supported photo or video format |
| `VIDEO_PROCESSING_UNAVAILABLE` (503) | The server cannot process videos right now. Photos still work |

### 3.3 Rate a call: `POST /calls/:id/rating` `{ stars: 1–5, comment? }`

Only the caller can rate, once per call, after the call has ended.

- **Response:** `{ ok, stars, comment, hostRating, hostRatingCount }`. Show the new rating at once.

| Error | When |
| --- | --- |
| `CALL_TOO_SHORT` (400) | The call was shorter than `ratingMinCallSeconds`. Do not show the rating sheet for such calls |
| `ALREADY_RATED` (409) | The call was already rated. Close the sheet |
| `INVALID_STATE` (409) | The call is still ringing or active |
| `NOT_FOUND` (404) | The user was not the caller |

### 3.4 Premium voice rooms

**Room detail (`GET /rooms/:id`)** adds:

| Field | Notes |
| --- | --- |
| `notice` | |
| `seatCount` | |
| `hostGiftCoins` | |
| `seats` | `[{ index, user \| null, muted, mutedByHost, locked, giftCoins }]` |
| `seatRequests` | Filled only for the host; `[]` for everyone else |
| `myRequest` | `{ seat \| null, createdAt }`, or `null` |
| `topGifters` | Top 3: `[{ user, coins }]` |
| `listeners` | |

**Notice:** `PATCH /rooms/:id { notice }`. Host only, up to 200 characters. `null` or `""` clears it.

**Seats.** These routes return the stage after the change, and everyone in the room also gets `room.seats`.

| Route | Who | Returns |
| --- | --- | --- |
| `POST /rooms/:id/seats/request` `{ seat? }` | listener | `{ seats, myRequest }` |
| `POST /rooms/:id/seats/request/cancel` | listener | `{ seats, myRequest }` |
| `POST /rooms/:id/seats/approve` `{ userId, seat? }` | host | `{ seats, seatRequests }` |
| `POST /rooms/:id/seats/leave` | speaker | `{ seats, myRequest }` |
| `POST /rooms/:id/seats/:seat/mute` `{ muted }` | host, or the speaker on that seat | `{ seats }` |
| `POST /rooms/:id/seats/:seat/remove` | host | `{ seats, seatRequests }` |
| `POST /rooms/:id/seats/:seat/lock` `{ locked }` | host | `{ seats, seatRequests }` |

- `approve` also works without a request: it invites a listener straight onto a seat.
- If the host muted a speaker (`mutedByHost`), the speaker cannot unmute themselves (`FORBIDDEN`).

**Chat.**

- **History:** `GET /rooms/:id/messages`, newest first, 50 a page, with a cursor. It holds text, gift, join and system entries.
- **Send:** `POST /rooms/:id/messages { text }`, 1–300 characters, at most one a second.
- **Filter:**
  - Blocked words come back as `***`.
  - A phone number or link → `MESSAGE_BLOCKED` (400).
  - If SJoy muted the user in this room → `CHAT_MUTED` (403).

**Gifts.**

- `POST /rooms/:id/gifts { giftId, recipientId?, count? }`. `count` is 1–99 and the user is charged price × count.
- The gift object adds `animationUrl` (a Lottie JSON file, or `null`) and `fullScreen`.
- `icon` can be an emoji **or an image URL**: check for `http` before showing it as text.
- **Play the gift full screen** when `room.gift.fullScreen` is true. That happens when price × count ≥ 99, or when the gift has an animation.

### 3.5 Socket events (new or changed)

| Event | Payload | Who gets it |
| --- | --- | --- |
| `room.seats` | `{ roomId, seats }` | Room members. Replace the stage; ask for RTC again if you moved on or off a seat |
| `room.seat_request` | `{ roomId, request }` | Room host |
| `room.seat_request_cancelled` | `{ roomId, userId }` | Room host |
| `room.message` | `{ roomId, message }` | Room members (text and system messages; gifts and joins come as `room.gift` and `room.listener_joined`) |
| `room.message_deleted` | `{ roomId, messageId }` | Room members: SJoy deleted a message. Remove it from the list |
| `room.chat_muted` | `{ roomId, muted }` | The user SJoy muted or unmuted in this room |
| `room.gift` | `{ roomId, id, gift, count, totalCoins, fullScreen, sender, recipient, hostId, recipientGiftCoins, topGifters, seats }` | Room members. `id` is the chat entry |
| `room.updated` | adds `notice`, `seatCount` | Room members |

---

## 4. Note for the app build

- `flutter build apk` failed earlier because of a Gradle network error on the build machine (dependency download). It is not an API problem; retry the build with network access to Maven and Google.

---

## 5. Admin panel (sjoy-frontend)

| Where | What is new |
| --- | --- |
| **Host media** (new menu item, with a badge for waiting items) | A queue of host photos and cover videos. Approve, or reject with a reason; the host gets a push. Filters by status and by kind |
| **Hosts & KYC → Approved hosts** | Rating, score, level, boost and approval date columns. Order by popularity or rating |
| **Host page** | A Ranking card with the boost controls (pin to the top, and 0–20 boost points). A media grid with approve and reject |
| **User page** | Level and languages. A **Change frame** form (king, queen, VIP or none) |
| **Prices & settings** | Stage seats; a Host profiles & ranking card; a Room chat filter (blocked words); a **Home banners** tab with image upload; gift icon upload and a gift animation (Lottie) upload |
| **Live now → a room → Chat** | The room chat: delete a message, or mute and unmute a user in that room. It also works for rooms that have ended |
| **Audit log** | Labels and links for the new actions |

**Permissions:**

| Action | Roles |
| --- | --- |
| Boost a host (`hosts.boost`) | Super Admin, Moderator |
| Give a frame (`users.frame`) | Super Admin, Finance |
| Approve or reject media | Same as host review (`hosts.review`) |
| Edit banners and uploads | Same as settings (`settings.edit`) |
| Delete or mute in room chat | Same as ending a room (`live.end`) |

---

## 6. Deploying

Do these in this order. The backend runs as pm2 `sjoy-backend` and the panel as pm2 `sjoy-admin`.

**Backend**

1. **Back up first:** the database, and the `uploads/` folder. `uploads/` now also holds host photos, host videos, banners and gift files.
2. `git pull`, then `npm ci`.
   - ffmpeg for cover videos: `npm ci` often leaves the optional `ffmpeg-static` without its binary (newer npm skips install scripts, or skips the package), and video uploads then give `VIDEO_PROCESSING_UNAVAILABLE`. Once per server, put ffmpeg outside `node_modules` so later deploys keep it: `mkdir -p ~/bin && curl -fL -o ~/bin/ffmpeg.gz https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffmpeg-linux-x64.gz && gunzip -f ~/bin/ffmpeg.gz && chmod +x ~/bin/ffmpeg` (arm64 servers: `-arm64.gz`), then add `FFMPEG_PATH=/home/<site user>/bin/ffmpeg` to `.env`.
   - Or `apt install ffmpeg` as root; then `FFMPEG_PATH` is not needed.
3. `npm run db:migrate`. One migration, `20261221100000_wejoy`. It adds columns and tables, and fills `host_approved_at` for hosts who are already approved.
4. `pm2 restart sjoy-backend`. The first ranking run starts 10 seconds after start, then runs every 15 minutes.
5. **nginx on the API domain:** cover videos can be up to 100 MB, so `client_max_body_size` must be at least `110m`. Check this in the CloudPanel vhost.

**Admin panel**

1. `git pull`, `npm ci`, `npm run build`, then `pm2 restart sjoy-admin`.
2. **nginx on the admin domain:** banner and gift uploads go through the panel, up to 5 MB. `client_max_body_size` must be at least `8m`.

**After deploying**

- Open the admin **Host media** page.
- Add a home banner and check that it shows in `GET /config`.
- Check that `GET /hosts?feed=foryou` returns hosts with the new fields.
