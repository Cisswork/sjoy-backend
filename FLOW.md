# SJoy: how the whole platform works

**Updated:** 18 Dec 2026
**For:** the Flutter team, QA, the admin panel team and the project owner.
**Scope:** what each feature does end to end: which API the app calls, what the server does, which socket event or push notification goes out, and where the admin panel sees it. Field-level details are in `API-app.md` (apps) and `API.md` (everything, including the admin API).

---

## 1. The parts

| Part | Technology | Where |
| --- | --- | --- |
| User + host app | Flutter (Android + iOS), one app for both roles | Flutter team |
| Backend API | Node.js (Express), MySQL/MariaDB, Socket.IO | `https://sjoybackend.cyberimpulses.com/v1` |
| Admin panel | Next.js | `https://sjoy.cyberimpulses.com` |
| Voice / video | Agora (calls, random match, voice rooms) | Keys only in the server `.env` |
| Push notifications | Firebase Cloud Messaging (project `sjoy-73040`) | Key file only on the server |
| Payments | Razorpay Checkout (coins and VIP) | Keys only in the server `.env` |

**Rule for money:** the server is the only source of truth for coins, call minutes, VIP and host earnings. The app shows what the server says and never adds or removes coins itself.

**Connections the app keeps:**
- REST calls with `Authorization: Bearer <accessToken>`.
- A Socket.IO connection to the same host (no `/v1`): `io(url, { auth: { token } })`. Keep it connected during calls and rooms.
- A Firebase token saved with `PUT /me/device`, so the user gets push when the app is closed.

---

## 2. Roles

| Role | Who | What they can do |
| --- | --- | --- |
| User | Anyone who logs in | Browse hosts, chat, call, random match, join rooms, send gifts, buy coins and VIP, report and block |
| Host | A user whose host application was approved | Everything a user can do, plus: go online/offline, receive calls, create voice rooms, earn, request payouts |
| Admin | Panel accounts (email + password) | Super Admin, Finance, Moderator, Support (see section 15) |

A user becomes a host in the same app: they apply, and an admin approves.

---

## 3. Login and account

```
POST /auth/otp/send   { countryIso, dialCode, phone }      → code sent (valid 5 minutes)
POST /auth/otp/verify { countryIso, dialCode, phone, code, acceptTerms } → accessToken (1 hour) + refreshToken (30 days) + account
On a 401: POST /auth/refresh once, then retry. Logout: POST /auth/logout (also removes this phone's push token).
```

**Terms at sign-up:** the login screen has an "I agree to the Terms & Conditions and Privacy Policy" checkbox. A new number must send `acceptTerms: true`, or verify answers `TERMS_NOT_ACCEPTED` (the code stays valid, so the user ticks the box and taps again). Existing accounts log in without it. The account records which Terms version it accepted and when.

After the first login:
1. `PATCH /me`: display name (required before calls, rooms and gifts), bio (up to 160 characters), gender.
2. `POST /me/avatar`: profile photo.
3. `POST /me/age-confirmation`: 18+ confirmation (required before calls, match, rooms, gifts and the host application).
4. `PUT /me/device`: Firebase token, on every app start and whenever Firebase gives a new token.

**Other account APIs**
- `GET /me`: account, coin balance, VIP status. It also works for suspended or blocked accounts, so the app can show that screen.
- `GET /config`: call rates, VIP price, room fee, support email, and the legal page links with their versions (section 14a).
- `POST /me/terms-acceptance`: when `GET /me` has `mustAcceptTerms: true` (SJoy published new Terms), the app shows the Terms with an "I agree" button that calls this.
- `GET /me/settings` / `PATCH /me/settings`: push switches for the account (`pushEnabled`, `messagePreview`). The same on every phone of the account.
- `GET /notifications`: the in-app notification list with `unreadCount` (details in section 16).
- `GET /me/activity`: the open call and live room, if any. Call it on app start, on resume and after the socket reconnects, so a call or room the app lost track of can be shown again or ended.
- `DELETE /me`: account deletion (app-store rule). The profile is removed at once. The phone number, chats, voice notes, KYC documents, payout details and support tickets are kept for 180 days (IT Rules 2021), then erased by the hourly job. Money, call and report records stay without a name. A banned number stays banned through a keyed fingerprint, never the number itself.
- **Without the app:** the web page `/account/delete` (button on the Delete account page) or `POST /account-deletion/code` + `/account-deletion/confirm`. The number gets an SMS code, then the account is deleted the same way. Deletion codes and login codes are separate.

**Not live yet:** the SMS provider. On the current server every number logs in with a fixed test code. This must change before launch (section 18).

---

## 4. Becoming a host

```
App:   POST /host/verification (multipart): age, full name, ID document, age proof, agreementAccepted
       → status "pending"; documents stored privately (never public URLs)
Admin: Hosts & KYC page → view documents → Approve or Reject (with a reason)
App:   socket host.verification + push (host.approved / host.rejected); refresh GET /host/verification and GET /me
```

- **Host Agreement:** the form shows the Host Agreement (link from `GET /config`) with an "I agree" checkbox; without it the application is refused. When SJoy publishes a new version, `GET /host/verification` has `mustAcceptAgreement: true` and the host accepts it with `POST /host/agreement-acceptance`. Admins see the accepted version on the application.
- Only one application can be under review at a time. A rejected user can apply again.
- The host's age on their card is the age they typed in the application plus the full years since then.
- **Availability:** `PATCH /host/availability { online | offline }`. The server shows **busy** while the host is in a ringing or active call, or a live room. Everyone connected gets `host.availability` when it changes.

---

## 5. Finding hosts

- `GET /hosts`: browse approved hosts. Online hosts come first, then busy, then offline. Filters: search by name, gender, availability. Hosts blocked either way are hidden.
- **Home tabs** (`GET /hosts?feed=`): `live` (online now), `foryou` (online first, then boosted, then by popularity), `popular` (approved more than `newHostDays` ago, by popularity) and `new` (approved in the last `newHostDays` days, newest first).
- Every host card has gallery `photos` (index 0 is the main photo), a `coverVideoUrl` and `coverThumbUrl`, `rating` (null = "New") and `ratingCount`, `level`, `languages`, `frame`, `isBoosted`, `popularityScore` and `hostApprovedAt`.
- `GET /hosts/{id}`: the same card plus total calls and whether you favorited them. Call rates come from `GET /config`.
- **Host photos and cover video** (`/host/media`): a host uploads up to `hostMaxPhotos` photos and one cover video (at most `coverVideoMaxSeconds`, made 720p MP4 with a poster frame by the server). Every upload waits for an admin (Host media page); a rejection sends a push with the reason. A new cover video replaces the old one once approved.
- **Ratings:** after a call of at least `ratingMinCallSeconds`, the caller rates it once (`POST /calls/{id}/rating`, 1-5 stars and an optional comment).
- **Popularity** (every 15 minutes, last 30 days): rating 30 (Bayesian, so a few ratings do not jump), paid minutes 25, repeat callers 15, answered calls 15, gift coins 10, accept rate 5, plus an admin boost of 0-20. Boosted hosts come first in For you and Popular.
- **Levels:** every account has a level from lifetime coins spent plus earned (level n needs 50 x n x n coins), updated every 15 minutes. Admins can give a `king`, `queen` or `vip` frame; VIP members show the vip frame by themselves.
- Favorites: `POST` / `DELETE /hosts/{id}/favorite`, list with `GET /hosts/favorites`.

---

## 6. Chat and voice notes

```
POST /conversations { userId }                      → opens (or returns) the 1-to-1 chat
POST /conversations/{id}/messages { type: "text", text }
POST /conversations/{id}/voice-notes (multipart audio, up to 60 seconds)
GET  /conversations                                 → chat list with last message and unread count
GET  /conversations/{id}/messages                   → history (paged)
POST /conversations/{id}/read                       → mark as read
```

- Both people get socket `chat.message`. The other person also gets a push (`chat.message`, Android channel `messages`).
- Voice notes are served through signed links that expire.
- Blocked users cannot message each other.
- Messages are kept until the account is deleted. The client has not decided a retention period yet.

---

## 7. One-to-one voice and video calls

**Before a call can start:**
- **Caller:** has a name, has confirmed 18+, and has coins for at least one minute.
- **Host:** approved, online, and not in another call or room.
- Neither has blocked the other.

```
1. Caller: POST /calls { calleeId, type: "voice" | "video" }
   → call "ringing", nothing charged yet
   → host gets socket call.incoming + push (call.incoming, channel "calls", valid for the 30 s ring)
   → host shows busy; other callers get HOST_UNAVAILABLE

2. While ringing (30 seconds):
   host accepts   POST /calls/{id}/accept → "active", minute 1 charged now; caller gets call.accepted
   host rejects   POST /calls/{id}/reject (or /end) → "rejected"; caller gets call.rejected
   caller cancels POST /calls/{id}/cancel (or /end) → "cancelled"; both get call.ended
   nobody answers → "missed" after 30 s; both get call.ended

3. Audio/video: both apps call POST /calls/{id}/rtc → Agora appId, channel (call_ID), token, uid; join the channel.
   The token lasts 1 hour; ask /rtc again to renew it.

4. Billing (server): minute 1 at accept, then each next minute at its start.
   If the coins left cannot pay the next minute: call.low_balance to the caller (with the end time),
   then the call ends with endReason insufficient_coins. No partial minutes.

5. End: either side POST /calls/{id}/end → "ended" (hangup); both get call.ended.
   /end works in every state, so it is safe for every "cut" button.
```

**Money per minute:** the caller pays the rate (voice and video are set separately). The host earns the admin's host-share percentage of each minute, and the platform keeps the rest. Current live values: voice 4 coins/min, video 6 coins/min, host share 40%. The admin can change them; a call keeps the rate it started with.

**History:** `GET /calls` shows type, duration, coins charged, and host earnings (host side).

**Missed call:** when a call rings out, or the caller hangs up while it rings, the host gets a `call.missed` push and a row in the notification list ("Asha tried to call you"). A call the host rejected is not a missed call.

**Call statuses:** `ringing`, `active`, `ended`, `rejected`, `cancelled`, `missed`.
**End reasons:** `hangup`, `rejected`, `cancelled`, `missed`, `insufficient_coins`, `admin`.

**Safety nets:**
- If an app's socket stays disconnected for 60 s, its call ends, so nobody pays for a dead call.
- The admin can end any call from the Live page.
- After a crash, `GET /me/activity` returns the open call.

---

## 8. Random video match

```
User: POST /match/start → an offer (a random online host, valid 20 s) or "searching" (call again every ~3 s)
User: POST /match/accept { offerId } → an active video call (minute 1 charged); host gets match.accepted with the call + Agora details
User: POST /match/skip  → the next host     POST /match/decline / /match/cancel → stop
```

- Only approved, online, active hosts who are not blocked either way and not in a call are offered. A host is not offered twice in one search.
- The call then works exactly like section 7 (video rate, billing, end, history, reports).
- The host does not accept a match: an online host is connected straight away. The PDF says "participants can accept or decline"; if the client wants the host to accept too, this needs a change (section 17).

---

## 9. Voice rooms (group audio)

```
Host:     POST /rooms { name, notice? } → live room, host shows busy. One live room per host.
          PATCH /rooms/{id} { notice } → pinned notice (room.updated)
Users:    GET /rooms → live rooms (name, host, listener count, entry fee, seat limit)
          POST /rooms/{id}/join → paid room: the fee is charged on every join (returns coinsCharged, coinBalance)
          POST /rooms/{id}/rtc → Agora: role "host" or "speaker" (on a stage seat) publish, others "audience" (no mic)
          POST /rooms/{id}/leave
Stage:    POST /rooms/{id}/seats/request { seat? }   (listener)  → host gets room.seat_request
          POST /rooms/{id}/seats/approve { userId, seat? } (host, also a direct invite) → room.seats
          POST /rooms/{id}/seats/leave, /seats/{seat}/mute, /seats/{seat}/remove, /seats/{seat}/lock
Chat:     GET /rooms/{id}/messages, POST /rooms/{id}/messages { text } → room.message
Host:     POST /rooms/{id}/listeners/{userId}/remove → that user cannot rejoin this room
          POST /rooms/{id}/end → everyone gets room.ended
```

- **Stage seats:** `roomStageSeats` seats (15 by default). A listener asks for a seat and the host approves, or the host invites a listener straight onto one. Someone on a seat is a speaker and gets a publisher token. The host can mute a speaker (who then cannot unmute), take them off, and lock empty seats. Leaving the room, being removed or the room ending frees the seat.
- **Room screen data:** `GET /rooms/{id}` has the notice, the seats (with the gift coins of each speaker), the host's waiting seat requests (only for the host), the top 3 gifters and the listeners.
- **Room chat:** at most 300 characters, one message a second. Words from `chatBlockedWords` (Settings) show as ***; phone numbers and links are refused. Gifts and joins show in the history too. Admins can delete a message or mute someone in a room's chat (Live → room).
- **Socket events:** `room.listener_joined`, `room.listener_left` (both with the full user), `room.gift`, `room.seats`, `room.seat_request` and `room.seat_request_cancelled` (host only), `room.message`, `room.message_deleted`, `room.chat_muted`, `room.updated` (notice, free or paid, fee or seats changed in Settings), and `room.ended` (reason `host_ended`, `admin_closed`, `host_left` or `empty`).
- **Gifts:** listeners and the host send to the room host or to an approved host on a seat (who then earns the host share). 1-99 of a gift at once. The response says `hostEarningsCredited`.
- **Paid entry:** the admin turns a live room paid or free, using one standard fee (Settings). The fee is charged only when the join succeeds, and the host earns their share.
- **Seat limit and VIP seats:** the admin sets a listener limit. The last N seats are only for VIP members, and VIP listeners are shown first. A join gets `ROOM_FULL` when every seat is taken, and `VIP_SEATS_ONLY` when only VIP seats are free and the user is not VIP (the app offers VIP).
- **Empty room:** a room with no listener for 30 minutes ends by itself, so a host is not left busy.
- **Gone host:** if the host's socket is gone for 60 s, the room ends.
- A listener is in one room at a time. Blocked users cannot see or join each other's rooms.

---

## 10. Gifts

```
GET  /gifts → catalogue (name, icon emoji or image, optional Lottie animationUrl, coin price), managed by admin
POST /rooms/{id}/gifts { giftId, recipientId?, count? } → price x count taken once; the recipient earns their share;
     everyone in the room gets room.gift (with the top gifters and seats)
```

Gifts go to the room host (default) or to an approved host on a stage seat. A gift of 99 coins or more, or with an animation, plays full screen (`fullScreen`).

---

## 11. Coins and payments (Razorpay)

```
GET  /coin-packages → packages set by admin (e.g. ₹99 = 20 coins)
POST /payments/orders { purpose: "coins", packageId }   (VIP: { purpose: "vip" } or POST /vip/orders)
     → pending order + Razorpay order; providerPayload has what Checkout needs (price always from the server)
App: opens Razorpay Checkout with providerPayload
App (success): POST /payments/orders/{id}/confirm { razorpay_order_id, razorpay_payment_id, razorpay_signature }
     → server checks the signature and asks Razorpay; captured → order paid → coins / VIP added
     → otherwise poll GET /payments/orders/{id} until paid
App (closed/failed): POST /payments/orders/{id}/cancel
Razorpay → POST /webhooks/razorpay (signature checked) also pays the order
```

- Coins are added only when Razorpay reports a captured payment of the exact amount. Paying twice is impossible.
- If the money arrives late, even after cancel, the coins are still added. A server check every 5 minutes catches a missed webhook.
- Unpaid orders fail after 24 hours. The server asks Razorpay once more first.
- If Razorpay cannot be reached, the app gets `502 PAYMENT_PROVIDER_ERROR` and the order fails (nothing is charged).
- The user gets a push when paid: `wallet.credit` for coins, `vip` for VIP.
- **Wallet:** `GET /wallet` returns the balance and history. Each row is a purchase, call charge, room entry, gift, VIP, refund or correction, with status pending, success or failed.
- **Order statuses:** `pending`, `paid`, `failed`.

Razorpay setup (keys, webhook) is in `CHANGES-batch4.md`. Play Store / App Store billing is not used for now (see section 18 about store rules).

---

## 12. VIP

- One plan: price and validity days set by the admin (now ₹299 for 30 days). Bought with money through Razorpay, not with coins.
- Buying again adds the days on top of the current expiry.
- **Benefits:** a VIP badge (`isVip` on every person object: profile, chat, rooms) and priority room access (VIP seats, listed first).
- `GET /vip` returns the plan, active or not, and the expiry. `GET /me` always has `vipExpiresAt`, so the app can also show "expired on".
- The admin can activate or deactivate VIP for any user (User detail → VIP). The user gets a push.

---

## 13. Host earnings and payouts

```
Host: GET /host/earnings → balance, today, this month, history (calls, room entries, gifts)
Host: POST /host/payouts { coins, method: "upi" | "bank", details } → earnings held at once; status "pending"
Admin: Payouts page → sees UPI/bank details → pays outside the app → "Mark paid" (amount in ₹ + reference) or "Reject" (coins return)
Host: push payout.paid / payout.rejected
```

- Payout details are stored encrypted.
- There is no minimum payout amount yet, and no fixed coin-to-rupee rate: the admin types the rupees sent. The client should decide both.
- **Payout statuses:** `pending`, `paid`, `rejected`.

---

## 14. Safety: reports and blocks

- **Block:** `POST /users/{id}/block`, undo with `DELETE`. `GET /users/blocked` lists the people you blocked (Settings → Blocked users). Blocked either way means no new chat messages, calls or matches, and each other's profiles and rooms are hidden. A call already in progress is not cut by the block (either side can end it), and a listener already inside the room stays until they leave or the host removes them.
- **Report:** `POST /reports` against a user, a call or a room, with one reason:
  - Harassment or bullying
  - Spam or scam
  - Inappropriate content
  - Impersonation
  - Underage user concern
  - Other
- **Report a problem (Settings):** `POST /reports` with `targetType: "app"`, `targetId: "support"`, `contextType: "settings"`, `contextId: "support"` and the text (required). It goes to the same Reports page, marked "App problem", with no person to act on: the admin only closes it.
- **Admin review (Reports page):** the admin sees the evidence and closes the report with an outcome:
  - **dismissed**
  - **warned:** the user gets `account.warning` (socket + push)
  - **suspended** or **blocked:** the account is stopped at once, open calls and rooms end, and the user gets an `account.status` push
- Each reporter gets a "report reviewed" push. It never says what happened to the other person.
- **Age gate:** 18+ confirmation in the app; hosts must also be 18+ in their application.
- **Legal pages:** Terms, Privacy Policy, Community Guidelines, Host Agreement and Delete account (section 14a).

---

## 14a. Legal pages and Help & Support

**Legal pages.** Five pages, written by a Super Admin in the panel (Legal pages) and served as web pages for the app's WebView:

| Page | Link in `GET /config` | Where the app shows it | Accepted? |
| --- | --- | --- | --- |
| Terms & Conditions | `termsUrl` | Login checkbox, Settings | Yes, at sign-up (`termsVersion`) |
| Privacy Policy | `privacyUrl` | Login checkbox, Settings | With the Terms |
| Community Guidelines | `guidelinesUrl` | Settings, report screen | No |
| Host Agreement | `hostAgreementUrl` | Host application form | Yes, when applying (`hostAgreementVersion`) |
| Delete account | `deleteAccountUrl` | Settings, and the Play Store "account deletion" link. Has a **Delete my account** button (`/account/delete`, no app needed) | No |

- The links are `https://sjoybackend.cyberimpulses.com/pages/<slug>`: plain HTML, light and dark mode, no login, no scripts. `GET /pages` and `GET /pages/{slug}` give the same content as JSON for a native screen.
- The text is Markdown in the editor. `{{supportEmail}}` becomes the support email from Settings.
- A small fix keeps the version. **Publish as a new version** (Terms and Host Agreement only) asks everyone again: `mustAcceptTerms` in `GET /me`, `mustAcceptAgreement` in `GET /host/verification`. The server does not block anyone who has not accepted yet; the app shows the screen.
- The starting texts are drafts. The client (or a lawyer) must check them before launch.

**Help & Support.** A user or host opens a ticket in the app and chats with the SJoy team in it.

```
App:   POST /support/tickets { subject, category, message } → ticket "open"
Admin: Help & support page (badge = tickets waiting for a reply) → reply
App:   socket support.message + push support.reply (also in the notification list) → user writes back
Admin or user: close → "closed". A new message from either side opens it again.
```

- Topics: account, payment, calls, host, safety, other. At most 3 open tickets per account.
- The user sees team replies from "SJoy Support"; the panel shows which admin wrote each one.
- Suspended and blocked accounts can use it too, so they can ask why.
- App APIs: `GET /support/tickets`, `GET /support/tickets/{id}`, `GET/POST /support/tickets/{id}/messages`, `POST /support/tickets/{id}/read`, `POST /support/tickets/{id}/close`.
- Text only for now (no photos).

---

## 15. Admin panel

Login with email and password. The session lasts 12 hours, or until 2 hours without activity. Every change is written to the audit log.

| Page | What it does |
| --- | --- |
| Dashboard | Users, hosts (online/busy), live calls and rooms, revenue, earnings split, pending payouts, daily chart |
| Users | Search and filter (status, role, VIP, deleted). Detail: profile, wallet ledger, calls, payments, reports. Actions: suspend/block/reactivate, add/remove coins (refund or correction), VIP on/off, frame (king, queen, vip) |
| Hosts & KYC | Applications with documents, approve/reject, host stats (calls, minutes, rooms, gifts, earnings, payouts), rating, popularity score, level, boost (on/off and 0-20) |
| Host media | Photos and cover videos waiting for review: approve, or reject with a reason (the host gets a push) |
| Live | Calls and rooms happening now. End a call, end a room, make a room free/paid. Room chat: delete a message, mute someone in that room |
| Payments | Coin and VIP orders, filter by status/type, search by order id, Razorpay order/payment id, or buyer. Paid total |
| Payouts | Requests with UPI/bank details, mark paid or reject |
| Reports | List with reason and status, detail with evidence, close with an outcome. "A problem with the app" filter shows reports sent from the app Settings |
| Help & support | Tickets from users and hosts (waiting for a reply first), chat thread, reply, close/reopen, filter by topic, search |
| Notifications | Send a subject and a message to chosen users/hosts (1 to 100) or to a group: all hosts, all users, everyone (Super Admin and Support). List of sent ones with push counts |
| Settings | Voice/video rates, host share %, VIP name/price/days/benefits, room entry fee, listener limit, VIP seats, stage seats, support email, New-tab days, rating minimum, photo and video limits, chat blocked words. Coin packages, gifts (icon, Lottie animation) and home banners (add, edit, hide) |
| Legal pages | Edit Terms, Privacy Policy, Community Guidelines, Host Agreement and Delete account, with preview; publish a new Terms / Host Agreement version (Super Admin) |
| Admins | Add admins, change role, disable, reset password (Super Admin only) |
| Audit log | Every admin action, with before/after (Super Admin only) |

| Admin role | Can do |
| --- | --- |
| Super Admin | Everything, including the legal pages and sending notifications |
| Finance | Payments, payouts, settings (view), coins and VIP changes, support tickets |
| Moderator | Users' status, host approval and documents, reports, live calls/rooms, room free/paid, support tickets |
| Support | Reply to and close support tickets, send notifications; otherwise view only: dashboard, users, hosts, reports, payments, payouts |

---

## 16. Notifications and background jobs

### Push notifications (`data.type`)

| Type | Who gets it | When | Android channel |
| --- | --- | --- | --- |
| `call.incoming` | Host | Someone calls (dropped if it cannot arrive within the 30 s ring) | `calls` |
| `call.missed` | Host | A call rang out, or the caller hung up while it rang | `general` |
| `chat.message` | Other person | New message | `messages` |
| `host.approved` / `host.rejected` | Applicant | Admin decided | `general` |
| `wallet.credit` | User | Coins bought, refunded or added by admin | `general` |
| `vip` | User | VIP bought, or switched on/off by admin | `general` |
| `payout.paid` / `payout.rejected` | Host | Admin settled a payout | `general` |
| `account.status` | User | Suspended, blocked or active again | `general` |
| `account.warning` | User | Warning after a report | `general` |
| `report.reviewed` | Reporter | Their report was closed | `general` |
| `support.reply` | User / host | SJoy Support replied in a ticket (`ticketId`) | `general` |
| `support.closed` | User / host | SJoy Support closed a ticket (`ticketId`) | `general` |
| `announcement` | Chosen users/hosts, or a group | An admin sent a notification from the panel (the title and body are the message) | `general` |
| `media.rejected` | Host | An admin did not approve a photo or the cover video (the body is the reason) | `general` |

Push goes only to phones that are logged in and saved a token. Logout removes the token. iOS also needs an APNs key in Firebase.

**Push settings** (`PATCH /me/settings`): with `pushEnabled` off nothing is pushed, except `account.status` and `account.warning`. With `messagePreview` off a chat push says "New message" instead of the text.

### Notification list (in the app)

Every push type above except `chat.message` and `call.incoming` is also saved in the user's list (`GET /notifications`), with the same type and data, even when push is off. Chats have their own unread counts, and a ringing call is over in 30 seconds, so those two are not saved.

- `GET /notifications`: newest first, with `unreadCount` for the badge.
- `POST /notifications/{id}/read` and `POST /notifications/read-all`.
- Socket `notification.new` brings a new row while the app is open.
- Rows are kept 90 days. Deleting the account deletes them.

### Background jobs (server)

| Every | Job |
| --- | --- |
| 2 seconds | Ring timeout (missed calls) and per-minute call billing |
| 15 seconds | Ends calls and rooms of apps whose socket has been gone for 60 s |
| 1 minute | Ends voice rooms with no listener for 30 minutes |
| 5 minutes | Asks Razorpay about unpaid orders from the last 30 minutes |
| 15 minutes | Host popularity scores (last 30 days) and every account's level |
| 1 hour | Removes old logins and push tokens; fails orders unpaid for 24 h; 180 days after a deletion, erases the phone number, chats, voice notes, KYC files, payout details and support tickets; deletes notifications older than 90 days |

---

## 17. PDF scope check

Everything in the proposal's functional scope (sections 4–8) is built in the backend and the admin panel.

| PDF section | Status |
| --- | --- |
| 4.1 OTP login, profiles, host verification, availability, browse hosts, push | Done. SMS provider not connected yet (client account needed) |
| 4.2 Chat, voice notes, chat list with unread, block, report | Done |
| 4.3 Voice/video calls, accept/reject, per-minute billing, low balance, auto end, history | Done in backend. Call controls (mute, camera, speaker) and the incoming-call screen are in the Flutter app |
| 4.4 Voice rooms: public, listen-only, host removes, entry fee shown, records for admin | Done |
| 4.5 Random match: rule-based queue, accept/decline/skip/end, blocked and suspended excluded | Done for the user side. The host does not accept/decline (see below) |
| 5 VIP: one plan, badge, priority room access, status and validity, admin control | Done |
| 6 Coins, ledger, rates, host share, earnings, payouts, paid entry, gifts, room revenue share | Done. Payment gateway: Razorpay |
| 7 Reports, suspend/block, report list, age gate, legal links | Done. Legal pages are written in the admin panel; Terms accepted at sign-up, Host Agreement when applying; Help & Support tickets |
| 8 Admin panel modules | Done. Call history is per user (User detail); there is no single list of all calls |
| 11 Roles, server-side validation, no double charges, audit log, room capacity, data retention | Done. Message retention period not decided |

**Points to confirm with the client:**
1. **Random match, host side:** should the host also accept or decline a match, or stay connected straight away as now?
2. **Admin call history:** is per-user call history enough, or is an "All calls" page wanted?
3. **Chat retention:** how long to keep messages (PDF section 15). Now: until the account is deleted.
4. **Payouts:** minimum payout amount, and coin-to-rupee rate.

---

## 18. Before launch

| Item | Why | Owner |
| --- | --- | --- |
| SMS/OTP provider | Now every number logs in with a fixed test code: anyone could log in as anyone | Client account + backend |
| `NODE_ENV=production` on the server | Turns off the test code, `/dev` routes and the dev key | Server |
| New `DEV_ROUTES_KEY` | The current one was shared in chat | Server |
| Razorpay keys + webhook, then a real test payment | Payments are coded and tested against a local copy of Razorpay only | Client + backend |
| Store rules for in-app purchases | Apple (and Google, without its India alternative-billing program) expect their own billing for coins/VIP; Razorpay-only may be rejected | Client decision |
| APNs key in Firebase | iPhone push | Client / Flutter |
| Agora production plan | Capacity (the PDF baseline is 50 concurrent calls) and cost | Client |
| Server `.env` checks | `DISCONNECT_GRACE_SECONDS=60` (not 0), `TRUST_PROXY=1` behind the proxy | Server |
| Legal texts | Check and correct the draft Terms, Privacy Policy, Guidelines, Host Agreement and Delete account pages (admin → Legal pages). Set the support email in Settings | Client |
| Flutter | Incoming-call full-screen (CallKit / Android call screen), call controls, Razorpay Checkout, notification permission and channels, `GET /me/activity` on resume, Terms checkbox (`acceptTerms`) and Host Agreement checkbox (`agreementAccepted`), Help & Support screens | Flutter team |

**Possible improvements:**
- If a call screen closes but both apps stay connected and nobody calls `/end`, billing continues until the coins run out. Agora channel webhooks, or a small heartbeat from the app, would end such calls automatically.
- Blocking someone during a call, or while they listen in your room, could also end that call or remove them from the room.

---

## 19. Where to read more

| File | What |
| --- | --- |
| `API-app.md` | Every app endpoint with fields, errors, socket events and push types |
| `API.md` | The same plus the admin API |
| `CHANGES-batch2.md`, `CHANGES-batch3.md` | Hosts browse, favorites, rooms limits, account deletion; wallet and orders |
| `CHANGES-batch4.md` | Razorpay setup and payment flow |
| `CHANGES-push.md` | Firebase setup and push details |
| `CHANGES-stuck-busy.md` | Cut button in every state, `GET /me/activity`, empty rooms |
| `CHANGES-rooms.md` | Voice rooms, matched to the Flutter rooms spec |
| `CHANGES-flutter-gaps.md` | Blocked list, notification list, push settings, Settings problem report, VIP seats error |
| `CHANGES-legal-support.md` | Legal pages (WebView), Terms and Host Agreement acceptance, Help & Support tickets |
| `/docs` on the server | Swagger UI (development server) |
