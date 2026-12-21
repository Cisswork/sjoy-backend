# SJoy API reference

> Generated from `src/docs/openapi.js` by `npm run docs`; do not edit by hand.
> Interactive version (try requests): **https://sjoybackend.cyberimpulses.com/docs** · OpenAPI JSON for Postman: `/docs/openapi.json`

Backend for voice/video calls with hosts, random video match, chat with voice notes, voice rooms with gifts, coins and VIP.

**Base URL:** `https://sjoybackend.cyberimpulses.com/v1` (local: `http://localhost:3115/v1`)

**Login flow:** `POST /auth/otp/send` → `POST /auth/otp/verify` → send `Authorization: Bearer <accessToken>` on every call.
The access token lasts 1 hour; on a 401 call `POST /auth/refresh` once and retry. Then `PATCH /me` (display name) and
`POST /me/age-confirmation`, which calls, match, rooms and gifts need. A new account must tick the Terms box: send `acceptTerms: true`
with the code (TERMS_NOT_ACCEPTED otherwise).

**Account deletion:** `DELETE /me` in the app. Without the app: `POST /account-deletion/code` + `/account-deletion/confirm`
(SMS code), or the web page `/account/delete` (linked from the Delete account page).

**Legal pages** (Terms, Privacy Policy, Community Guidelines, Host Agreement, Delete account) are web pages SJoy edits in the admin
panel: open the `*Url` links from `GET /config` in a WebView. When SJoy publishes new Terms, `GET /me` has `mustAcceptTerms: true`:
show the Terms with an "I agree" button (`POST /me/terms-acceptance`). Hosts: the same with `mustAcceptAgreement` in
`GET /host/verification` and `POST /host/agreement-acceptance`.

**Development server:** every number logs in with OTP **123456**. `/dev/*` routes (header `x-dev-key`) let you test
without the admin panel or a payment provider: approve a host, mark an order paid, settle a payout, change prices.
While testing, new accounts may start with free coins (a "Welcome bonus (test)" wallet row); this is off in production.

**Ids** are strings with a prefix: `usr_12`, `cnv_3`, `msg_41`, `call_7`, `off_9`, `room_3`, `gft_1`, `pkg_2`, `ord_15`, `led_30`, `pay_2`, `rpt_4`, `ntf_41`, `tkt_8`, `tmsg_31`, `med_7`, `rmsg_51`, `bnr_1`.
**Times** are ISO-8601 UTC. **Coins** are whole numbers; **money** is whole rupees.

**Lists** return `{ items, nextCursor }`, newest first. Pass `nextCursor` back as `?cursor=`; `null` means no more pages.

**Errors** always look like `{ "error": { "code": "VALIDATION", "message": "phone is required" } }`. Show `message` to the user;
branch on `code`.

**Socket.IO** (same host, no /v1): `io('https://sjoybackend.cyberimpulses.com', { auth: { token: accessToken } })`.
Keep it connected during calls and rooms: if an app's socket stays away 60 s, its call ends and it leaves its room.
On app start, on resume and after the socket reconnects, call `GET /me/activity` to find a call or room the app lost track of.

| Event | Payload | Who / when |
| --- | --- | --- |
| `chat.message` | `{ conversationId, message: Message }` | New message in one of your chats (also your own) |
| `call.incoming` | `Call` | Host: someone is calling you |
| `call.accepted` | `Call` | Caller: the host accepted |
| `call.rejected` | `Call` | Caller: the host rejected |
| `call.ended` | `Call` | Both: call ended, cancelled or missed (see status / endReason) |
| `call.low_balance` | `{ callId, coinBalance, ratePerMinute, endsAt }` | Caller: not enough coins for the next minute; the call ends at endsAt |
| `match.accepted` | `{ call: Call, rtc: Rtc }` | Host: a random-match user accepted you; the call is already active |
| `room.listener_joined` | `{ roomId, user: Peer, listener: Peer, listenerCount }` | Room members (user and listener are the same) |
| `room.listener_left` | `{ roomId, userId, user: Peer, listenerCount, removed }` | Room members; removed = true when the host removed them. A seat they had is freed (room.seats follows) |
| `room.ended` | `{ roomId, reason }` | Room members; reason: "host_ended" (the host ended it or deleted the account), "admin_closed" (SJoy), "host_left" (host app offline), "empty" (nobody listened for 30 minutes). Treat an unknown reason like host_ended |
| `room.updated` | `{ roomId, isPaid, entryFee, listenerLimit, vipSeats, notice, seatCount }` | Room members: the host changed the notice, an admin made the room free or paid, or settings changed the fee or seats (only people who join later pay) |
| `room.gift` | `{ roomId, id, gift: Gift, count, totalCoins, fullScreen, sender: Peer, recipient: Peer, hostId, recipientGiftCoins, topGifters: TopGifter[], seats: Seat[] }` | Room members. id = the gift entry in the room chat; hostId = the recipient; fullScreen when totalCoins >= 99 or the gift has an animation |
| `room.seats` | `{ roomId, seats: Seat[] }` | Room members: someone took, left or lost a seat, or a seat was muted or locked. Replace your seats; if you got or lost a seat, ask POST /rooms/{id}/rtc again |
| `room.seat_request` | `{ roomId, request: SeatRequest }` | Room host: a listener asks for a seat |
| `room.seat_request_cancelled` | `{ roomId, userId }` | Room host: a request went away (cancelled, or the listener left) |
| `room.message` | `{ roomId, message: RoomMessage }` | Room members: a chat message (text or system; gifts and joins come as room.gift and room.listener_joined) |
| `room.message_deleted` | `{ roomId, messageId }` | Room members: SJoy deleted a chat message; remove it |
| `room.chat_muted` | `{ roomId, muted }` | You: SJoy muted (or unmuted) you in this room chat |
| `account.warning` | `{ message }` | You: a warning from SJoy after a report (show it to the user) |
| `notification.new` | `{ notification: Notification, unreadCount }` | You: a new row in your notification list (update the list and the badge) |
| `support.message` | `{ ticketId, message: SupportMessage }` | You: a new message in one of your support tickets (a reply from SJoy Support, or your own from another device) |
| `support.ticket` | `{ ticket: SupportTicket }` | You: SJoy Support closed or reopened one of your tickets |
| `host.verification` | `{ status, rejectReason? }` | You: your host application was approved or rejected (rejectReason when rejected); refresh GET /host/verification and GET /me |
| `host.availability` | `{ hostId, availability }` | Everyone (except accounts blocked either way): a host turned online, busy or offline; update the host list |

**Push notifications** (Firebase Cloud Messaging): save the token with `PUT /me/device` after login and on every token refresh.
Each push has a title and body, plus `data.type` (below) to route a tap. On Android it uses the channel in the last column;
create channels `calls` (high importance, ringtone), `messages` and `general` in the app. Only logged-in devices get push.
Push follows `GET/PATCH /me/settings`: pushEnabled false sends nothing (except account.status and account.warning); messagePreview
false shows "New message" instead of the chat text. Every type except `chat.message` and `call.incoming` is also kept in
`GET /notifications`, with the same type and data.

| data.type | Other data | When | Android channel |
| --- | --- | --- | --- |
| `chat.message` | `conversationId` | New message | `messages` |
| `call.incoming` | `callId, callType` | A user is calling (host). Dropped if it cannot arrive while the call still rings | `calls` |
| `call.missed` | `callId, callType, userId` | Host: a call rang out, or the caller hung up while it rang (userId = the caller) | `general` |
| `host.approved / host.rejected` | - | Host application result | `general` |
| `payout.paid / payout.rejected` | `payoutId` | Payout request settled (host) | `general` |
| `wallet.credit` | `coins, orderId (purchases only)` | Coins added: purchase confirmed, refund or admin credit | `general` |
| `vip` | `vipExpiresAt, orderId (purchases only)` | VIP activated (bought or by admin) or ended by admin | `general` |
| `account.status` | `status` | Account suspended, blocked or active again | `general` |
| `account.warning` | - | Warning from SJoy after a report | `general` |
| `report.reviewed` | - | A report you sent was reviewed | `general` |
| `support.reply` | `ticketId` | SJoy Support replied in a Help & Support ticket (open the ticket) | `general` |
| `support.closed` | `ticketId` | SJoy Support closed a ticket | `general` |
| `announcement` | - | A message from the SJoy team, sent from the admin panel. The title and body are the message: open the notification list | `general` |
| `media.rejected` | `mediaId, kind` | Host: SJoy did not approve a photo or the cover video; the body is the reason (open My photos, GET /host/media) | `general` |
| `test` | - | Test push from POST /dev/push/test | `general` |

**Admin panel API** (`/admin/*`): separate login with email and password (`POST /admin/auth/login`), and its own token
(`sjadm_...`), which lasts 12 hours, or until 2 hours without a request. Each endpoint lists the admin roles that may call it;
other roles get 403 FORBIDDEN. Admin lists use `?page=&limit=` and return `{ items, page, limit, total, pages }`. Every change
is written to the audit log.

**Voice/video:** Agora. Connection details come from `POST /calls/{id}/rtc` (and `rtc` in a match result) and `POST /rooms/{id}/rtc`; the `Rtc` schema says how to join and renew the token.

**Payments:** Razorpay. `POST /payments/orders` returns what Razorpay Checkout needs (`providerPayload`).

**Not ready yet:** SMS provider.

## Endpoints

**Public**

| Method | Path | What |
| --- | --- | --- |
| GET | [`/v1`](#get-v1--api-info) | API info |
| GET | [`/v1/health`](#get-v1health--health-check) | Health check |
| GET | [`/v1/config`](#get-v1config--prices-and-app-settings) | Prices and app settings |

**Auth**

| Method | Path | What |
| --- | --- | --- |
| POST | [`/v1/auth/otp/send`](#post-v1authotpsend--send-login-code-otp) | Send login code (OTP) |
| POST | [`/v1/auth/otp/verify`](#post-v1authotpverify--verify-code-and-log-in) | Verify code and log in |
| POST | [`/v1/auth/refresh`](#post-v1authrefresh--get-new-tokens) | Get new tokens |
| POST | [`/v1/auth/logout`](#post-v1authlogout--log-out-this-device) | Log out this device |

**Me (account)**

| Method | Path | What |
| --- | --- | --- |
| GET | [`/v1/me`](#get-v1me--my-account) | My account |
| PATCH | [`/v1/me`](#patch-v1me--update-display-name--bio--gender) | Update display name / bio / gender |
| DELETE | [`/v1/me`](#delete-v1me--delete-my-account) | Delete my account |
| POST | [`/v1/me/avatar`](#post-v1meavatar--upload-profile-photo) | Upload profile photo |
| POST | [`/v1/me/age-confirmation`](#post-v1meage-confirmation--confirm-18) | Confirm 18+ |
| POST | [`/v1/account-deletion/code`](#post-v1account-deletioncode--account-deletion-without-the-app-send-a-code) | Account deletion without the app: send a code |
| POST | [`/v1/account-deletion/confirm`](#post-v1account-deletionconfirm--account-deletion-without-the-app-delete) | Account deletion without the app: delete |
| POST | [`/v1/me/terms-acceptance`](#post-v1meterms-acceptance--accept-the-current-terms) | Accept the current Terms |
| PUT | [`/v1/me/device`](#put-v1medevice--save-push-fcm-token) | Save push (FCM) token |
| DELETE | [`/v1/me/device`](#delete-v1medevice--stop-push-to-this-device) | Stop push to this device |
| GET | [`/v1/me/settings`](#get-v1mesettings--push-settings) | Push settings |
| PATCH | [`/v1/me/settings`](#patch-v1mesettings--change-push-settings) | Change push settings |
| GET | [`/v1/me/activity`](#get-v1meactivity--open-call-and-room) | Open call and room |

**Host: verification, availability, earnings**

| Method | Path | What |
| --- | --- | --- |
| GET | [`/v1/host/verification`](#get-v1hostverification--my-host-application-status) | My host application status |
| POST | [`/v1/host/verification`](#post-v1hostverification--apply-to-become-a-host) | Apply to become a host |
| POST | [`/v1/host/agreement-acceptance`](#post-v1hostagreement-acceptance--accept-the-current-host-agreement) | Accept the current Host Agreement |
| PATCH | [`/v1/host/availability`](#patch-v1hostavailability--go-online--offline) | Go online / offline |
| GET | [`/v1/host/earnings`](#get-v1hostearnings--earnings-balance-and-history) | Earnings balance and history |
| GET | [`/v1/host/payouts`](#get-v1hostpayouts--my-payout-requests) | My payout requests |
| POST | [`/v1/host/payouts`](#post-v1hostpayouts--request-a-payout) | Request a payout |
| GET | [`/v1/host/media`](#get-v1hostmedia--my-photos-and-cover-video) | My photos and cover video |
| POST | [`/v1/host/media`](#post-v1hostmedia--upload-a-photo-or-the-cover-video) | Upload a photo or the cover video |
| PUT | [`/v1/host/media/order`](#put-v1hostmediaorder--reorder-photos) | Reorder photos |
| DELETE | [`/v1/host/media/{id}`](#delete-v1hostmediaid--delete-a-photo-or-video) | Delete a photo or video |

**Hosts list**

| Method | Path | What |
| --- | --- | --- |
| GET | [`/v1/hosts`](#get-v1hosts--browse-hosts) | Browse hosts |
| GET | [`/v1/hosts/favorites`](#get-v1hostsfavorites--my-favorite-hosts) | My favorite hosts |
| GET | [`/v1/hosts/{id}`](#get-v1hostsid--host-profile) | Host profile |
| POST | [`/v1/hosts/{id}/favorite`](#post-v1hostsidfavorite--add-host-to-favorites) | Add host to favorites |
| DELETE | [`/v1/hosts/{id}/favorite`](#delete-v1hostsidfavorite--remove-host-from-favorites) | Remove host from favorites |

**Chat**

| Method | Path | What |
| --- | --- | --- |
| GET | [`/v1/conversations`](#get-v1conversations--my-chats) | My chats |
| POST | [`/v1/conversations`](#post-v1conversations--open-a-chat-with-a-user) | Open a chat with a user |
| GET | [`/v1/conversations/{id}/messages`](#get-v1conversationsidmessages--messages-of-a-chat) | Messages of a chat |
| POST | [`/v1/conversations/{id}/messages`](#post-v1conversationsidmessages--send-a-text-message) | Send a text message |
| POST | [`/v1/conversations/{id}/voice-notes`](#post-v1conversationsidvoice-notes--send-a-voice-note) | Send a voice note |
| POST | [`/v1/conversations/{id}/read`](#post-v1conversationsidread--mark-chat-as-read) | Mark chat as read |

**Block**

| Method | Path | What |
| --- | --- | --- |
| GET | [`/v1/users/blocked`](#get-v1usersblocked--people-you-blocked) | People you blocked |
| POST | [`/v1/users/{id}/block`](#post-v1usersidblock--block-a-user) | Block a user |
| DELETE | [`/v1/users/{id}/block`](#delete-v1usersidblock--unblock-a-user) | Unblock a user |

**Calls**

| Method | Path | What |
| --- | --- | --- |
| GET | [`/v1/calls`](#get-v1calls--call-history) | Call history |
| POST | [`/v1/calls`](#post-v1calls--call-a-host) | Call a host |
| GET | [`/v1/calls/{id}`](#get-v1callsid--call-details) | Call details |
| POST | [`/v1/calls/{id}/cancel`](#post-v1callsidcancel--cancel-caller-while-ringing) | Cancel (caller, while ringing) |
| POST | [`/v1/calls/{id}/end`](#post-v1callsidend--hang-up--cut-either-side-any-state) | Hang up / cut (either side, any state) |
| POST | [`/v1/calls/{id}/rtc`](#post-v1callsidrtc--voicevideo-connection-details) | Voice/video connection details |
| POST | [`/v1/calls/{id}/rating`](#post-v1callsidrating--rate-the-host-caller) | Rate the host (caller) |
| POST | [`/v1/calls/{id}/accept`](#post-v1callsidaccept--accept-host) | Accept (host) |
| POST | [`/v1/calls/{id}/reject`](#post-v1callsidreject--reject-host) | Reject (host) |

**Random match**

| Method | Path | What |
| --- | --- | --- |
| POST | [`/v1/match/start`](#post-v1matchstart--start--poll-a-random-video-match) | Start / poll a random video match |
| POST | [`/v1/match/accept`](#post-v1matchaccept--accept-the-offer) | Accept the offer |
| POST | [`/v1/match/skip`](#post-v1matchskip--skip-to-the-next-host) | Skip to the next host |
| POST | [`/v1/match/decline`](#post-v1matchdecline--decline-and-stop-searching) | Decline and stop searching |
| POST | [`/v1/match/cancel`](#post-v1matchcancel--stop-searching) | Stop searching |

**Voice rooms and gifts**

| Method | Path | What |
| --- | --- | --- |
| GET | [`/v1/rooms`](#get-v1rooms--live-voice-rooms) | Live voice rooms |
| POST | [`/v1/rooms`](#post-v1rooms--start-a-room-host) | Start a room (host) |
| GET | [`/v1/rooms/{id}`](#get-v1roomsid--room-with-seats-listeners-and-top-gifters) | Room with seats, listeners and top gifters |
| PATCH | [`/v1/rooms/{id}`](#patch-v1roomsid--change-the-notice-room-host) | Change the notice (room host) |
| POST | [`/v1/rooms/{id}/join`](#post-v1roomsidjoin--join-as-listener) | Join as listener |
| POST | [`/v1/rooms/{id}/leave`](#post-v1roomsidleave--leave-the-room) | Leave the room |
| POST | [`/v1/rooms/{id}/rtc`](#post-v1roomsidrtc--room-audio-connection-details) | Room audio connection details |
| POST | [`/v1/rooms/{id}/gifts`](#post-v1roomsidgifts--send-a-gift) | Send a gift |
| POST | [`/v1/rooms/{id}/seats/request`](#post-v1roomsidseatsrequest--ask-for-a-stage-seat-listener) | Ask for a stage seat (listener) |
| POST | [`/v1/rooms/{id}/seats/request/cancel`](#post-v1roomsidseatsrequestcancel--cancel-my-seat-request) | Cancel my seat request |
| POST | [`/v1/rooms/{id}/seats/approve`](#post-v1roomsidseatsapprove--put-a-listener-on-a-seat-room-host) | Put a listener on a seat (room host) |
| POST | [`/v1/rooms/{id}/seats/leave`](#post-v1roomsidseatsleave--leave-my-seat-keep-listening) | Leave my seat (keep listening) |
| POST | [`/v1/rooms/{id}/seats/{seat}/mute`](#post-v1roomsidseatsseatmute--mute-or-unmute-a-seat) | Mute or unmute a seat |
| POST | [`/v1/rooms/{id}/seats/{seat}/remove`](#post-v1roomsidseatsseatremove--take-a-speaker-off-a-seat-room-host) | Take a speaker off a seat (room host) |
| POST | [`/v1/rooms/{id}/seats/{seat}/lock`](#post-v1roomsidseatsseatlock--lock-or-unlock-a-seat-room-host) | Lock or unlock a seat (room host) |
| GET | [`/v1/rooms/{id}/messages`](#get-v1roomsidmessages--room-chat-history) | Room chat history |
| POST | [`/v1/rooms/{id}/messages`](#post-v1roomsidmessages--send-a-chat-message) | Send a chat message |
| POST | [`/v1/rooms/{id}/listeners/{userId}/remove`](#post-v1roomsidlistenersuseridremove--remove-a-listener-room-host) | Remove a listener (room host) |
| POST | [`/v1/rooms/{id}/end`](#post-v1roomsidend--end-the-room-room-host) | End the room (room host) |
| GET | [`/v1/gifts`](#get-v1gifts--gift-catalogue) | Gift catalogue |

**Coins, wallet and VIP**

| Method | Path | What |
| --- | --- | --- |
| GET | [`/v1/coin-packages`](#get-v1coin-packages--coin-packages) | Coin packages |
| POST | [`/v1/payments/orders`](#post-v1paymentsorders--create-a-payment-order) | Create a payment order |
| GET | [`/v1/payments/orders/{id}`](#get-v1paymentsordersid--order-status) | Order status |
| POST | [`/v1/payments/orders/{id}/confirm`](#post-v1paymentsordersidconfirm--send-the-razorpay-checkout-result) | Send the Razorpay Checkout result |
| POST | [`/v1/payments/orders/{id}/cancel`](#post-v1paymentsordersidcancel--cancel-an-unpaid-order) | Cancel an unpaid order |
| GET | [`/v1/wallet`](#get-v1wallet--coin-balance-and-first-ledger-page) | Coin balance and first ledger page |
| GET | [`/v1/wallet/ledger`](#get-v1walletledger--wallet-history-more-pages) | Wallet history (more pages) |
| GET | [`/v1/vip`](#get-v1vip--vip-plan-and-my-vip-status) | VIP plan and my VIP status |
| POST | [`/v1/vip/orders`](#post-v1viporders--buy--renew-vip) | Buy / renew VIP |

**Webhooks (server to server)**

| Method | Path | What |
| --- | --- | --- |
| POST | [`/v1/webhooks/razorpay`](#post-v1webhooksrazorpay--razorpay-webhook) | Razorpay webhook |

**Reports**

| Method | Path | What |
| --- | --- | --- |
| POST | [`/v1/reports`](#post-v1reports--report-a-user-call-or-room-or-a-problem-with-the-app) | Report a user, call or room, or a problem with the app |

**Notifications**

| Method | Path | What |
| --- | --- | --- |
| GET | [`/v1/notifications`](#get-v1notifications--notification-list) | Notification list |
| POST | [`/v1/notifications/{id}/read`](#post-v1notificationsidread--mark-one-read) | Mark one read |
| POST | [`/v1/notifications/read-all`](#post-v1notificationsread-all--mark-all-read) | Mark all read |

**Legal pages (Terms, Privacy, Guidelines, Host Agreement, Delete account)**

| Method | Path | What |
| --- | --- | --- |
| GET | [`/v1/pages`](#get-v1pages--legal-pages) | Legal pages |
| GET | [`/v1/pages/{slug}`](#get-v1pagesslug--one-legal-page-as-html) | One legal page as HTML |

**Help & Support**

| Method | Path | What |
| --- | --- | --- |
| GET | [`/v1/support/tickets`](#get-v1supporttickets--my-support-tickets) | My support tickets |
| POST | [`/v1/support/tickets`](#post-v1supporttickets--open-a-ticket) | Open a ticket |
| GET | [`/v1/support/tickets/{id}`](#get-v1supportticketsid--one-ticket) | One ticket |
| GET | [`/v1/support/tickets/{id}/messages`](#get-v1supportticketsidmessages--ticket-messages) | Ticket messages |
| POST | [`/v1/support/tickets/{id}/messages`](#post-v1supportticketsidmessages--write-in-a-ticket) | Write in a ticket |
| POST | [`/v1/support/tickets/{id}/read`](#post-v1supportticketsidread--mark-replies-read) | Mark replies read |
| POST | [`/v1/support/tickets/{id}/close`](#post-v1supportticketsidclose--close-my-ticket) | Close my ticket |

**Media**

| Method | Path | What |
| --- | --- | --- |
| GET | [`/v1/media/voice/{name}`](#get-v1mediavoicename--voice-note-file-signed-link) | Voice note file (signed link) |

**Admin: login**

| Method | Path | What |
| --- | --- | --- |
| POST | [`/v1/admin/auth/login`](#post-v1adminauthlogin--admin-login) | Admin login |
| GET | [`/v1/admin/auth/me`](#get-v1adminauthme--who-is-logged-in) | Who is logged in |
| POST | [`/v1/admin/auth/logout`](#post-v1adminauthlogout--log-out) | Log out |
| POST | [`/v1/admin/auth/password`](#post-v1adminauthpassword--change-my-password) | Change my password |

**Admin: dashboard**

| Method | Path | What |
| --- | --- | --- |
| GET | [`/v1/admin/dashboard`](#get-v1admindashboard--dashboard-numbers) | Dashboard numbers |

**Admin: users**

| Method | Path | What |
| --- | --- | --- |
| GET | [`/v1/admin/users`](#get-v1adminusers--users-list) | Users list |
| GET | [`/v1/admin/users/{id}`](#get-v1adminusersid--user-detail) | User detail |
| GET | [`/v1/admin/users/{id}/wallet-ledger`](#get-v1adminusersidwallet-ledger--user-coin-ledger) | User coin ledger |
| GET | [`/v1/admin/users/{id}/earnings-ledger`](#get-v1adminusersidearnings-ledger--host-earnings-ledger) | Host earnings ledger |
| GET | [`/v1/admin/users/{id}/calls`](#get-v1adminusersidcalls--user-calls) | User calls |
| GET | [`/v1/admin/users/{id}/payments`](#get-v1adminusersidpayments--user-payments) | User payments |
| GET | [`/v1/admin/users/{id}/reports`](#get-v1adminusersidreports--reports-about-or-by-a-user) | Reports about or by a user |
| POST | [`/v1/admin/users/{id}/status`](#post-v1adminusersidstatus--suspend-block-or-reactivate) | Suspend, block or reactivate |
| POST | [`/v1/admin/users/{id}/coins`](#post-v1adminusersidcoins--add-or-remove-coins) | Add or remove coins |
| POST | [`/v1/admin/users/{id}/vip`](#post-v1adminusersidvip--activate-or-deactivate-vip) | Activate or deactivate VIP |
| POST | [`/v1/admin/users/{id}/frame`](#post-v1adminusersidframe--give-or-remove-a-picture-frame) | Give or remove a picture frame |

**Admin: hosts and KYC**

| Method | Path | What |
| --- | --- | --- |
| GET | [`/v1/admin/hosts`](#get-v1adminhosts--host-applications) | Host applications |
| GET | [`/v1/admin/hosts/{id}`](#get-v1adminhostsid--host-application-detail) | Host application detail |
| POST | [`/v1/admin/hosts/{id}/approve`](#post-v1adminhostsidapprove--approve-application) | Approve application |
| POST | [`/v1/admin/hosts/{id}/reject`](#post-v1adminhostsidreject--reject-application) | Reject application |
| POST | [`/v1/admin/hosts/{id}/boost`](#post-v1adminhostsidboost--boost-a-host) | Boost a host |
| GET | [`/v1/admin/host-media`](#get-v1adminhost-media--host-photos-and-videos-to-review) | Host photos and videos to review |
| GET | [`/v1/admin/host-media/counts`](#get-v1adminhost-mediacounts--media-counts-by-status) | Media counts by status |
| POST | [`/v1/admin/host-media/{id}/approve`](#post-v1adminhost-mediaidapprove--approve-a-photo-or-video) | Approve a photo or video |
| POST | [`/v1/admin/host-media/{id}/reject`](#post-v1adminhost-mediaidreject--reject-a-photo-or-video) | Reject a photo or video |
| GET | [`/v1/admin/hosts/{id}/kyc/{kycId}/{document}`](#get-v1adminhostsidkyckyciddocument--id-document-file) | ID document file |

**Admin: payouts**

| Method | Path | What |
| --- | --- | --- |
| GET | [`/v1/admin/payouts`](#get-v1adminpayouts--payout-requests) | Payout requests |
| GET | [`/v1/admin/payouts/{id}`](#get-v1adminpayoutsid--payout-request-detail) | Payout request detail |
| POST | [`/v1/admin/payouts/{id}/paid`](#post-v1adminpayoutsidpaid--mark-payout-as-paid) | Mark payout as paid |
| POST | [`/v1/admin/payouts/{id}/reject`](#post-v1adminpayoutsidreject--reject-payout) | Reject payout |

**Admin: payments**

| Method | Path | What |
| --- | --- | --- |
| GET | [`/v1/admin/payments`](#get-v1adminpayments--coin-and-vip-orders) | Coin and VIP orders |

**Admin: settings, coin packages and gifts**

| Method | Path | What |
| --- | --- | --- |
| GET | [`/v1/admin/settings`](#get-v1adminsettings--prices-and-settings) | Prices and settings |
| PATCH | [`/v1/admin/settings`](#patch-v1adminsettings--change-prices-and-settings) | Change prices and settings |
| GET | [`/v1/admin/coin-packages`](#get-v1admincoin-packages--coin-packages) | Coin packages |
| POST | [`/v1/admin/coin-packages`](#post-v1admincoin-packages--add-coin-package) | Add coin package |
| PATCH | [`/v1/admin/coin-packages/{id}`](#patch-v1admincoin-packagesid--change-or-hide-coin-package) | Change or hide coin package |
| GET | [`/v1/admin/gifts`](#get-v1admingifts--gifts) | Gifts |
| POST | [`/v1/admin/gifts`](#post-v1admingifts--add-gift) | Add gift |
| PATCH | [`/v1/admin/gifts/{id}`](#patch-v1admingiftsid--change-or-hide-gift) | Change or hide gift |
| GET | [`/v1/admin/banners`](#get-v1adminbanners--home-banners) | Home banners |
| POST | [`/v1/admin/banners`](#post-v1adminbanners--add-a-banner) | Add a banner |
| PATCH | [`/v1/admin/banners/{id}`](#patch-v1adminbannersid--change-or-hide-a-banner) | Change or hide a banner |
| DELETE | [`/v1/admin/banners/{id}`](#delete-v1adminbannersid--delete-a-banner) | Delete a banner |
| POST | [`/v1/admin/uploads`](#post-v1adminuploads--upload-a-banner-image-gift-icon-or-gift-animation) | Upload a banner image, gift icon or gift animation |

**Admin: admin accounts**

| Method | Path | What |
| --- | --- | --- |
| GET | [`/v1/admin/admins`](#get-v1adminadmins--admin-accounts) | Admin accounts |
| POST | [`/v1/admin/admins`](#post-v1adminadmins--add-admin) | Add admin |
| PATCH | [`/v1/admin/admins/{id}`](#patch-v1adminadminsid--change-admin-name-or-role) | Change admin name or role |
| POST | [`/v1/admin/admins/{id}/status`](#post-v1adminadminsidstatus--disable-or-enable-admin) | Disable or enable admin |
| POST | [`/v1/admin/admins/{id}/reset-password`](#post-v1adminadminsidreset-password--reset-admin-password) | Reset admin password |

**Admin: reports**

| Method | Path | What |
| --- | --- | --- |
| GET | [`/v1/admin/reports`](#get-v1adminreports--reports) | Reports |
| GET | [`/v1/admin/reports/{id}`](#get-v1adminreportsid--report-detail-with-evidence) | Report detail with evidence |
| POST | [`/v1/admin/reports/{id}/review`](#post-v1adminreportsidreview--close-a-report-with-a-decision) | Close a report with a decision |

**Admin: help & support**

| Method | Path | What |
| --- | --- | --- |
| GET | [`/v1/admin/support/tickets`](#get-v1adminsupporttickets--support-tickets) | Support tickets |
| GET | [`/v1/admin/support/tickets/{id}`](#get-v1adminsupportticketsid--ticket-with-its-messages) | Ticket with its messages |
| POST | [`/v1/admin/support/tickets/{id}/messages`](#post-v1adminsupportticketsidmessages--reply) | Reply |
| POST | [`/v1/admin/support/tickets/{id}/close`](#post-v1adminsupportticketsidclose--close-a-ticket) | Close a ticket |
| POST | [`/v1/admin/support/tickets/{id}/reopen`](#post-v1adminsupportticketsidreopen--reopen-a-ticket) | Reopen a ticket |

**Admin: send notifications**

| Method | Path | What |
| --- | --- | --- |
| GET | [`/v1/admin/notifications/audiences`](#get-v1adminnotificationsaudiences--group-sizes) | Group sizes |
| GET | [`/v1/admin/notifications`](#get-v1adminnotifications--sent-notifications) | Sent notifications |
| POST | [`/v1/admin/notifications`](#post-v1adminnotifications--send-a-notification) | Send a notification |
| GET | [`/v1/admin/notifications/{id}`](#get-v1adminnotificationsid--a-sent-notification) | A sent notification |

**Admin: legal pages**

| Method | Path | What |
| --- | --- | --- |
| GET | [`/v1/admin/pages`](#get-v1adminpages--legal-pages) | Legal pages |
| GET | [`/v1/admin/pages/{slug}`](#get-v1adminpagesslug--one-legal-page-for-the-editor) | One legal page (for the editor) |
| PUT | [`/v1/admin/pages/{slug}`](#put-v1adminpagesslug--save-a-legal-page) | Save a legal page |

**Admin: live calls and rooms**

| Method | Path | What |
| --- | --- | --- |
| GET | [`/v1/admin/live`](#get-v1adminlive--calls-and-voice-rooms-happening-now) | Calls and voice rooms happening now |
| POST | [`/v1/admin/calls/{id}/end`](#post-v1admincallsidend--end-a-call) | End a call |
| POST | [`/v1/admin/rooms/{id}/end`](#post-v1adminroomsidend--end-a-voice-room) | End a voice room |
| POST | [`/v1/admin/rooms/{id}/entry`](#post-v1adminroomsidentry--make-a-live-room-free-or-paid) | Make a live room free or paid |
| GET | [`/v1/admin/rooms/{id}/messages`](#get-v1adminroomsidmessages--room-chat-moderation) | Room chat (moderation) |
| POST | [`/v1/admin/rooms/{id}/messages/{messageId}/delete`](#post-v1adminroomsidmessagesmessageiddelete--delete-a-room-chat-message) | Delete a room chat message |
| POST | [`/v1/admin/rooms/{id}/chat-mute`](#post-v1adminroomsidchat-mute--mute-or-unmute-someone-in-a-room-chat) | Mute or unmute someone in a room chat |

**Admin: audit log**

| Method | Path | What |
| --- | --- | --- |
| GET | [`/v1/admin/audit-logs`](#get-v1adminaudit-logs--audit-log) | Audit log |

**Dev only (testing stand-ins)**

| Method | Path | What |
| --- | --- | --- |
| POST | [`/v1/dev/hosts/{id}/approve`](#post-v1devhostsidapprove--approve-host-application) | Approve host application |
| POST | [`/v1/dev/hosts/{id}/reject`](#post-v1devhostsidreject--reject-host-application) | Reject host application |
| POST | [`/v1/dev/payments/orders/{id}/mark-paid`](#post-v1devpaymentsordersidmark-paid--mark-order-paid-adds-coins--vip) | Mark order paid (adds coins / VIP) |
| POST | [`/v1/dev/payments/orders/{id}/mark-failed`](#post-v1devpaymentsordersidmark-failed--mark-order-failed) | Mark order failed |
| POST | [`/v1/dev/rooms/{id}/paid`](#post-v1devroomsidpaid--make-a-room-paid--free) | Make a room paid / free |
| POST | [`/v1/dev/payouts/{id}/paid`](#post-v1devpayoutsidpaid--mark-payout-paid) | Mark payout paid |
| POST | [`/v1/dev/payouts/{id}/reject`](#post-v1devpayoutsidreject--reject-payout-credits-earnings-back) | Reject payout (credits earnings back) |
| POST | [`/v1/dev/users/{id}/status`](#post-v1devusersidstatus--suspend--block--reactivate-a-user) | Suspend / block / reactivate a user |
| POST | [`/v1/dev/push/test`](#post-v1devpushtest--send-a-test-push) | Send a test push |
| POST | [`/v1/dev/jobs/sync-razorpay-orders`](#post-v1devjobssync-razorpay-orders--run-the-razorpay-check) | Run the Razorpay check |
| POST | [`/v1/dev/jobs/close-empty-rooms`](#post-v1devjobsclose-empty-rooms--run-the-empty-room-clean-up) | Run the empty-room clean-up |
| POST | [`/v1/dev/jobs/ranking`](#post-v1devjobsranking--recalculate-popularity-and-levels) | Recalculate popularity and levels |
| POST | [`/v1/dev/jobs/cleanup-notifications`](#post-v1devjobscleanup-notifications--run-the-notification-clean-up) | Run the notification clean-up |
| POST | [`/v1/dev/jobs/expire-pending-orders`](#post-v1devjobsexpire-pending-orders--run-the-unpaid-order-clean-up) | Run the unpaid-order clean-up |
| POST | [`/v1/dev/jobs/erase-deleted-accounts`](#post-v1devjobserase-deleted-accounts--run-the-180-day-erase-of-deleted-accounts) | Run the 180-day erase of deleted accounts |
| PATCH | [`/v1/dev/config`](#patch-v1devconfig--change-rates-and-settings) | Change rates and settings |

## Error codes

| Code | HTTP | Meaning |
| --- | --- | --- |
| `VALIDATION` | 400 | A field is missing or invalid; the message says which |
| `UNAUTHORIZED` | 401 | No, expired or logged-out token (or wrong x-dev-key) |
| `INVALID_CREDENTIALS` | 401 | Admin login: wrong email or password |
| `OTP_INVALID` | 401 | Wrong code, or the code was already used |
| `OTP_EXPIRED` | 401 | Code older than 5 minutes; request a new one |
| `INSUFFICIENT_COINS` | 402 | Not enough coins (or earnings, for payouts) |
| `FORBIDDEN` | 403 | Not allowed for this account (message says why) |
| `USER_BLOCKED` | 403 | One of the two users has blocked the other |
| `HOST_NOT_APPROVED` | 403 | Needs an approved host account |
| `TERMS_NOT_ACCEPTED` | 400 | Sign-up: a new account must accept the Terms & Conditions and Privacy Policy (send acceptTerms: true). The code is not used up: send it again with the box ticked |
| `AGE_NOT_CONFIRMED` | 403 | Call POST /me/age-confirmation first |
| `PROFILE_INCOMPLETE` | 403 | Set a display name first (PATCH /me) |
| `ACCOUNT_SUSPENDED` | 403 | Account suspended by admin; only GET /me and logout work |
| `ACCOUNT_BLOCKED` | 403 | Account blocked by admin; only GET /me and logout work |
| `ACCOUNT_DELETED` | 403 | This account was deleted (DELETE /me) |
| `LINK_EXPIRED` | 403 | Signed media link expired or changed; reload the messages |
| `NOT_FOUND` | 404 | The item does not exist (or is hidden because of a block) |
| `ALREADY_IN_CALL` | 409 | You already have an open call (or a live room) |
| `HOST_UNAVAILABLE` | 409 | Host is offline, busy or suspended |
| `ALREADY_PENDING` | 409 | Host application: one is already under review |
| `ALREADY_APPROVED` | 409 | Host application: you are already an approved host |
| `INVALID_STATE` | 409 | Not possible in the current state (message says why) |
| `ROOM_ENDED` | 409 | The room has ended |
| `ROOM_FULL` | 409 | The room has no free seat at all (becoming VIP would not help) |
| `VIP_SEATS_ONLY` | 409 | Room join: only the seats kept for VIP members are free, and you are not VIP. Offer VIP (GET /vip) |
| `PAYOUT_PENDING` | 409 | Account deletion: a payout request is still waiting; try again once it is paid or rejected |
| `OFFER_EXPIRED` | 409 | Match offer expired, was used, or the host left |
| `MEDIA_LIMIT` | 409 | Host media: hostMaxPhotos photos already (pending and approved count), or a video is already waiting for review |
| `VIDEO_TOO_LONG` | 400 | Host media: the video is longer than coverVideoMaxSeconds (+1 s) |
| `UNSUPPORTED_FORMAT` | 400 | Host media: not a JPEG/PNG/WebP photo, or not a video the server can read (MP4, MOV, 3GP, WebM, MKV) |
| `ALREADY_RATED` | 409 | This call was already rated. Close the rating sheet |
| `CALL_TOO_SHORT` | 400 | The call was shorter than ratingMinCallSeconds, so it cannot be rated |
| `CHAT_MUTED` | 403 | SJoy muted this account in this room's chat |
| `MESSAGE_BLOCKED` | 400 | Room chat: the text has a phone number or a link |
| `TOO_MANY_REQUESTS` | 429 | Rate limit hit, or 5 wrong OTP attempts |
| `INTERNAL` | 500 | Server error |
| `PAYMENT_PROVIDER_ERROR` | 502 | Razorpay could not be reached to start the payment; the order failed, nothing was charged. Try again |
| `SMS_NOT_CONFIGURED` | 503 | Production only: SMS provider not set up yet |
| `VIDEO_PROCESSING_UNAVAILABLE` | 503 | Host media: the server has no ffmpeg to process videos (photos still work) |

## Public

### GET /v1 — API info

**Auth:** Public.

**Response 200**

```json
{
  "name": "SJoy API",
  "version": "v1",
  "docs": "https://sjoybackend.cyberimpulses.com/docs"
}
```

### GET /v1/health — Health check

**Auth:** Public.

**Response 200**

```json
{
  "ok": true
}
```

### GET /v1/config — Prices and app settings

Call rates, host share, VIP price and benefits, room fee, and the links to the legal web pages with their versions. Changed by admin.

**Auth:** Public.

**Response 200** — [Config](#config)

```json
{
  "voiceCoinsPerMinute": 4,
  "videoCoinsPerMinute": 6,
  "hostSharePercent": 40,
  "platformSharePercent": 60,
  "vipName": "VIP",
  "vipPriceInr": 299,
  "vipValidityDays": 30,
  "vipBenefits": [
    "VIP badge on your profile, in chat, and in voice rooms"
  ],
  "roomEntryFeeCoins": null,
  "roomListenerLimit": null,
  "roomVipSeats": 0,
  "termsUrl": "https://sjoybackend.cyberimpulses.com/pages/terms",
  "privacyUrl": "https://sjoybackend.cyberimpulses.com/pages/privacy",
  "guidelinesUrl": "https://sjoybackend.cyberimpulses.com/pages/guidelines",
  "hostAgreementUrl": "https://sjoybackend.cyberimpulses.com/pages/host-agreement",
  "deleteAccountUrl": "https://sjoybackend.cyberimpulses.com/pages/delete-account",
  "termsVersion": 1,
  "hostAgreementVersion": 1,
  "supportEmail": "support@example.com",
  "newHostDays": 5,
  "ratingMinCallSeconds": 60,
  "hostMaxPhotos": 10,
  "coverVideoMaxSeconds": 15,
  "roomStageSeats": 15,
  "banners": [
    {
      "id": "bnr_1",
      "title": "Get 20% extra coins",
      "subtitle": "Today only",
      "imageUrl": "https://sjoybackend.cyberimpulses.com/uploads/assets/4c5d6e.png",
      "action": "wallet"
    }
  ]
}
```

## Auth

### POST /v1/auth/otp/send — Send login code (OTP)

Sends a 6-digit code valid for 5 minutes. At most 5 codes per number per hour.

Development server: the code is always **123456** (OTP_DEV_CODE) and is printed in the server log; no SMS is sent.

**Auth:** Public.

**Rate limit:** 20 per hour per IP, plus 5 codes per hour per number.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `countryIso` | string | yes | ISO country code, 2 letters; e.g. `IN` |
| `dialCode` | string | yes | Country calling code, digits only (a number is also accepted). Must match countryIso; e.g. `91` |
| `phone` | string | yes | Digits only, no leading 0. India: 10 digits starting 6-9. Others: 6-15 digits; e.g. `9876543210` |

```json
{
  "countryIso": "IN",
  "dialCode": "91",
  "phone": "9876543210"
}
```

**Response 200**

```json
{
  "sent": true,
  "expiresInSeconds": 300
}
```

**Errors:** `VALIDATION` (400), `TOO_MANY_REQUESTS` (429), `SMS_NOT_CONFIGURED` (503)

### POST /v1/auth/otp/verify — Verify code and log in

Creates the account on first login. After 5 wrong codes, request a new code.

**Terms:** show an "I agree to the Terms & Conditions and Privacy Policy" checkbox (links: termsUrl and privacyUrl from GET /config) on the login screen and send `acceptTerms: true`. A **new** number without it gets TERMS_NOT_ACCEPTED (the code stays valid: send it again with the box ticked). An existing account logs in without it; when it is sent, the account accepts the current version (mustAcceptTerms turns false).

**Auth:** Public.

**Rate limit:** 60 per 15 minutes per IP.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `countryIso` | string | yes | ISO country code, 2 letters; e.g. `IN` |
| `dialCode` | string | yes | Country calling code, digits only (a number is also accepted). Must match countryIso; e.g. `91` |
| `phone` | string | yes | Digits only, no leading 0. India: 10 digits starting 6-9. Others: 6-15 digits; e.g. `9876543210` |
| `code` | string | yes | 6 digits; e.g. `123456` |
| `acceptTerms` | boolean | no | The Terms checkbox. Needed to create an account; e.g. `true` |

```json
{
  "countryIso": "IN",
  "dialCode": "91",
  "phone": "9876543210",
  "code": "123456",
  "acceptTerms": true
}
```

**Response 200** — [Session](#session)

```json
{
  "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "refreshToken": "kq3V0y2s7...",
  "isNewUser": true,
  "account": {
    "id": "usr_12",
    "countryIso": "IN",
    "dialCode": "91",
    "phone": "9876543210",
    "displayName": "Asha",
    "bio": "Hello there",
    "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/3f2a9c0d1e5b4a7c8d9e0f1a2b3c4d5e.jpg",
    "gender": "female",
    "ageConfirmed": true,
    "ageConfirmedAt": "2026-12-11T06:31:00.000Z",
    "status": "active",
    "isVip": false,
    "vipExpiresAt": null,
    "hostVerification": "none",
    "availability": "offline",
    "coinBalance": 250,
    "level": 3,
    "frame": null,
    "languages": [
      "Hindi"
    ],
    "termsAcceptedVersion": 1,
    "termsAcceptedAt": "2026-12-11T06:30:00.000Z",
    "mustAcceptTerms": false,
    "createdAt": "2026-12-11T06:30:00.000Z",
    "updatedAt": "2026-12-11T06:35:00.000Z"
  }
}
```

**Errors:** `VALIDATION` (400), `TERMS_NOT_ACCEPTED` (400), `OTP_INVALID` (401), `OTP_EXPIRED` (401), `ACCOUNT_DELETED` (403), `TOO_MANY_REQUESTS` (429)

### POST /v1/auth/refresh — Get new tokens

Rotates the refresh token: the old one stops working. Call it when an API returns 401.

**Auth:** Public.

**Rate limit:** 60 per 15 minutes per IP.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `refreshToken` | string | yes | e.g. `kq3V0y2s7...` |

```json
{
  "refreshToken": "kq3V0y2s7..."
}
```

**Response 200** — [Tokens](#tokens)

```json
{
  "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "refreshToken": "Zt8pQ1m4..."
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `TOO_MANY_REQUESTS` (429)

### POST /v1/auth/logout — Log out this device

Ends the session and removes its push token.

**Auth:** Bearer token. Works for suspended and blocked accounts too.

**Response 200** — [Ok](#ok)

```json
{
  "ok": true
}
```

**Errors:** `UNAUTHORIZED` (401)

## Me (account)

### GET /v1/me — My account

Use status to show a suspended/blocked screen.

**Auth:** Bearer token. Works for suspended and blocked accounts too.

**Response 200** — [Account](#account)

```json
{
  "id": "usr_12",
  "countryIso": "IN",
  "dialCode": "91",
  "phone": "9876543210",
  "displayName": "Asha",
  "bio": "Hello there",
  "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/3f2a9c0d1e5b4a7c8d9e0f1a2b3c4d5e.jpg",
  "gender": "female",
  "ageConfirmed": true,
  "ageConfirmedAt": "2026-12-11T06:31:00.000Z",
  "status": "active",
  "isVip": false,
  "vipExpiresAt": null,
  "hostVerification": "none",
  "availability": "offline",
  "coinBalance": 250,
  "level": 3,
  "frame": null,
  "languages": [
    "Hindi"
  ],
  "termsAcceptedVersion": 1,
  "termsAcceptedAt": "2026-12-11T06:30:00.000Z",
  "mustAcceptTerms": false,
  "createdAt": "2026-12-11T06:30:00.000Z",
  "updatedAt": "2026-12-11T06:35:00.000Z"
}
```

**Errors:** `UNAUTHORIZED` (401)

### PATCH /v1/me — Update display name / bio / gender

Send only the fields to change. A display name is needed before calls, match, rooms, gifts and the host application.

**Auth:** Bearer token, active account.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `displayName` | string | no | Trimmed; cannot be blank; 1-32 characters; e.g. `Asha` |
| `bio` | string | no | 0-160 characters; e.g. `Hello there` |
| `gender` | "female" \| "male" \| "other" \| null | no | Optional; send null to clear it |
| `languages` | string[] \| null | no | Up to 5; the same language twice (any case) is kept once. null or [] clears them |

```json
{
  "displayName": "Asha",
  "bio": "Hello there",
  "gender": "female",
  "languages": [
    "Hindi",
    "English"
  ]
}
```

**Response 200** — [Account](#account)

```json
{
  "id": "usr_12",
  "countryIso": "IN",
  "dialCode": "91",
  "phone": "9876543210",
  "displayName": "Asha",
  "bio": "Hello there",
  "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/3f2a9c0d1e5b4a7c8d9e0f1a2b3c4d5e.jpg",
  "gender": "female",
  "ageConfirmed": true,
  "ageConfirmedAt": "2026-12-11T06:31:00.000Z",
  "status": "active",
  "isVip": false,
  "vipExpiresAt": null,
  "hostVerification": "none",
  "availability": "offline",
  "coinBalance": 250,
  "level": 3,
  "frame": null,
  "languages": [
    "Hindi"
  ],
  "termsAcceptedVersion": 1,
  "termsAcceptedAt": "2026-12-11T06:30:00.000Z",
  "mustAcceptTerms": false,
  "createdAt": "2026-12-11T06:30:00.000Z",
  "updatedAt": "2026-12-11T06:35:00.000Z"
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403)

### DELETE /v1/me — Delete my account

Permanent. Works for suspended and blocked accounts too (app-store rule). Ask the user to confirm first and warn that coins and unpaid earnings are lost. At once: every session is logged out, the profile (name, bio, photo, gender) is cleared, calls, the room and a match search end, and the host leaves the host list. Money, call and report records are kept as the law requires, without the name. For 180 days (IT Rules 2021) the phone number, chats, voice notes, KYC documents, payout details and support tickets are kept; then they are erased (chats also leave the other person's list). Without the app: POST /account-deletion/code, or the web page /account/delete. An active account frees its phone number at once, so it can sign up again as a new account; a suspended or blocked account keeps its number blocked, also after the 180 days (logging in with it gives ACCOUNT_DELETED). Not possible while a payout request is waiting.

**Auth:** Bearer token. Works for suspended and blocked accounts too.

**Rate limit:** 5 per hour.

**Response 200** — [Ok](#ok)

```json
{
  "ok": true
}
```

**Errors:** `UNAUTHORIZED` (401), `PAYOUT_PENDING` (409), `TOO_MANY_REQUESTS` (429)

### POST /v1/me/avatar — Upload profile photo

JPEG or PNG, max 5 MB. The real file type is checked, not the file name.

**Auth:** Bearer token, active account.

**Body (multipart/form-data)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `file` | file | yes | JPEG or PNG image |

**Response 200** — [Account](#account)

```json
{
  "id": "usr_12",
  "countryIso": "IN",
  "dialCode": "91",
  "phone": "9876543210",
  "displayName": "Asha",
  "bio": "Hello there",
  "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/3f2a9c0d1e5b4a7c8d9e0f1a2b3c4d5e.jpg",
  "gender": "female",
  "ageConfirmed": true,
  "ageConfirmedAt": "2026-12-11T06:31:00.000Z",
  "status": "active",
  "isVip": false,
  "vipExpiresAt": null,
  "hostVerification": "none",
  "availability": "offline",
  "coinBalance": 250,
  "level": 3,
  "frame": null,
  "languages": [
    "Hindi"
  ],
  "termsAcceptedVersion": 1,
  "termsAcceptedAt": "2026-12-11T06:30:00.000Z",
  "mustAcceptTerms": false,
  "createdAt": "2026-12-11T06:30:00.000Z",
  "updatedAt": "2026-12-11T06:35:00.000Z"
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403)

### POST /v1/me/age-confirmation — Confirm 18+

Needed once before calls, random match, joining rooms, sending gifts and the host application. Sets ageConfirmedAt (asking again keeps the first time).

**Auth:** Bearer token, active account.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `confirmed` | "true" | yes |  |

```json
{
  "confirmed": true
}
```

**Response 200** — [Account](#account)

```json
{
  "id": "usr_12",
  "countryIso": "IN",
  "dialCode": "91",
  "phone": "9876543210",
  "displayName": "Asha",
  "bio": "Hello there",
  "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/3f2a9c0d1e5b4a7c8d9e0f1a2b3c4d5e.jpg",
  "gender": "female",
  "ageConfirmed": true,
  "ageConfirmedAt": "2026-12-11T06:31:00.000Z",
  "status": "active",
  "isVip": false,
  "vipExpiresAt": null,
  "hostVerification": "none",
  "availability": "offline",
  "coinBalance": 250,
  "level": 3,
  "frame": null,
  "languages": [
    "Hindi"
  ],
  "termsAcceptedVersion": 1,
  "termsAcceptedAt": "2026-12-11T06:30:00.000Z",
  "mustAcceptTerms": false,
  "createdAt": "2026-12-11T06:30:00.000Z",
  "updatedAt": "2026-12-11T06:35:00.000Z"
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403)

### POST /v1/account-deletion/code — Account deletion without the app: send a code

For deleting an account without logging in (the web page `/account/delete` uses the same flow; Play Store asks for one). Sends a 6-digit deletion code by SMS. The answer is the same whether or not the number has an account, so it tells nobody who uses SJoy; a code is sent only when there is an account to delete. A deletion code cannot log in, and a login code cannot delete. Shares the 5-codes-per-hour limit of the number with login.

**Auth:** Public.

**Rate limit:** 20 per hour per IP, plus 5 codes per hour per number.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `countryIso` | string | yes | ISO country code, 2 letters; e.g. `IN` |
| `dialCode` | string | yes | Country calling code, digits only (a number is also accepted). Must match countryIso; e.g. `91` |
| `phone` | string | yes | Digits only, no leading 0. India: 10 digits starting 6-9. Others: 6-15 digits; e.g. `9876543210` |

```json
{
  "countryIso": "IN",
  "dialCode": "91",
  "phone": "9876543210"
}
```

**Response 200**

```json
{
  "sent": true,
  "expiresInSeconds": 300
}
```

**Errors:** `VALIDATION` (400), `TOO_MANY_REQUESTS` (429), `SMS_NOT_CONFIGURED` (503)

### POST /v1/account-deletion/confirm — Account deletion without the app: delete

Deletes the account of the number, exactly like DELETE /me (also suspended and blocked accounts). Checked before the code is used up: a pending payout gives PAYOUT_PENDING and the same code works again once it is settled.

**Auth:** Public.

**Rate limit:** 60 per 15 minutes per IP.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `countryIso` | string | yes | ISO country code, 2 letters; e.g. `IN` |
| `dialCode` | string | yes | Country calling code, digits only (a number is also accepted). Must match countryIso; e.g. `91` |
| `phone` | string | yes | Digits only, no leading 0. India: 10 digits starting 6-9. Others: 6-15 digits; e.g. `9876543210` |
| `code` | string | yes | 6 digits, from POST /account-deletion/code; e.g. `123456` |
| `confirm` | "true" | yes | The user confirmed: the account is deleted now, coins and unpaid earnings are lost |

```json
{
  "countryIso": "IN",
  "dialCode": "91",
  "phone": "9876543210",
  "code": "123456",
  "confirm": true
}
```

**Response 200**

```json
{
  "ok": true,
  "deletedAt": "2026-12-18T12:30:00.000Z"
}
```

**Errors:** `VALIDATION` (400), `OTP_INVALID` (401), `OTP_EXPIRED` (401), `NOT_FOUND` (404), `PAYOUT_PENDING` (409), `TOO_MANY_REQUESTS` (429)

### POST /v1/me/terms-acceptance — Accept the current Terms

For an account with mustAcceptTerms true (new Terms were published): show the Terms page with an "I agree" button and call this. Accepting a version the account already accepted keeps the first time. Works for suspended accounts too.

**Auth:** Bearer token. Works for suspended and blocked accounts too.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `accepted` | "true" | yes |  |

```json
{
  "accepted": true
}
```

**Response 200** — [Account](#account)

```json
{
  "id": "usr_12",
  "countryIso": "IN",
  "dialCode": "91",
  "phone": "9876543210",
  "displayName": "Asha",
  "bio": "Hello there",
  "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/3f2a9c0d1e5b4a7c8d9e0f1a2b3c4d5e.jpg",
  "gender": "female",
  "ageConfirmed": true,
  "ageConfirmedAt": "2026-12-11T06:31:00.000Z",
  "status": "active",
  "isVip": false,
  "vipExpiresAt": null,
  "hostVerification": "none",
  "availability": "offline",
  "coinBalance": 250,
  "level": 3,
  "frame": null,
  "languages": [
    "Hindi"
  ],
  "termsAcceptedVersion": 1,
  "termsAcceptedAt": "2026-12-11T06:30:00.000Z",
  "mustAcceptTerms": false,
  "createdAt": "2026-12-11T06:30:00.000Z",
  "updatedAt": "2026-12-11T06:35:00.000Z"
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401)

### PUT /v1/me/device — Save push (FCM) token

Call after login, on every app start, and whenever Firebase gives a new token (onTokenRefresh). One token per login: a new one replaces the old one. If another account used this token before (same phone), it moves to you. Works for suspended accounts too. Logout removes it, and only logged-in devices get push.

**Auth:** Bearer token. Works for suspended and blocked accounts too.

**Rate limit:** 60 per hour (with delete).

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `token` | string | yes | 1-512 characters; e.g. `fcm-token-from-firebase` |
| `platform` | "android" \| "ios" | yes |  |

```json
{
  "token": "fcm-token-from-firebase",
  "platform": "android"
}
```

**Response 200** — [Ok](#ok)

```json
{
  "ok": true
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `TOO_MANY_REQUESTS` (429)

### DELETE /v1/me/device — Stop push to this device

Removes the token of this login, e.g. when the user turns notifications off. No need to call it before logout: logout does it.

**Auth:** Bearer token. Works for suspended and blocked accounts too.

**Rate limit:** 60 per hour (with save).

**Response 200** — [Ok](#ok)

```json
{
  "ok": true
}
```

**Errors:** `UNAUTHORIZED` (401), `TOO_MANY_REQUESTS` (429)

### GET /v1/me/settings — Push settings

Load on the Settings screen and after login. Defaults: both true.

**Auth:** Bearer token. Works for suspended and blocked accounts too.

**Response 200** — [UserSettings](#usersettings)

```json
{
  "pushEnabled": true,
  "messagePreview": true
}
```

**Errors:** `UNAUTHORIZED` (401)

### PATCH /v1/me/settings — Change push settings

Send any of the keys; the answer has all of them. An unknown key is a VALIDATION error that names it. On an error, put the switch back. Other settings (online status, read receipts, private profile) do not exist: no feature uses them.

**Auth:** Bearer token, active account.

**Rate limit:** 30 per minute.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `pushEnabled` | boolean | no | e.g. `false` |
| `messagePreview` | boolean | no | e.g. `true` |

```json
{
  "pushEnabled": false,
  "messagePreview": true
}
```

**Response 200** — [UserSettings](#usersettings)

```json
{
  "pushEnabled": false,
  "messagePreview": true
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `TOO_MANY_REQUESTS` (429)

### GET /v1/me/activity — Open call and room

What is still open for you: your ringing or active call, and the live room you host or listen in. Call it on app start, when the app comes back from the background and after the socket reconnects. If something is open that the app is not showing (it crashed or was closed), take the user back to it, or end it: `POST /calls/{id}/end`, `POST /rooms/{id}/end` (roomRole host) or `POST /rooms/{id}/leave` (roomRole listener). Until then a host shows busy and gets no calls.

**Auth:** Bearer token. Works for suspended and blocked accounts too.

**Response 200**

```json
{
  "call": {
    "id": "call_7",
    "type": "voice",
    "status": "active",
    "ratePerMinute": 4,
    "callerId": "usr_12",
    "calleeId": "usr_5",
    "coinsCharged": 8,
    "peer": {
      "id": "usr_5",
      "displayName": "Maya",
      "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
      "isVip": false,
      "level": 3,
      "frame": null,
      "rating": 4.6,
      "ratingCount": 28,
      "hostApprovedAt": "2026-12-15T09:00:00.000Z",
      "popularityScore": 63.4,
      "languages": [
        "Hindi"
      ],
      "isBoosted": false,
      "photos": [
        "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg"
      ],
      "coverVideoUrl": null,
      "coverThumbUrl": null
    },
    "durationSeconds": 75,
    "endReason": null,
    "startedAt": "2026-12-11T06:30:00.000Z",
    "endedAt": null,
    "createdAt": "2026-12-11T06:29:52.000Z",
    "hostEarnings": 3
  },
  "room": {
    "id": "room_3",
    "name": "Night talk",
    "status": "live",
    "isPaid": false,
    "entryFee": 0,
    "listenerCount": 4,
    "listenerLimit": null,
    "vipSeats": 0,
    "notice": "Be kind, no spam",
    "seatCount": 15,
    "host": {
      "id": "usr_5",
      "displayName": "Maya",
      "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
      "isVip": false,
      "level": 3,
      "frame": null
    },
    "createdAt": "2026-12-18T10:00:00.000Z",
    "endedAt": null
  },
  "roomRole": "host"
}
```

**Errors:** `UNAUTHORIZED` (401)

## Host: verification, availability, earnings

### GET /v1/host/verification — My host application status

**Auth:** Bearer token, active account.

**Response 200** — [Verification](#verification)

```json
{
  "status": "pending",
  "age": 24,
  "fullName": "Maya Rao",
  "gender": "female",
  "rejectReason": null,
  "submittedAt": "2026-12-11T06:30:00.000Z",
  "reviewedAt": null,
  "agreementVersion": 1,
  "agreementAcceptedAt": "2026-12-11T06:30:00.000Z",
  "currentAgreementVersion": 1,
  "mustAcceptAgreement": false
}
```

**Errors:** `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403)

### POST /v1/host/verification — Apply to become a host

Allowed when your host status is none or rejected, you have a display name and you confirmed 18+. Show the Host Agreement (hostAgreementUrl in GET /config) with an "I agree" checkbox; without it the answer is VALIDATION ("Please accept the Host Agreement to apply"). Documents are stored privately (never public). An admin approves or rejects; the app then gets the socket event host.verification.

**Auth:** Bearer token, active account.

**Body (multipart/form-data)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `fullName` | string | yes | Name as on the ID; 2-64 characters; e.g. `Maya Rao` |
| `age` | integer | yes | 18 to 80; e.g. `24` |
| `gender` | "female" \| "male" \| "other" | no | Optional |
| `agreementAccepted` | string | yes | The Host Agreement checkbox: "true" (also accepted: "1", "on"); e.g. `true` |
| `identity` | file | yes | ID document: JPEG, PNG or PDF, max 8 MB |
| `ageProof` | file | yes | Age proof: JPEG, PNG or PDF, max 8 MB |

**Response 200** — [Verification](#verification)

```json
{
  "status": "pending",
  "age": 24,
  "fullName": "Maya Rao",
  "gender": "female",
  "rejectReason": null,
  "submittedAt": "2026-12-11T06:30:00.000Z",
  "reviewedAt": null,
  "agreementVersion": 1,
  "agreementAcceptedAt": "2026-12-11T06:30:00.000Z",
  "currentAgreementVersion": 1,
  "mustAcceptAgreement": false
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `PROFILE_INCOMPLETE` (403), `AGE_NOT_CONFIRMED` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `ALREADY_PENDING` (409), `ALREADY_APPROVED` (409)

### POST /v1/host/agreement-acceptance — Accept the current Host Agreement

When GET /host/verification has mustAcceptAgreement true (SJoy published a new Host Agreement): show it with an "I agree" button and call this. INVALID_STATE without a pending or approved application (the agreement is accepted with the form).

**Auth:** Bearer token, active account.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `accepted` | "true" | yes |  |

```json
{
  "accepted": true
}
```

**Response 200** — [Verification](#verification)

```json
{
  "status": "pending",
  "age": 24,
  "fullName": "Maya Rao",
  "gender": "female",
  "rejectReason": null,
  "submittedAt": "2026-12-11T06:30:00.000Z",
  "reviewedAt": null,
  "agreementVersion": 1,
  "agreementAcceptedAt": "2026-12-11T06:30:00.000Z",
  "currentAgreementVersion": 1,
  "mustAcceptAgreement": false
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `INVALID_STATE` (409)

### PATCH /v1/host/availability — Go online / offline

Only online or offline. While in a call or live room the server shows busy.

**Auth:** Bearer token, active account with an approved host application.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `availability` | "online" \| "offline" | yes |  |

```json
{
  "availability": "online"
}
```

**Response 200** — [Account](#account)

```json
{
  "id": "usr_12",
  "countryIso": "IN",
  "dialCode": "91",
  "phone": "9876543210",
  "displayName": "Asha",
  "bio": "Hello there",
  "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/3f2a9c0d1e5b4a7c8d9e0f1a2b3c4d5e.jpg",
  "gender": "female",
  "ageConfirmed": true,
  "ageConfirmedAt": "2026-12-11T06:31:00.000Z",
  "status": "active",
  "isVip": false,
  "vipExpiresAt": null,
  "hostVerification": "none",
  "availability": "offline",
  "coinBalance": 250,
  "level": 3,
  "frame": null,
  "languages": [
    "Hindi"
  ],
  "termsAcceptedVersion": 1,
  "termsAcceptedAt": "2026-12-11T06:30:00.000Z",
  "mustAcceptTerms": false,
  "createdAt": "2026-12-11T06:30:00.000Z",
  "updatedAt": "2026-12-11T06:35:00.000Z"
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `HOST_NOT_APPROVED` (403)

### GET /v1/host/earnings — Earnings balance and history

today and thisMonth are in IST. Items are earning rows, newest first.

**Auth:** Bearer token, active account with an approved host application.

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `cursor` | string | no | nextCursor from the previous page. Leave out for the first page. |
| `limit` | integer | no | Page size, 1-50; 1 to 50; default 20 |

**Response 200**

```json
{
  "earningsBalance": 1240,
  "today": 36,
  "thisMonth": 980,
  "items": [
    {
      "id": "led_31",
      "type": "call_earn",
      "coins": 2,
      "title": "Voice call",
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ],
  "nextCursor": null
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `HOST_NOT_APPROVED` (403)

### GET /v1/host/payouts — My payout requests

Newest first, last 100.

**Auth:** Bearer token, active account with an approved host application.

**Response 200**

```json
{
  "items": [
    {
      "id": "pay_2",
      "coins": 500,
      "method": "upi",
      "status": "pending",
      "rejectReason": null,
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ]
}
```

**Errors:** `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `HOST_NOT_APPROVED` (403)

### POST /v1/host/payouts — Request a payout

The coins leave the earnings balance at once. If admin rejects, they come back. Bank/UPI details are stored encrypted.

**Auth:** Bearer token, active account with an approved host application.

**Body (JSON) — option 1**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `coins` | integer | yes | 1 to ∞; e.g. `500` |
| `method` | "upi" | yes |  |
| `details` | object | yes |  |
| `details.vpa` | string | yes | e.g. `maya@okaxis` |

```json
{
  "coins": 500,
  "method": "upi",
  "details": {
    "vpa": "maya@okaxis"
  }
}
```

**Body (JSON) — option 2**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `coins` | integer | yes | 1 to ∞; e.g. `500` |
| `method` | "bank" | yes |  |
| `details` | object | yes |  |
| `details.accountName` | string | yes | 0-80 characters; e.g. `Maya Rao` |
| `details.accountNumber` | string | yes | 9-18 digits; e.g. `123456789012` |
| `details.ifsc` | string | yes | 4 letters, 0, 6 letters/digits; e.g. `HDFC0001234` |

```json
{
  "coins": 500,
  "method": "bank",
  "details": {
    "accountName": "Maya Rao",
    "accountNumber": "123456789012",
    "ifsc": "HDFC0001234"
  }
}
```

**Response 200** — [Payout](#payout)

```json
{
  "id": "pay_2",
  "coins": 500,
  "method": "upi",
  "status": "pending",
  "rejectReason": null,
  "createdAt": "2026-12-11T06:30:00.000Z"
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `INSUFFICIENT_COINS` (402), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `HOST_NOT_APPROVED` (403)

### GET /v1/host/media — My photos and cover video

Everything you uploaded, also pending and rejected items (with the reason). Photos in your order (main first), then videos. Only approved items show to users.

**Auth:** Bearer token, active account with an approved host application.

**Response 200**

```json
{
  "items": [
    {
      "id": "med_7",
      "kind": "photo",
      "url": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg",
      "thumbUrl": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg",
      "status": "pending",
      "rejectReason": null,
      "durationSeconds": null,
      "createdAt": "2026-12-21T09:00:00.000Z"
    }
  ]
}
```

**Errors:** `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `HOST_NOT_APPROVED` (403)

### POST /v1/host/media — Upload a photo or the cover video

Every upload waits for SJoy to approve it (a rejection comes as a media.rejected push with the reason). Photos: JPG, PNG or WebP up to 10 MB; at most hostMaxPhotos (GET /config), pending ones count, rejected ones do not (MEDIA_LIMIT). New photos go last. Video: MP4, MOV, 3GP, WebM or MKV up to 100 MB and coverVideoMaxSeconds + 1 s (VIDEO_TOO_LONG); the server makes a 720p H.264 MP4 and a poster frame, which takes a few seconds. One video waits at a time (MEDIA_LIMIT); once approved it replaces your old cover video. VIDEO_PROCESSING_UNAVAILABLE: the server cannot process videos right now.

**Auth:** Bearer token, active account with an approved host application.

**Rate limit:** 30 per hour.

**Body (multipart/form-data)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `kind` | "photo" \| "video" | yes |  |
| `file` | file | yes | The photo or video |

**Response 200**

```json
{
  "item": {
    "id": "med_7",
    "kind": "photo",
    "url": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg",
    "thumbUrl": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg",
    "status": "pending",
    "rejectReason": null,
    "durationSeconds": null,
    "createdAt": "2026-12-21T09:00:00.000Z"
  }
}
```

**Errors:** `VALIDATION` (400), `VIDEO_TOO_LONG` (400), `UNSUPPORTED_FORMAT` (400), `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `HOST_NOT_APPROVED` (403), `MEDIA_LIMIT` (409), `TOO_MANY_REQUESTS` (429), `VIDEO_PROCESSING_UNAVAILABLE` (503)

### PUT /v1/host/media/order — Reorder photos

Your photo ids in the new order; the first is the main photo. Photos you leave out keep their order after these.

**Auth:** Bearer token, active account with an approved host application.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `ids` | string[] | yes |  |

```json
{
  "ids": [
    "med_7"
  ]
}
```

**Response 200**

```json
{
  "items": [
    {
      "id": "med_7",
      "kind": "photo",
      "url": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg",
      "thumbUrl": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg",
      "status": "pending",
      "rejectReason": null,
      "durationSeconds": null,
      "createdAt": "2026-12-21T09:00:00.000Z"
    }
  ]
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `HOST_NOT_APPROVED` (403), `NOT_FOUND` (404)

### DELETE /v1/host/media/{id} — Delete a photo or video

Any status. The file is removed.

**Auth:** Bearer token, active account with an approved host application.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Media id; e.g. `med_1` |

**Response 200** — [Ok](#ok)

```json
{
  "ok": true
}
```

**Errors:** `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `HOST_NOT_APPROVED` (403), `NOT_FOUND` (404)

## Hosts list

### GET /v1/hosts — Browse hosts

Without feed: online first, then busy, then offline. Hides yourself and anyone blocked either way. Filters can be combined; an empty value means no filter. The socket event host.availability tells you when a host turns online, busy or offline.

**Tabs (feed):** `live` online now (boosted, then by popularity); `foryou` online first, then busy, then offline, each boosted first and then by popularityScore; `popular` hosts approved more than newHostDays ago, boosted first, then by popularityScore; `new` hosts approved in the last newHostDays days, newest first. The order changes every few minutes, so a feed cursor is a position: a host may appear on two pages; drop duplicates by id.

**Auth:** Bearer token, active account.

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `feed` | "live" \| "foryou" \| "popular" \| "new" | no | A home tab (see above). Leave out for the plain list |
| `availability` | "online" \| "offline" \| "busy" | no | Only this availability |
| `gender` | "female" \| "male" \| "other" | no | Only this gender (hosts who did not give one are left out) |
| `q` | string | no | Search: part of the display name, any case (max 32 characters); 0-32 characters; e.g. `may` |
| `cursor` | string | no | nextCursor from the previous page. Leave out for the first page. |
| `limit` | integer | no | Page size, 1-50; 1 to 50; default 20 |

**Response 200**

```json
{
  "items": [
    {
      "id": "usr_5",
      "displayName": "Maya",
      "bio": "Let us talk music",
      "avatarUrl": "",
      "gender": "female",
      "age": 24,
      "countryIso": "IN",
      "availability": "online",
      "isVip": false,
      "isHost": true,
      "isFavorite": false,
      "rating": 4.6,
      "ratingCount": 28,
      "hostApprovedAt": "2026-12-15T09:00:00.000Z",
      "popularityScore": 63.4,
      "level": 12,
      "languages": [
        "Hindi"
      ],
      "isBoosted": false,
      "frame": "queen",
      "photos": [
        "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg"
      ],
      "coverVideoUrl": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/9f8e7d.mp4",
      "coverThumbUrl": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/9f8e7d.jpg"
    }
  ],
  "nextCursor": null
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403)

### GET /v1/hosts/favorites — My favorite hosts

Newest saved first. Hosts hidden right now (blocked, suspended, no longer a host) are left out but stay saved.

**Auth:** Bearer token, active account.

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `cursor` | string | no | nextCursor from the previous page. Leave out for the first page. |
| `limit` | integer | no | Page size, 1-50; 1 to 50; default 20 |

**Response 200**

```json
{
  "items": [
    {
      "id": "usr_5",
      "displayName": "Maya",
      "bio": "Let us talk music",
      "avatarUrl": "",
      "gender": "female",
      "age": 24,
      "countryIso": "IN",
      "availability": "online",
      "isVip": false,
      "isHost": true,
      "isFavorite": false,
      "rating": 4.6,
      "ratingCount": 28,
      "hostApprovedAt": "2026-12-15T09:00:00.000Z",
      "popularityScore": 63.4,
      "level": 12,
      "languages": [
        "Hindi"
      ],
      "isBoosted": false,
      "frame": "queen",
      "photos": [
        "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg"
      ],
      "coverVideoUrl": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/9f8e7d.mp4",
      "coverThumbUrl": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/9f8e7d.jpg"
    }
  ],
  "nextCursor": null
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403)

### GET /v1/hosts/{id} — Host profile

The host list item (photos, cover video, rating, level...) plus totalCalls. Your own host profile works too (preview).

**Auth:** Bearer token, active account.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Host user id; e.g. `usr_1` |

**Response 200** — [HostProfile](#hostprofile)

```json
{
  "id": "usr_5",
  "displayName": "Maya",
  "bio": "Let us talk music",
  "avatarUrl": "",
  "gender": "female",
  "age": 24,
  "countryIso": "IN",
  "availability": "online",
  "isVip": false,
  "isHost": true,
  "isFavorite": false,
  "rating": 4.6,
  "ratingCount": 28,
  "hostApprovedAt": "2026-12-15T09:00:00.000Z",
  "popularityScore": 63.4,
  "level": 12,
  "languages": [
    "Hindi"
  ],
  "isBoosted": false,
  "frame": "queen",
  "photos": [
    "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg"
  ],
  "coverVideoUrl": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/9f8e7d.mp4",
  "coverThumbUrl": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/9f8e7d.jpg",
  "totalCalls": 120
}
```

**Errors:** `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404)

### POST /v1/hosts/{id}/favorite — Add host to favorites

Saving again is fine.

**Auth:** Bearer token, active account.

**Rate limit:** 60 per minute (with remove).

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Host user id; e.g. `usr_1` |

**Response 200** — [FavoriteState](#favoritestate)

```json
{
  "ok": true,
  "isFavorite": true
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `TOO_MANY_REQUESTS` (429)

### DELETE /v1/hosts/{id}/favorite — Remove host from favorites

Removing one that is not saved is fine.

**Auth:** Bearer token, active account.

**Rate limit:** 60 per minute (with add).

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Host user id; e.g. `usr_1` |

**Response 200** — [FavoriteState](#favoritestate)

```json
{
  "ok": true,
  "isFavorite": true
}
```

**Errors:** `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `TOO_MANY_REQUESTS` (429)

## Chat

### GET /v1/conversations — My chats

Most recent activity first. Chats without messages and blocked chats are not listed.

**Auth:** Bearer token, active account.

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `cursor` | string | no | nextCursor from the previous page. Leave out for the first page. |
| `limit` | integer | no | Page size, 1-50; 1 to 50; default 20 |

**Response 200**

```json
{
  "items": [
    {
      "id": "cnv_3",
      "peer": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "",
        "isVip": false,
        "level": 0,
        "frame": null,
        "availability": "online"
      },
      "lastMessage": {
        "type": "text",
        "preview": "See you at 8?",
        "createdAt": "2026-12-11T06:30:00.000Z"
      },
      "unreadCount": 2
    }
  ],
  "nextCursor": null
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403)

### POST /v1/conversations — Open a chat with a user

Returns the existing chat or creates it (lastMessage is null for a new one).

**Auth:** Bearer token, active account.

**Rate limit:** 30 per minute.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `userId` | string | yes | e.g. `usr_5` |

```json
{
  "userId": "usr_5"
}
```

**Response 200** — [Conversation](#conversation)

```json
{
  "id": "cnv_3",
  "peer": {
    "id": "usr_5",
    "displayName": "Maya",
    "avatarUrl": "",
    "isVip": false,
    "level": 0,
    "frame": null,
    "availability": "online"
  },
  "lastMessage": {
    "type": "text",
    "preview": "See you at 8?",
    "createdAt": "2026-12-11T06:30:00.000Z"
  },
  "unreadCount": 2
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `USER_BLOCKED` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `TOO_MANY_REQUESTS` (429)

### GET /v1/conversations/{id}/messages — Messages of a chat

Newest first.

**Auth:** Bearer token, active account.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Conversation id; e.g. `cnv_1` |

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `cursor` | string | no | nextCursor from the previous page. Leave out for the first page. |
| `limit` | integer | no | Page size, 1-100; 1 to 100; default 30 |

**Response 200**

```json
{
  "items": [
    {
      "id": "msg_41",
      "senderId": "usr_12",
      "type": "text",
      "text": "See you at 8?",
      "voiceUrl": null,
      "durationSeconds": null,
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ],
  "nextCursor": null
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404)

### POST /v1/conversations/{id}/messages — Send a text message

Both users get the `chat.message` socket event; the other user also gets a push.

**Auth:** Bearer token, active account.

**Rate limit:** 60 per minute.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Conversation id; e.g. `cnv_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `type` | "text" | yes |  |
| `text` | string | yes | Cannot be blank; 1-2000 characters; e.g. `See you at 8?` |

```json
{
  "type": "text",
  "text": "See you at 8?"
}
```

**Response 200** — [Message](#message)

```json
{
  "id": "msg_41",
  "senderId": "usr_12",
  "type": "text",
  "text": "See you at 8?",
  "voiceUrl": null,
  "durationSeconds": null,
  "createdAt": "2026-12-11T06:30:00.000Z"
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `USER_BLOCKED` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `TOO_MANY_REQUESTS` (429)

### POST /v1/conversations/{id}/voice-notes — Send a voice note

m4a or aac, max 60 seconds, max 5 MB. voiceUrl in the reply is a signed link valid 24 hours.

**Auth:** Bearer token, active account.

**Rate limit:** 20 per minute.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Conversation id; e.g. `cnv_1` |

**Body (multipart/form-data)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `file` | file | yes | m4a or aac audio |

**Response 200** — [Message](#message)

```json
{
  "id": "msg_41",
  "senderId": "usr_12",
  "type": "text",
  "text": "See you at 8?",
  "voiceUrl": null,
  "durationSeconds": null,
  "createdAt": "2026-12-11T06:30:00.000Z"
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `USER_BLOCKED` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `TOO_MANY_REQUESTS` (429)

### POST /v1/conversations/{id}/read — Mark chat as read

**Auth:** Bearer token, active account.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Conversation id; e.g. `cnv_1` |

**Response 200** — [Ok](#ok)

```json
{
  "ok": true
}
```

**Errors:** `UNAUTHORIZED` (401), `FORBIDDEN` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404)

## Block

### GET /v1/users/blocked — People you blocked

Only people you blocked, not who blocked you; newest block first. Use it for Settings → Blocked users (it survives reinstalls). Unblock with DELETE /users/{id}/block.

**Auth:** Bearer token, active account.

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `cursor` | string | no | nextCursor from the previous page. Leave out for the first page. |
| `limit` | integer | no | Page size, 1-100; 1 to 100; default 50 |

**Response 200**

```json
{
  "items": [
    {
      "id": "usr_702",
      "displayName": "Ria",
      "avatarUrl": "",
      "isVip": false,
      "blockedAt": "2026-12-18T10:00:00.000Z"
    }
  ],
  "nextCursor": null
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403)

### POST /v1/users/{id}/block — Block a user

Hides chats and hosts both ways, and stops messages and calls between you.

**Auth:** Bearer token, active account.

**Rate limit:** 30 per minute (with unblock).

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | User id; e.g. `usr_1` |

**Response 200** — [Ok](#ok)

```json
{
  "ok": true
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `TOO_MANY_REQUESTS` (429)

### DELETE /v1/users/{id}/block — Unblock a user

**Auth:** Bearer token, active account.

**Rate limit:** 30 per minute (with block).

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | User id; e.g. `usr_1` |

**Response 200** — [Ok](#ok)

```json
{
  "ok": true
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `TOO_MANY_REQUESTS` (429)

## Calls

### GET /v1/calls — Call history

Calls you made or received, newest first.

**Auth:** Bearer token, active account.

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `cursor` | string | no | nextCursor from the previous page. Leave out for the first page. |
| `limit` | integer | no | Page size, 1-50; 1 to 50; default 20 |

**Response 200**

```json
{
  "items": [
    {
      "id": "call_7",
      "type": "voice",
      "status": "active",
      "ratePerMinute": 4,
      "callerId": "usr_12",
      "calleeId": "usr_5",
      "coinsCharged": 8,
      "peer": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null,
        "rating": 4.6,
        "ratingCount": 28,
        "hostApprovedAt": "2026-12-15T09:00:00.000Z",
        "popularityScore": 63.4,
        "languages": [
          "Hindi"
        ],
        "isBoosted": false,
        "photos": [
          "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg"
        ],
        "coverVideoUrl": null,
        "coverThumbUrl": null
      },
      "durationSeconds": 75,
      "endReason": null,
      "startedAt": "2026-12-11T06:30:00.000Z",
      "endedAt": null,
      "createdAt": "2026-12-11T06:29:52.000Z",
      "hostEarnings": 3
    }
  ],
  "nextCursor": null
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403)

### POST /v1/calls — Call a host

Starts a ringing call; nothing is charged yet. The host gets `call.incoming` and a push. Unanswered after 30 s it becomes missed. You need coins for at least one minute.

Billing: minute 1 is charged when the host accepts, then each minute at its start. If the next minute cannot be paid the call ends with endReason insufficient_coins (`call.low_balance` comes first).

**Auth:** Bearer token, active account.

**Rate limit:** 20 per minute.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `calleeId` | string | yes | e.g. `usr_5` |
| `type` | "voice" \| "video" | yes |  |

```json
{
  "calleeId": "usr_5",
  "type": "voice"
}
```

**Response 200** — [Call](#call)

```json
{
  "id": "call_7",
  "type": "voice",
  "status": "ringing",
  "ratePerMinute": 4,
  "callerId": "usr_12",
  "calleeId": "usr_5",
  "coinsCharged": 0,
  "peer": {
    "id": "usr_5",
    "displayName": "Maya",
    "avatarUrl": "",
    "isVip": false,
    "level": 12,
    "frame": null,
    "rating": 4.6,
    "ratingCount": 28,
    "hostApprovedAt": "2026-12-01T09:00:00.000Z",
    "popularityScore": 63.4,
    "languages": [
      "Hindi"
    ],
    "isBoosted": false,
    "photos": [],
    "coverVideoUrl": null,
    "coverThumbUrl": null
  },
  "durationSeconds": 0,
  "endReason": null,
  "startedAt": null,
  "endedAt": null,
  "createdAt": "2026-12-11T06:29:52.000Z"
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `INSUFFICIENT_COINS` (402), `AGE_NOT_CONFIRMED` (403), `PROFILE_INCOMPLETE` (403), `HOST_NOT_APPROVED` (403), `USER_BLOCKED` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `ALREADY_IN_CALL` (409), `HOST_UNAVAILABLE` (409), `TOO_MANY_REQUESTS` (429)

### GET /v1/calls/{id} — Call details

**Auth:** Bearer token, active account.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Call id; e.g. `call_1` |

**Response 200** — [Call](#call)

```json
{
  "id": "call_7",
  "type": "voice",
  "status": "active",
  "ratePerMinute": 4,
  "callerId": "usr_12",
  "calleeId": "usr_5",
  "coinsCharged": 8,
  "peer": {
    "id": "usr_5",
    "displayName": "Maya",
    "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
    "isVip": false,
    "level": 3,
    "frame": null,
    "rating": 4.6,
    "ratingCount": 28,
    "hostApprovedAt": "2026-12-15T09:00:00.000Z",
    "popularityScore": 63.4,
    "languages": [
      "Hindi"
    ],
    "isBoosted": false,
    "photos": [
      "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg"
    ],
    "coverVideoUrl": null,
    "coverThumbUrl": null
  },
  "durationSeconds": 75,
  "endReason": null,
  "startedAt": "2026-12-11T06:30:00.000Z",
  "endedAt": null,
  "createdAt": "2026-12-11T06:29:52.000Z",
  "hostEarnings": 3
}
```

**Errors:** `UNAUTHORIZED` (401), `FORBIDDEN` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404)

### POST /v1/calls/{id}/cancel — Cancel (caller, while ringing)

**Auth:** Bearer token, active account.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Call id; e.g. `call_1` |

**Response 200** — [Call](#call)

```json
{
  "id": "call_7",
  "type": "voice",
  "status": "cancelled",
  "ratePerMinute": 4,
  "callerId": "usr_12",
  "calleeId": "usr_5",
  "coinsCharged": 0,
  "peer": {
    "id": "usr_5",
    "displayName": "Maya",
    "avatarUrl": "",
    "isVip": false,
    "level": 12,
    "frame": null,
    "rating": 4.6,
    "ratingCount": 28,
    "hostApprovedAt": "2026-12-01T09:00:00.000Z",
    "popularityScore": 63.4,
    "languages": [
      "Hindi"
    ],
    "isBoosted": false,
    "photos": [],
    "coverVideoUrl": null,
    "coverThumbUrl": null
  },
  "durationSeconds": 0,
  "endReason": "cancelled",
  "startedAt": null,
  "endedAt": "2026-12-11T06:29:58.000Z",
  "createdAt": "2026-12-11T06:29:52.000Z"
}
```

**Errors:** `UNAUTHORIZED` (401), `FORBIDDEN` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `INVALID_STATE` (409)

### POST /v1/calls/{id}/end — Hang up / cut (either side, any state)

Use it for every cut button. Active: the call ends (endReason hangup) and both sides get `call.ended`. Ringing: the caller cancels (both get `call.ended`) or the host rejects (the caller gets `call.rejected`). Already over: returns the call as it is, so calling it twice is safe.

**Auth:** Bearer token, active account.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Call id; e.g. `call_1` |

**Response 200** — [Call](#call)

```json
{
  "id": "call_7",
  "type": "voice",
  "status": "ended",
  "ratePerMinute": 4,
  "callerId": "usr_12",
  "calleeId": "usr_5",
  "coinsCharged": 8,
  "peer": {
    "id": "usr_5",
    "displayName": "Maya",
    "avatarUrl": "",
    "isVip": false,
    "level": 12,
    "frame": null,
    "rating": 4.6,
    "ratingCount": 28,
    "hostApprovedAt": "2026-12-01T09:00:00.000Z",
    "popularityScore": 63.4,
    "languages": [
      "Hindi"
    ],
    "isBoosted": false,
    "photos": [],
    "coverVideoUrl": null,
    "coverThumbUrl": null
  },
  "durationSeconds": 75,
  "endReason": "hangup",
  "startedAt": "2026-12-11T06:30:00.000Z",
  "endedAt": "2026-12-11T06:31:15.000Z",
  "createdAt": "2026-12-11T06:29:52.000Z"
}
```

**Errors:** `UNAUTHORIZED` (401), `FORBIDDEN` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404)

### POST /v1/calls/{id}/rtc — Voice/video connection details

Agora details for you in this call (see the Rtc schema). Only for an active call. Ask again to renew the token before it expires.

**Auth:** Bearer token, active account.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Call id; e.g. `call_1` |

**Response 200** — [Rtc](#rtc)

```json
{
  "provider": "agora",
  "appId": "0123456789abcdef0123456789abcdef",
  "channel": "call_7",
  "token": "007eJxTYJgVsS...",
  "uid": "usr_12",
  "expiresAt": "2026-12-11T07:30:00.000Z"
}
```

**Errors:** `UNAUTHORIZED` (401), `FORBIDDEN` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `INVALID_STATE` (409)

### POST /v1/calls/{id}/rating — Rate the host (caller)

Once per call, by the caller only (NOT_FOUND for anyone else), after the call ended and if it lasted at least ratingMinCallSeconds (CALL_TOO_SHORT). The host rating (HostItem.rating) updates at once; popularity within 15 minutes.

**Auth:** Bearer token, active account.

**Rate limit:** 20 per minute.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Call id; e.g. `call_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `stars` | integer | yes | 1 to 5; e.g. `4` |
| `comment` | string | no | 0-300 characters; e.g. `Nice talk` |

```json
{
  "stars": 4,
  "comment": "Nice talk"
}
```

**Response 200** — [CallRating](#callrating)

```json
{
  "ok": true,
  "stars": 4,
  "comment": "Nice talk",
  "hostRating": 4.5,
  "hostRatingCount": 29
}
```

**Errors:** `VALIDATION` (400), `CALL_TOO_SHORT` (400), `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `INVALID_STATE` (409), `ALREADY_RATED` (409), `TOO_MANY_REQUESTS` (429)

### POST /v1/calls/{id}/accept — Accept (host)

Charges minute 1 and makes the call active; the caller gets `call.accepted`. 402 means the caller could not pay (the call ends); 409 means it already stopped ringing.

**Auth:** Bearer token, active account with an approved host application.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Call id; e.g. `call_1` |

**Response 200** — [Call](#call)

```json
{
  "id": "call_7",
  "type": "voice",
  "status": "active",
  "ratePerMinute": 4,
  "callerId": "usr_12",
  "calleeId": "usr_5",
  "coinsCharged": 4,
  "peer": {
    "id": "usr_12",
    "displayName": "Asha",
    "avatarUrl": "",
    "isVip": false,
    "level": 1,
    "frame": null
  },
  "durationSeconds": 0,
  "endReason": null,
  "startedAt": "2026-12-11T06:30:00.000Z",
  "endedAt": null,
  "createdAt": "2026-12-11T06:29:52.000Z",
  "hostEarnings": 2
}
```

**Errors:** `UNAUTHORIZED` (401), `INSUFFICIENT_COINS` (402), `FORBIDDEN` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `HOST_NOT_APPROVED` (403), `NOT_FOUND` (404), `INVALID_STATE` (409)

### POST /v1/calls/{id}/reject — Reject (host)

The caller gets `call.rejected`.

**Auth:** Bearer token, active account with an approved host application.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Call id; e.g. `call_1` |

**Response 200** — [Call](#call)

```json
{
  "id": "call_7",
  "type": "voice",
  "status": "rejected",
  "ratePerMinute": 4,
  "callerId": "usr_12",
  "calleeId": "usr_5",
  "coinsCharged": 0,
  "peer": {
    "id": "usr_12",
    "displayName": "Asha",
    "avatarUrl": "",
    "isVip": false,
    "level": 1,
    "frame": null
  },
  "durationSeconds": 0,
  "endReason": "rejected",
  "startedAt": null,
  "endedAt": "2026-12-11T06:29:58.000Z",
  "createdAt": "2026-12-11T06:29:52.000Z",
  "hostEarnings": 0
}
```

**Errors:** `UNAUTHORIZED` (401), `FORBIDDEN` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `HOST_NOT_APPROVED` (403), `NOT_FOUND` (404), `INVALID_STATE` (409)

## Random match

### POST /v1/match/start — Start / poll a random video match

Returns an offer (a random online host, valid 20 s) or `searching`. While searching, call this again every ~3 s. While an offer is valid, calling again returns the same offer. Needs coins for one video minute.

**Auth:** Bearer token, active account.

**Rate limit:** 60 per minute (start, accept and skip together).

**Response 200** — one of:

*MatchOffered*

```json
{
  "status": "offered",
  "offerId": "off_9",
  "host": {
    "id": "usr_5",
    "displayName": "Maya",
    "bio": "Let us talk music",
    "avatarUrl": "",
    "gender": "female",
    "age": 24,
    "countryIso": "IN",
    "availability": "online",
    "isVip": false,
    "isHost": true,
    "isFavorite": false,
    "rating": 4.6,
    "ratingCount": 28,
    "hostApprovedAt": "2026-12-15T09:00:00.000Z",
    "popularityScore": 63.4,
    "level": 12,
    "languages": [
      "Hindi"
    ],
    "isBoosted": false,
    "frame": "queen",
    "photos": [
      "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg"
    ],
    "coverVideoUrl": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/9f8e7d.mp4",
    "coverThumbUrl": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/9f8e7d.jpg"
  },
  "ratePerMinute": 6,
  "expiresInSeconds": 20
}
```

*MatchSearching*

```json
{
  "status": "searching"
}
```

**Errors:** `UNAUTHORIZED` (401), `INSUFFICIENT_COINS` (402), `AGE_NOT_CONFIRMED` (403), `PROFILE_INCOMPLETE` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `ALREADY_IN_CALL` (409), `TOO_MANY_REQUESTS` (429)

### POST /v1/match/accept — Accept the offer

Creates an active video call and charges minute 1. The host gets `match.accepted`. Same billing as calls.

**Auth:** Bearer token, active account.

**Rate limit:** 60 per minute (start, accept and skip together).

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `offerId` | string | yes | e.g. `off_9` |

```json
{
  "offerId": "off_9"
}
```

**Response 200** — [CallWithRtc](#callwithrtc)

```json
{
  "id": "call_8",
  "type": "video",
  "status": "active",
  "ratePerMinute": 6,
  "callerId": "usr_12",
  "calleeId": "usr_5",
  "coinsCharged": 6,
  "peer": {
    "id": "usr_5",
    "displayName": "Maya",
    "avatarUrl": "",
    "isVip": false,
    "level": 12,
    "frame": null,
    "rating": 4.6,
    "ratingCount": 28,
    "hostApprovedAt": "2026-12-01T09:00:00.000Z",
    "popularityScore": 63.4,
    "languages": [
      "Hindi"
    ],
    "isBoosted": false,
    "photos": [],
    "coverVideoUrl": null,
    "coverThumbUrl": null
  },
  "durationSeconds": 0,
  "endReason": null,
  "startedAt": "2026-12-11T06:30:00.000Z",
  "endedAt": null,
  "createdAt": "2026-12-11T06:30:00.000Z",
  "rtc": {
    "provider": "agora",
    "appId": "0123456789abcdef0123456789abcdef",
    "channel": "call_8",
    "token": "007eJxTYJgVsS...",
    "uid": "usr_12",
    "expiresAt": "2026-12-11T07:30:00.000Z"
  }
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `INSUFFICIENT_COINS` (402), `AGE_NOT_CONFIRMED` (403), `PROFILE_INCOMPLETE` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `OFFER_EXPIRED` (409), `ALREADY_IN_CALL` (409), `TOO_MANY_REQUESTS` (429)

### POST /v1/match/skip — Skip to the next host

A skipped host is not offered again in this search.

**Auth:** Bearer token, active account.

**Rate limit:** 60 per minute (start, accept and skip together).

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `offerId` | string | yes | e.g. `off_9` |

```json
{
  "offerId": "off_9"
}
```

**Response 200** — one of:

*MatchOffered*

```json
{
  "status": "offered",
  "offerId": "off_9",
  "host": {
    "id": "usr_5",
    "displayName": "Maya",
    "bio": "Let us talk music",
    "avatarUrl": "",
    "gender": "female",
    "age": 24,
    "countryIso": "IN",
    "availability": "online",
    "isVip": false,
    "isHost": true,
    "isFavorite": false,
    "rating": 4.6,
    "ratingCount": 28,
    "hostApprovedAt": "2026-12-15T09:00:00.000Z",
    "popularityScore": 63.4,
    "level": 12,
    "languages": [
      "Hindi"
    ],
    "isBoosted": false,
    "frame": "queen",
    "photos": [
      "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg"
    ],
    "coverVideoUrl": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/9f8e7d.mp4",
    "coverThumbUrl": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/9f8e7d.jpg"
  },
  "ratePerMinute": 6,
  "expiresInSeconds": 20
}
```

*MatchSearching*

```json
{
  "status": "searching"
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `INSUFFICIENT_COINS` (402), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `INVALID_STATE` (409), `TOO_MANY_REQUESTS` (429)

### POST /v1/match/decline — Decline and stop searching

**Auth:** Bearer token, active account.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `offerId` | string | yes | e.g. `off_9` |

```json
{
  "offerId": "off_9"
}
```

**Response 200** — [MatchLeft](#matchleft)

```json
{
  "status": "left"
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404)

### POST /v1/match/cancel — Stop searching

**Auth:** Bearer token, active account.

**Response 200** — [MatchLeft](#matchleft)

```json
{
  "status": "left"
}
```

**Errors:** `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403)

## Voice rooms and gifts

### GET /v1/rooms — Live voice rooms

Newest first. Rooms of a host blocked either way are hidden.

**Auth:** Bearer token, active account.

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `cursor` | string | no | nextCursor from the previous page. Leave out for the first page. |
| `limit` | integer | no | Page size, 1-50; 1 to 50; default 20 |

**Response 200**

```json
{
  "items": [
    {
      "id": "room_3",
      "name": "Night talk",
      "status": "live",
      "isPaid": false,
      "entryFee": 0,
      "listenerCount": 4,
      "listenerLimit": null,
      "vipSeats": 0,
      "notice": "Be kind, no spam",
      "seatCount": 15,
      "host": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "createdAt": "2026-12-18T10:00:00.000Z",
      "endedAt": null
    }
  ],
  "nextCursor": null
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403)

### POST /v1/rooms — Start a room (host)

Starts live and free (entryFee 0); only an admin makes a room paid. One live room per host, and not while in a call (ALREADY_IN_CALL); the host shows busy until it ends. The host speaks, and listeners the host puts on a stage seat. Your sockets join the room channel by themselves. A room with no listener for 30 minutes (since it started, or since the last listener left) ends by itself: `room.ended` with reason "empty". A notice with a phone number or a link gives MESSAGE_BLOCKED.

**Auth:** Bearer token, active account with an approved host application.

**Rate limit:** 30 per minute (with join).

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `name` | string | yes | 1-32 characters; e.g. `Night talk` |
| `notice` | string \| null | no | Pinned announcement; optional; 0-200 characters; e.g. `Be kind, no spam` |

```json
{
  "name": "Night talk",
  "notice": "Be kind, no spam"
}
```

**Response 200** — [RoomDetail](#roomdetail)

```json
{
  "id": "room_3",
  "name": "Night talk",
  "status": "live",
  "isPaid": false,
  "entryFee": 0,
  "listenerCount": 4,
  "listenerLimit": null,
  "vipSeats": 0,
  "notice": "Be kind, no spam",
  "seatCount": 15,
  "host": {
    "id": "usr_5",
    "displayName": "Maya",
    "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
    "isVip": false,
    "level": 3,
    "frame": null
  },
  "createdAt": "2026-12-18T10:00:00.000Z",
  "endedAt": null,
  "hostGiftCoins": 320,
  "seats": [
    {
      "index": 0,
      "user": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "muted": false,
      "mutedByHost": false,
      "locked": false,
      "giftCoins": 30
    }
  ],
  "seatRequests": [
    {
      "user": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "seat": 3,
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ],
  "myRequest": {
    "seat": 3,
    "createdAt": "2026-12-11T06:30:00.000Z"
  },
  "topGifters": [
    {
      "user": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "coins": 150
    }
  ],
  "listeners": [
    {
      "id": "usr_5",
      "displayName": "Maya",
      "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
      "isVip": false,
      "level": 3,
      "frame": null
    }
  ]
}
```

**Errors:** `VALIDATION` (400), `MESSAGE_BLOCKED` (400), `UNAUTHORIZED` (401), `AGE_NOT_CONFIRMED` (403), `PROFILE_INCOMPLETE` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `HOST_NOT_APPROVED` (403), `ALREADY_IN_CALL` (409), `TOO_MANY_REQUESTS` (429)

### GET /v1/rooms/{id} — Room with seats, listeners and top gifters

Show entryFee and free seats before joining. NOT_FOUND when the room has ended or the host and you blocked each other. seatRequests are filled only for the host.

**Auth:** Bearer token, active account.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Room id; e.g. `room_1` |

**Response 200** — [RoomDetail](#roomdetail)

```json
{
  "id": "room_3",
  "name": "Night talk",
  "status": "live",
  "isPaid": false,
  "entryFee": 0,
  "listenerCount": 4,
  "listenerLimit": null,
  "vipSeats": 0,
  "notice": "Be kind, no spam",
  "seatCount": 15,
  "host": {
    "id": "usr_5",
    "displayName": "Maya",
    "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
    "isVip": false,
    "level": 3,
    "frame": null
  },
  "createdAt": "2026-12-18T10:00:00.000Z",
  "endedAt": null,
  "hostGiftCoins": 320,
  "seats": [
    {
      "index": 0,
      "user": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "muted": false,
      "mutedByHost": false,
      "locked": false,
      "giftCoins": 30
    }
  ],
  "seatRequests": [
    {
      "user": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "seat": 3,
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ],
  "myRequest": {
    "seat": 3,
    "createdAt": "2026-12-11T06:30:00.000Z"
  },
  "topGifters": [
    {
      "user": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "coins": 150
    }
  ],
  "listeners": [
    {
      "id": "usr_5",
      "displayName": "Maya",
      "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
      "isVip": false,
      "level": 3,
      "frame": null
    }
  ]
}
```

**Errors:** `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404)

### PATCH /v1/rooms/{id} — Change the notice (room host)

Only this room's host. null or "" clears it. Blocked words show as ***; a phone number or link gives MESSAGE_BLOCKED. Everyone in the room gets `room.updated` with the notice.

**Auth:** Bearer token, active account.

**Rate limit:** 30 per minute.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Room id; e.g. `room_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `notice` | string \| null | yes | 0-200 characters; e.g. `Be kind, no spam` |

```json
{
  "notice": "Be kind, no spam"
}
```

**Response 200** — [RoomDetail](#roomdetail)

```json
{
  "id": "room_3",
  "name": "Night talk",
  "status": "live",
  "isPaid": false,
  "entryFee": 0,
  "listenerCount": 4,
  "listenerLimit": null,
  "vipSeats": 0,
  "notice": "Be kind, no spam",
  "seatCount": 15,
  "host": {
    "id": "usr_5",
    "displayName": "Maya",
    "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
    "isVip": false,
    "level": 3,
    "frame": null
  },
  "createdAt": "2026-12-18T10:00:00.000Z",
  "endedAt": null,
  "hostGiftCoins": 320,
  "seats": [
    {
      "index": 0,
      "user": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "muted": false,
      "mutedByHost": false,
      "locked": false,
      "giftCoins": 30
    }
  ],
  "seatRequests": [
    {
      "user": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "seat": 3,
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ],
  "myRequest": {
    "seat": 3,
    "createdAt": "2026-12-11T06:30:00.000Z"
  },
  "topGifters": [
    {
      "user": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "coins": 150
    }
  ],
  "listeners": [
    {
      "id": "usr_5",
      "displayName": "Maya",
      "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
      "isVip": false,
      "level": 3,
      "frame": null
    }
  ]
}
```

**Errors:** `VALIDATION` (400), `MESSAGE_BLOCKED` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `ROOM_ENDED` (409), `TOO_MANY_REQUESTS` (429)

### POST /v1/rooms/{id}/join — Join as listener

Paid rooms charge entryFee on every join, after the seat is saved; if the charge fails you are not in the room. No refund when you leave or the room ends. Leave and join again = charged again. Joining again while inside charges nothing (coinsCharged 0). A listener is in one room at a time: joining leaves the other room. Your sockets join the room channel by themselves. Someone removed by the host cannot rejoin (FORBIDDEN), and the host cannot join their own room (FORBIDDEN). With a listener limit: ROOM_FULL when every seat is taken (VIP would not help); VIP_SEATS_ONLY when only the vipSeats kept for VIP members are free and you are not VIP (show a "Become VIP" button, GET /vip). VIP members can take those seats (VIP priority access). USER_BLOCKED when the host and you blocked each other.

**Auth:** Bearer token, active account.

**Rate limit:** 30 per minute (with create).

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Room id; e.g. `room_1` |

**Response 200** — [RoomJoined](#roomjoined)

```json
{
  "id": "room_3",
  "name": "Night talk",
  "status": "live",
  "isPaid": false,
  "entryFee": 0,
  "listenerCount": 4,
  "listenerLimit": null,
  "vipSeats": 0,
  "notice": "Be kind, no spam",
  "seatCount": 15,
  "host": {
    "id": "usr_5",
    "displayName": "Maya",
    "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
    "isVip": false,
    "level": 3,
    "frame": null
  },
  "createdAt": "2026-12-18T10:00:00.000Z",
  "endedAt": null,
  "hostGiftCoins": 320,
  "seats": [
    {
      "index": 0,
      "user": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "muted": false,
      "mutedByHost": false,
      "locked": false,
      "giftCoins": 30
    }
  ],
  "seatRequests": [
    {
      "user": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "seat": 3,
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ],
  "myRequest": {
    "seat": 3,
    "createdAt": "2026-12-11T06:30:00.000Z"
  },
  "topGifters": [
    {
      "user": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "coins": 150
    }
  ],
  "listeners": [
    {
      "id": "usr_5",
      "displayName": "Maya",
      "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
      "isVip": false,
      "level": 3,
      "frame": null
    }
  ],
  "coinsCharged": 20,
  "coinBalance": 180
}
```

**Errors:** `UNAUTHORIZED` (401), `INSUFFICIENT_COINS` (402), `FORBIDDEN` (403), `USER_BLOCKED` (403), `AGE_NOT_CONFIRMED` (403), `PROFILE_INCOMPLETE` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `ROOM_ENDED` (409), `ROOM_FULL` (409), `VIP_SEATS_ONLY` (409), `TOO_MANY_REQUESTS` (429)

### POST /v1/rooms/{id}/leave — Leave the room

**Auth:** Bearer token, active account.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Room id; e.g. `room_1` |

**Response 200** — [Ok](#ok)

```json
{
  "ok": true
}
```

**Errors:** `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404)

### POST /v1/rooms/{id}/rtc — Room audio connection details

Agora details for this room (see RoomRtc). The host gets role "host", someone on a stage seat "speaker" (both broadcast), other listeners "audience" (subscribe only). Ask again after room.seats moves you on or off a seat, and to renew the token before it expires.

**Auth:** Bearer token, active account.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Room id; e.g. `room_1` |

**Response 200** — [RoomRtc](#roomrtc)

```json
{
  "provider": "agora",
  "appId": "0123456789abcdef0123456789abcdef",
  "channel": "room_3",
  "token": "007eJxTYJgVsS...",
  "uid": "usr_12",
  "account": "usr_12",
  "role": "audience",
  "seat": null,
  "expiresAt": "2026-12-11T07:30:00.000Z"
}
```

**Errors:** `UNAUTHORIZED` (401), `FORBIDDEN` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `ROOM_ENDED` (409)

### POST /v1/rooms/{id}/gifts — Send a gift

Listeners inside the room and the room host can send. The recipient is the room host (default) or an approved host on a stage seat; nobody else (and not yourself) can receive (VALIDATION). price x count coins are charged and the recipient earns the host share, in one step. VALIDATION when the gift is unknown or hidden. Everyone in the room gets `room.gift` (with topGifters and seats), and the gift shows in the room chat.

**Auth:** Bearer token, active account.

**Rate limit:** 60 per minute.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Room id; e.g. `room_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `giftId` | string | yes | e.g. `gft_1` |
| `recipientId` | string \| null | no | The room host (default) or an approved host on a seat; e.g. `usr_5` |
| `count` | integer | no | How many; default 1; 1 to 99; e.g. `1` |

```json
{
  "giftId": "gft_1",
  "recipientId": "usr_5",
  "count": 1
}
```

**Response 200** — [GiftSent](#giftsent)

```json
{
  "gift": {
    "id": "gft_1",
    "name": "Rose",
    "icon": "🌹",
    "animationUrl": null,
    "priceCoins": 10,
    "fullScreen": false,
    "isActive": true
  },
  "count": 1,
  "coinsCharged": 10,
  "coinBalance": 170,
  "hostEarningsCredited": 4
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `INSUFFICIENT_COINS` (402), `FORBIDDEN` (403), `AGE_NOT_CONFIRMED` (403), `PROFILE_INCOMPLETE` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `ROOM_ENDED` (409), `TOO_MANY_REQUESTS` (429)

### POST /v1/rooms/{id}/seats/request — Ask for a stage seat (listener)

A listener inside the room asks for a seat (any, or a free unlocked one). Asking again replaces the earlier request. The host gets `room.seat_request`.

**Auth:** Bearer token, active account.

**Rate limit:** 60 per minute (all seat routes).

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Room id; e.g. `room_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `seat` | integer \| null | no | A seat number; leave out or null for any; 0 to ∞ |

```json
{
  "seat": null
}
```

**Response 200** — [SeatsResult](#seatsresult)

```json
{
  "seats": [
    {
      "index": 0,
      "user": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "muted": false,
      "mutedByHost": false,
      "locked": false,
      "giftCoins": 30
    }
  ],
  "myRequest": {
    "seat": null,
    "createdAt": "2026-12-11T06:30:00.000Z"
  },
  "seatRequests": [
    {
      "user": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "seat": 3,
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ]
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `ROOM_ENDED` (409), `INVALID_STATE` (409), `TOO_MANY_REQUESTS` (429)

### POST /v1/rooms/{id}/seats/request/cancel — Cancel my seat request

Fine when there is none. The host gets `room.seat_request_cancelled`.

**Auth:** Bearer token, active account.

**Rate limit:** 60 per minute (all seat routes).

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Room id; e.g. `room_1` |

**Response 200** — [SeatsResult](#seatsresult)

```json
{
  "seats": [
    {
      "index": 0,
      "user": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "muted": false,
      "mutedByHost": false,
      "locked": false,
      "giftCoins": 30
    }
  ],
  "myRequest": {
    "seat": null,
    "createdAt": "2026-12-11T06:30:00.000Z"
  },
  "seatRequests": [
    {
      "user": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "seat": 3,
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ]
}
```

**Errors:** `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `TOO_MANY_REQUESTS` (429)

### POST /v1/rooms/{id}/seats/approve — Put a listener on a seat (room host)

Approves a request, or invites a listener straight onto a seat. Seat: the one given (must be free and unlocked), else the one requested if still free, else the first free one. Everyone gets `room.seats`; the speaker's app then asks POST /rooms/{id}/rtc again for a publisher token.

**Auth:** Bearer token, active account.

**Rate limit:** 60 per minute (all seat routes).

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Room id; e.g. `room_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `userId` | string | yes | e.g. `usr_12` |
| `seat` | integer \| null | no | 0 to ∞ |

```json
{
  "userId": "usr_12",
  "seat": null
}
```

**Response 200** — [SeatsResult](#seatsresult)

```json
{
  "seats": [
    {
      "index": 0,
      "user": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "muted": false,
      "mutedByHost": false,
      "locked": false,
      "giftCoins": 30
    }
  ],
  "myRequest": {
    "seat": null,
    "createdAt": "2026-12-11T06:30:00.000Z"
  },
  "seatRequests": [
    {
      "user": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "seat": 3,
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ]
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `ROOM_ENDED` (409), `INVALID_STATE` (409), `TOO_MANY_REQUESTS` (429)

### POST /v1/rooms/{id}/seats/leave — Leave my seat (keep listening)

Also drops a waiting request. Leaving the room, being removed, or the room ending frees the seat too.

**Auth:** Bearer token, active account.

**Rate limit:** 60 per minute (all seat routes).

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Room id; e.g. `room_1` |

**Response 200** — [SeatsResult](#seatsresult)

```json
{
  "seats": [
    {
      "index": 0,
      "user": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "muted": false,
      "mutedByHost": false,
      "locked": false,
      "giftCoins": 30
    }
  ],
  "myRequest": {
    "seat": null,
    "createdAt": "2026-12-11T06:30:00.000Z"
  },
  "seatRequests": [
    {
      "user": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "seat": 3,
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ]
}
```

**Errors:** `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `TOO_MANY_REQUESTS` (429)

### POST /v1/rooms/{id}/seats/{seat}/mute — Mute or unmute a seat

The host mutes or unmutes any speaker (then mutedByHost); a speaker mutes or unmutes themselves, but cannot unmute after the host muted them (FORBIDDEN). The app turns the mic off for a muted seat.

**Auth:** Bearer token, active account.

**Rate limit:** 60 per minute (all seat routes).

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Room id; e.g. `room_1` |
| `seat` | integer | yes | Seat number; 0 to ∞; e.g. `0` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `muted` | boolean | yes | e.g. `true` |

```json
{
  "muted": true
}
```

**Response 200** — [SeatsResult](#seatsresult)

```json
{
  "seats": [
    {
      "index": 0,
      "user": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "muted": false,
      "mutedByHost": false,
      "locked": false,
      "giftCoins": 30
    }
  ],
  "myRequest": {
    "seat": null,
    "createdAt": "2026-12-11T06:30:00.000Z"
  },
  "seatRequests": [
    {
      "user": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "seat": 3,
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ]
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `ROOM_ENDED` (409), `INVALID_STATE` (409), `TOO_MANY_REQUESTS` (429)

### POST /v1/rooms/{id}/seats/{seat}/remove — Take a speaker off a seat (room host)

They keep listening.

**Auth:** Bearer token, active account.

**Rate limit:** 60 per minute (all seat routes).

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Room id; e.g. `room_1` |
| `seat` | integer | yes | Seat number; 0 to ∞; e.g. `0` |

**Response 200** — [SeatsResult](#seatsresult)

```json
{
  "seats": [
    {
      "index": 0,
      "user": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "muted": false,
      "mutedByHost": false,
      "locked": false,
      "giftCoins": 30
    }
  ],
  "myRequest": {
    "seat": null,
    "createdAt": "2026-12-11T06:30:00.000Z"
  },
  "seatRequests": [
    {
      "user": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "seat": 3,
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ]
}
```

**Errors:** `UNAUTHORIZED` (401), `FORBIDDEN` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `ROOM_ENDED` (409), `INVALID_STATE` (409), `TOO_MANY_REQUESTS` (429)

### POST /v1/rooms/{id}/seats/{seat}/lock — Lock or unlock a seat (room host)

Only an empty seat can be locked (INVALID_STATE otherwise). Nobody can take a locked seat.

**Auth:** Bearer token, active account.

**Rate limit:** 60 per minute (all seat routes).

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Room id; e.g. `room_1` |
| `seat` | integer | yes | Seat number; 0 to ∞; e.g. `0` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `locked` | boolean | yes | e.g. `true` |

```json
{
  "locked": true
}
```

**Response 200** — [SeatsResult](#seatsresult)

```json
{
  "seats": [
    {
      "index": 0,
      "user": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "muted": false,
      "mutedByHost": false,
      "locked": false,
      "giftCoins": 30
    }
  ],
  "myRequest": {
    "seat": null,
    "createdAt": "2026-12-11T06:30:00.000Z"
  },
  "seatRequests": [
    {
      "user": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "seat": 3,
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ]
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `ROOM_ENDED` (409), `INVALID_STATE` (409), `TOO_MANY_REQUESTS` (429)

### GET /v1/rooms/{id}/messages — Room chat history

For the host and listeners inside (FORBIDDEN otherwise). Newest first, 50 a page; text, gift, join and system entries. Messages SJoy deleted are left out.

**Auth:** Bearer token, active account.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Room id; e.g. `room_1` |

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `cursor` | string | no | nextCursor from the previous page. Leave out for the first page. |
| `limit` | integer | no | Page size, 1-50; 1 to 50; default 50 |

**Response 200**

```json
{
  "items": [
    {
      "id": "rmsg_51",
      "roomId": "room_3",
      "type": "text",
      "sender": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "text": "Hello everyone",
      "gift": {
        "id": "gft_1",
        "name": "Rose",
        "icon": "🌹",
        "animationUrl": null,
        "priceCoins": 10,
        "fullScreen": false,
        "isActive": true
      },
      "count": 1,
      "recipient": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
        "isVip": false,
        "level": 3,
        "frame": null
      },
      "createdAt": "2026-12-21T10:00:00.000Z"
    }
  ],
  "nextCursor": null
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `ROOM_ENDED` (409)

### POST /v1/rooms/{id}/messages — Send a chat message

The host and listeners inside. At most 300 characters and one message a second (TOO_MANY_REQUESTS). Blocked words show as ***. Phone numbers and links are refused (MESSAGE_BLOCKED). CHAT_MUTED when SJoy muted you in this room. Everyone in the room gets `room.message`.

**Auth:** Bearer token, active account.

**Rate limit:** 40 per minute, and one a second.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Room id; e.g. `room_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `text` | string | yes | 1-300 characters; e.g. `Hello everyone` |

```json
{
  "text": "Hello everyone"
}
```

**Response 200**

```json
{
  "message": {
    "id": "rmsg_51",
    "roomId": "room_3",
    "type": "text",
    "sender": {
      "id": "usr_5",
      "displayName": "Maya",
      "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
      "isVip": false,
      "level": 3,
      "frame": null
    },
    "text": "Hello everyone",
    "gift": {
      "id": "gft_1",
      "name": "Rose",
      "icon": "🌹",
      "animationUrl": null,
      "priceCoins": 10,
      "fullScreen": false,
      "isActive": true
    },
    "count": 1,
    "recipient": {
      "id": "usr_5",
      "displayName": "Maya",
      "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
      "isVip": false,
      "level": 3,
      "frame": null
    },
    "createdAt": "2026-12-21T10:00:00.000Z"
  }
}
```

**Errors:** `VALIDATION` (400), `MESSAGE_BLOCKED` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `CHAT_MUTED` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `ROOM_ENDED` (409), `TOO_MANY_REQUESTS` (429)

### POST /v1/rooms/{id}/listeners/{userId}/remove — Remove a listener (room host)

Only this room's host (FORBIDDEN for anyone else). The removed listener cannot join this room again. Everyone in the room gets `room.listener_left` with removed true.

**Auth:** Bearer token, active account.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Room id; e.g. `room_1` |
| `userId` | string | yes | Listener user id; e.g. `usr_1` |

**Response 200**

```json
{
  "ok": true,
  "listenerCount": 3
}
```

**Errors:** `UNAUTHORIZED` (401), `FORBIDDEN` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `ROOM_ENDED` (409)

### POST /v1/rooms/{id}/end — End the room (room host)

Only this room's host (FORBIDDEN for anyone else). Everyone gets `room.ended` with reason "host_ended" and is taken out. Entry fees are not refunded. Ending an ended room just returns it.

**Auth:** Bearer token, active account.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Room id; e.g. `room_1` |

**Response 200** — [Room](#room)

```json
{
  "id": "room_3",
  "name": "Night talk",
  "status": "live",
  "isPaid": false,
  "entryFee": 0,
  "listenerCount": 4,
  "listenerLimit": null,
  "vipSeats": 0,
  "notice": "Be kind, no spam",
  "seatCount": 15,
  "host": {
    "id": "usr_5",
    "displayName": "Maya",
    "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
    "isVip": false,
    "level": 3,
    "frame": null
  },
  "createdAt": "2026-12-18T10:00:00.000Z",
  "endedAt": null
}
```

**Errors:** `UNAUTHORIZED` (401), `FORBIDDEN` (403), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404)

### GET /v1/gifts — Gift catalogue

**Auth:** Bearer token, active account.

**Response 200**

```json
{
  "items": [
    {
      "id": "gft_1",
      "name": "Rose",
      "icon": "🌹",
      "animationUrl": null,
      "priceCoins": 10,
      "fullScreen": false,
      "isActive": true
    }
  ]
}
```

**Errors:** `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403)

## Coins, wallet and VIP

### GET /v1/coin-packages — Coin packages

**Auth:** Bearer token, active account.

**Response 200**

```json
{
  "items": [
    {
      "id": "pkg_2",
      "coins": 250,
      "priceInr": 99,
      "isPopular": true
    }
  ]
}
```

**Errors:** `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403)

### POST /v1/payments/orders — Create a payment order

Creates a pending order (it also shows as a pending wallet row) and its Razorpay order. The price always comes from the server. Open Razorpay Checkout with `providerPayload`. On Checkout success send its result to `POST /payments/orders/{id}/confirm`, then poll `GET /payments/orders/{id}` until paid. Coins or VIP days are added only when Razorpay confirms the payment (webhook, confirm or the server's own check every 5 minutes), never because the app says so; then the user also gets a push (type wallet.credit or vip). Without Razorpay keys (dev) provider is pending: use POST /dev/payments/orders/{id}/mark-paid. An order nobody pays for fails after 24 hours. purpose vip works like POST /vip/orders.

**Auth:** Bearer token, active account.

**Rate limit:** 20 per hour (with VIP orders).

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `purpose` | "coins" \| "vip" | yes |  |
| `packageId` | string | no | Required when purpose is coins; e.g. `pkg_2` |

```json
{
  "purpose": "coins",
  "packageId": "pkg_2"
}
```

**Response 200** — [Order](#order)

```json
{
  "id": "ord_15",
  "purpose": "coins",
  "packageId": "pkg_2",
  "amountInr": 99,
  "coins": 250,
  "vipDays": null,
  "status": "pending",
  "provider": "razorpay",
  "providerPayload": {
    "razorpayKeyId": "rzp_test_AbCdEf123456",
    "razorpayOrderId": "order_NRx1y2z3",
    "amountPaise": 9900,
    "currency": "INR",
    "name": "SJoy",
    "description": "250 coins",
    "prefill": {
      "contact": "+919876543210",
      "email": ""
    },
    "notes": {
      "sjoyOrderId": "ord_42",
      "purpose": "coins",
      "userId": "usr_12"
    }
  },
  "createdAt": "2026-12-11T06:30:00.000Z",
  "paidAt": null
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `TOO_MANY_REQUESTS` (429), `PAYMENT_PROVIDER_ERROR` (502)

### GET /v1/payments/orders/{id} — Order status

Poll after payment (every 2-3 s, up to about a minute) until status is paid. While pending, providerPayload can reopen Checkout.

**Auth:** Bearer token, active account.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Order id; e.g. `ord_1` |

**Response 200** — [Order](#order)

```json
{
  "id": "ord_15",
  "purpose": "coins",
  "packageId": "pkg_2",
  "amountInr": 99,
  "coins": 250,
  "vipDays": null,
  "status": "pending",
  "provider": "razorpay",
  "providerPayload": {
    "razorpayKeyId": "rzp_test_AbCdEf123456",
    "razorpayOrderId": "order_NRx1y2z3",
    "amountPaise": 9900,
    "currency": "INR",
    "name": "SJoy",
    "description": "250 coins",
    "prefill": {
      "contact": "+919876543210",
      "email": ""
    },
    "notes": {
      "sjoyOrderId": "ord_42",
      "purpose": "coins",
      "userId": "usr_12"
    }
  },
  "createdAt": "2026-12-11T06:30:00.000Z",
  "paidAt": null
}
```

**Errors:** `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404)

### POST /v1/payments/orders/{id}/confirm — Send the Razorpay Checkout result

Call it from the Checkout success callback with the three values Razorpay returned. The server checks the signature and asks Razorpay whether the payment was captured; if so the order is paid in this response. If not yet (rare), it stays pending and the webhook finishes it: keep polling. Already paid: returns the order, so repeating it is safe.

**Auth:** Bearer token, active account.

**Rate limit:** 60 per hour.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Order id; e.g. `ord_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `razorpay_order_id` | string | yes | PaymentSuccessResponse.orderId; e.g. `order_NRx1y2z3` |
| `razorpay_payment_id` | string | yes | PaymentSuccessResponse.paymentId; e.g. `pay_NRa1b2c3` |
| `razorpay_signature` | string | yes | PaymentSuccessResponse.signature; e.g. `9f8e7d...` |

```json
{
  "razorpay_order_id": "order_NRx1y2z3",
  "razorpay_payment_id": "pay_NRa1b2c3",
  "razorpay_signature": "9f8e7d..."
}
```

**Response 200** — [Order](#order)

```json
{
  "id": "ord_15",
  "purpose": "coins",
  "packageId": "pkg_2",
  "amountInr": 99,
  "coins": 250,
  "vipDays": null,
  "status": "pending",
  "provider": "razorpay",
  "providerPayload": {
    "razorpayKeyId": "rzp_test_AbCdEf123456",
    "razorpayOrderId": "order_NRx1y2z3",
    "amountPaise": 9900,
    "currency": "INR",
    "name": "SJoy",
    "description": "250 coins",
    "prefill": {
      "contact": "+919876543210",
      "email": ""
    },
    "notes": {
      "sjoyOrderId": "ord_42",
      "purpose": "coins",
      "userId": "usr_12"
    }
  },
  "createdAt": "2026-12-11T06:30:00.000Z",
  "paidAt": null
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `INVALID_STATE` (409), `TOO_MANY_REQUESTS` (429)

### POST /v1/payments/orders/{id}/cancel — Cancel an unpaid order

Call it when the user closes Razorpay Checkout without paying (onError / dismissed): the order and its wallet row turn failed. Cancelling a failed order again is fine. If the payment still goes through, the coins are added anyway.

**Auth:** Bearer token, active account.

**Rate limit:** 60 per hour.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Order id; e.g. `ord_1` |

**Response 200** — [Order](#order)

```json
{
  "id": "ord_15",
  "purpose": "coins",
  "packageId": "pkg_2",
  "amountInr": 99,
  "coins": 250,
  "vipDays": null,
  "status": "pending",
  "provider": "razorpay",
  "providerPayload": {
    "razorpayKeyId": "rzp_test_AbCdEf123456",
    "razorpayOrderId": "order_NRx1y2z3",
    "amountPaise": 9900,
    "currency": "INR",
    "name": "SJoy",
    "description": "250 coins",
    "prefill": {
      "contact": "+919876543210",
      "email": ""
    },
    "notes": {
      "sjoyOrderId": "ord_42",
      "purpose": "coins",
      "userId": "usr_12"
    }
  },
  "createdAt": "2026-12-11T06:30:00.000Z",
  "paidAt": null
}
```

**Errors:** `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `INVALID_STATE` (409), `TOO_MANY_REQUESTS` (429)

### GET /v1/wallet — Coin balance and first ledger page

**Auth:** Bearer token, active account.

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `cursor` | string | no | nextCursor from the previous page. Leave out for the first page. |
| `limit` | integer | no | Page size, 1-50; 1 to 50; default 20 |

**Response 200**

```json
{
  "coinBalance": 250,
  "items": [
    {
      "id": "led_30",
      "type": "call_charge",
      "direction": "debit",
      "coins": 8,
      "title": "Voice call",
      "status": "success",
      "orderId": "ord_15",
      "amountInr": null,
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ],
  "nextCursor": null
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403)

### GET /v1/wallet/ledger — Wallet history (more pages)

Newest first.

**Auth:** Bearer token, active account.

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `cursor` | string | no | nextCursor from the previous page. Leave out for the first page. |
| `limit` | integer | no | Page size, 1-50; 1 to 50; default 20 |

**Response 200**

```json
{
  "items": [
    {
      "id": "led_30",
      "type": "call_charge",
      "direction": "debit",
      "coins": 8,
      "title": "Voice call",
      "status": "success",
      "orderId": "ord_15",
      "amountInr": null,
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ],
  "nextCursor": null
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403)

### GET /v1/vip — VIP plan and my VIP status

**Auth:** Bearer token, active account.

**Response 200** — [VipStatus](#vipstatus)

```json
{
  "name": "VIP",
  "priceInr": 299,
  "validityDays": 30,
  "benefits": [
    "VIP badge on your profile, in chat, and in voice rooms"
  ],
  "active": false,
  "expiresAt": null
}
```

**Errors:** `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403)

### POST /v1/vip/orders — Buy / renew VIP

Same as POST /payments/orders with purpose vip: same Order and Razorpay payload. Renewing adds days on top of the current expiry.

**Auth:** Bearer token, active account.

**Rate limit:** 20 per hour (with coin orders).

**Response 200** — [Order](#order)

```json
{
  "id": "ord_15",
  "purpose": "coins",
  "packageId": "pkg_2",
  "amountInr": 99,
  "coins": 250,
  "vipDays": null,
  "status": "pending",
  "provider": "razorpay",
  "providerPayload": {
    "razorpayKeyId": "rzp_test_AbCdEf123456",
    "razorpayOrderId": "order_NRx1y2z3",
    "amountPaise": 9900,
    "currency": "INR",
    "name": "SJoy",
    "description": "250 coins",
    "prefill": {
      "contact": "+919876543210",
      "email": ""
    },
    "notes": {
      "sjoyOrderId": "ord_42",
      "purpose": "coins",
      "userId": "usr_12"
    }
  },
  "createdAt": "2026-12-11T06:30:00.000Z",
  "paidAt": null
}
```

**Errors:** `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `TOO_MANY_REQUESTS` (429), `PAYMENT_PROVIDER_ERROR` (502)

## Webhooks (server to server)

### POST /v1/webhooks/razorpay — Razorpay webhook

For Razorpay only, not the apps. Add it in the Razorpay dashboard with the events payment.captured, payment.authorized and order.paid. Checked with the X-Razorpay-Signature header and RAZORPAY_WEBHOOK_SECRET. A captured payment of the right amount pays the order (an authorized one is captured first). Repeats are safe. Other events are ignored. 503 when the server has no webhook secret.

**Auth:** Public.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `event` | string | yes | e.g. `payment.captured` |
| `payload` | object | yes | Razorpay event payload |

```json
{
  "event": "payment.captured",
  "payload": {}
}
```

**Response 200** — [Ok](#ok)

```json
{
  "ok": true
}
```

**Errors:** `VALIDATION` (400), `PAYMENT_PROVIDER_ERROR` (502)

## Reports

### POST /v1/reports — Report a user, call or room, or a problem with the app

Admin reviews reports later. A report does not block anyone or end a call.

**Report a problem (Settings):** `{ "targetType": "app", "targetId": "support", "contextType": "settings", "contextId": "support", "reason": "Other", "details": "..." }`. details is required there (at least 5 characters). `settings` goes only with `app`.

**Auth:** Bearer token, active account.

**Rate limit:** 20 per hour.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `targetType` | "user" \| "call" \| "room" \| "app" | yes |  |
| `targetId` | string | yes | Id of the reported user / call / room; "support" for app; e.g. `usr_5` |
| `contextType` | "chat" \| "call" \| "room" \| "settings" | yes |  |
| `contextId` | string | yes | Where it happened: conversation / call / room id; "support" for settings; e.g. `cnv_3` |
| `reason` | "Harassment or bullying" \| "Spam or scam" \| "Inappropriate content" \| "Impersonation" \| "Underage user concern" \| "Other" | yes |  |
| `details` | string | no | 0-1000 characters; e.g. `Kept asking for money` |

```json
{
  "targetType": "user",
  "targetId": "usr_5",
  "contextType": "chat",
  "contextId": "cnv_3",
  "reason": "Spam or scam",
  "details": "Kept asking for money"
}
```

**Response 200**

```json
{
  "id": "rpt_4",
  "status": "open"
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404), `TOO_MANY_REQUESTS` (429)

## Notifications

### GET /v1/notifications — Notification list

Newest first, kept 90 days. unreadCount is for the badge (`?limit=1` is enough to read it). Tap: route by type and data, as for a push. Chat messages and ringing calls are not in this list (the chat list and call history show them). While the app is open, `notification.new` brings new rows.

**Auth:** Bearer token, active account.

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `cursor` | string | no | nextCursor from the previous page. Leave out for the first page. |
| `limit` | integer | no | Page size, 1-50; 1 to 50; default 30 |

**Response 200**

```json
{
  "items": [
    {
      "id": "ntf_41",
      "type": "call.missed",
      "title": "Missed voice call",
      "body": "Asha tried to call you",
      "createdAt": "2026-12-18T10:05:00.000Z",
      "readAt": null,
      "data": {
        "callId": "call_7",
        "callType": "voice",
        "userId": "usr_12"
      }
    },
    {
      "id": "ntf_40",
      "type": "wallet.credit",
      "title": "Coins added",
      "body": "50 coins were added to your wallet.",
      "createdAt": "2026-12-18T09:00:00.000Z",
      "readAt": "2026-12-18T09:10:00.000Z",
      "data": {
        "coins": "50",
        "orderId": "ord_15"
      }
    }
  ],
  "nextCursor": null,
  "unreadCount": 1
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403)

### POST /v1/notifications/{id}/read — Mark one read

Already read: nothing changes. NOT_FOUND for an unknown id or someone else's.

**Auth:** Bearer token, active account.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Notification id; e.g. `ntf_1` |

**Response 200**

```json
{
  "ok": true,
  "unreadCount": 2
}
```

**Errors:** `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403), `NOT_FOUND` (404)

### POST /v1/notifications/read-all — Mark all read

**Auth:** Bearer token, active account.

**Response 200**

```json
{
  "ok": true,
  "unreadCount": 0
}
```

**Errors:** `UNAUTHORIZED` (401), `ACCOUNT_SUSPENDED` (403), `ACCOUNT_BLOCKED` (403)

## Legal pages (Terms, Privacy, Guidelines, Host Agreement, Delete account)

### GET /v1/pages — Legal pages

The pages SJoy writes in the admin panel. Open `url` in a WebView (no login needed); the same links are in GET /config.

**Auth:** Public.

**Response 200**

```json
{
  "items": [
    {
      "slug": "terms",
      "title": "Terms & Conditions",
      "url": "https://sjoybackend.cyberimpulses.com/pages/terms",
      "version": 1,
      "updatedAt": "2026-12-18T10:00:00.000Z"
    }
  ]
}
```

### GET /v1/pages/{slug} — One legal page as HTML

For an app that shows the page natively instead of in a WebView: `html` is the page body (headings, paragraphs, lists, links), no <html> wrapper and no scripts. The whole styled page (light and dark mode) is at `url` (`/pages/{slug}` on the same host, outside /v1).

**Auth:** Public.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `slug` | "terms" \| "privacy" \| "guidelines" \| "host-agreement" \| "delete-account" | yes | terms, privacy, guidelines, host-agreement or delete-account |

**Response 200**

```json
{
  "slug": "terms",
  "title": "Terms & Conditions",
  "url": "https://sjoybackend.cyberimpulses.com/pages/terms",
  "version": 1,
  "updatedAt": "2026-12-18T10:00:00.000Z",
  "html": "<h2>1. Who can use SJoy</h2><p>You must be 18 or older.</p>"
}
```

**Errors:** `NOT_FOUND` (404)

## Help & Support

### GET /v1/support/tickets — My support tickets

Newest first. Badge: add up unreadCount. Works for suspended and blocked accounts (so they can ask why).

**Auth:** Bearer token. Works for suspended and blocked accounts too.

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `status` | "open" \| "closed" | no | Only open or only closed tickets |
| `cursor` | string | no | nextCursor from the previous page. Leave out for the first page. |
| `limit` | integer | no | Page size, 1-50; 1 to 50; default 20 |

**Response 200**

```json
{
  "items": [
    {
      "id": "tkt_8",
      "subject": "Coins not added",
      "category": "payment",
      "status": "open",
      "lastMessage": {
        "sender": "user",
        "text": "Sorry! We are checking your payment.",
        "createdAt": "2026-12-18T10:20:00.000Z"
      },
      "unreadCount": 1,
      "createdAt": "2026-12-18T10:00:00.000Z",
      "lastMessageAt": "2026-12-18T10:20:00.000Z",
      "closedAt": null,
      "closedBy": null
    }
  ],
  "nextCursor": null
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401)

### POST /v1/support/tickets — Open a ticket

Starts a conversation with the SJoy team, with the first message. At most 3 open tickets per account (INVALID_STATE): write in one of them or close one.

**Auth:** Bearer token. Works for suspended and blocked accounts too.

**Rate limit:** 10 per hour.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `subject` | string | yes | 3-120 characters; e.g. `Coins not added` |
| `category` | "account" \| "payment" \| "calls" \| "host" \| "safety" \| "other" | yes | account, payment, calls, host (host program and payouts), safety, other |
| `message` | string | yes | 5-2000 characters; e.g. `I paid 99 but got no coins. Order ord_15` |

```json
{
  "subject": "Coins not added",
  "category": "payment",
  "message": "I paid 99 but got no coins. Order ord_15"
}
```

**Response 200** — [SupportTicket](#supportticket)

```json
{
  "id": "tkt_8",
  "subject": "Coins not added",
  "category": "payment",
  "status": "open",
  "lastMessage": {
    "sender": "user",
    "text": "Sorry! We are checking your payment.",
    "createdAt": "2026-12-18T10:20:00.000Z"
  },
  "unreadCount": 1,
  "createdAt": "2026-12-18T10:00:00.000Z",
  "lastMessageAt": "2026-12-18T10:20:00.000Z",
  "closedAt": null,
  "closedBy": null
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `INVALID_STATE` (409), `TOO_MANY_REQUESTS` (429)

### GET /v1/support/tickets/{id} — One ticket

**Auth:** Bearer token. Works for suspended and blocked accounts too.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Ticket id; e.g. `tkt_1` |

**Response 200** — [SupportTicket](#supportticket)

```json
{
  "id": "tkt_8",
  "subject": "Coins not added",
  "category": "payment",
  "status": "open",
  "lastMessage": {
    "sender": "user",
    "text": "Sorry! We are checking your payment.",
    "createdAt": "2026-12-18T10:20:00.000Z"
  },
  "unreadCount": 1,
  "createdAt": "2026-12-18T10:00:00.000Z",
  "lastMessageAt": "2026-12-18T10:20:00.000Z",
  "closedAt": null,
  "closedBy": null
}
```

**Errors:** `UNAUTHORIZED` (401), `NOT_FOUND` (404)

### GET /v1/support/tickets/{id}/messages — Ticket messages

Newest first, like chat. While the screen is open, `support.message` brings new ones.

**Auth:** Bearer token. Works for suspended and blocked accounts too.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Ticket id; e.g. `tkt_1` |

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `cursor` | string | no | nextCursor from the previous page. Leave out for the first page. |
| `limit` | integer | no | Page size, 1-100; 1 to 100; default 30 |

**Response 200**

```json
{
  "items": [
    {
      "id": "tmsg_31",
      "sender": "admin",
      "senderName": "SJoy Support",
      "text": "Sorry! We are checking your payment.",
      "createdAt": "2026-12-18T10:20:00.000Z"
    }
  ],
  "nextCursor": null
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `NOT_FOUND` (404)

### POST /v1/support/tickets/{id}/messages — Write in a ticket

Writing in a closed ticket opens it again. Your other devices get it as `support.message`.

**Auth:** Bearer token. Works for suspended and blocked accounts too.

**Rate limit:** 30 per minute.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Ticket id; e.g. `tkt_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `text` | string | yes | 0-2000 characters; e.g. `Order ord_15` |

```json
{
  "text": "Order ord_15"
}
```

**Response 200** — [SupportMessage](#supportmessage)

```json
{
  "id": "tmsg_31",
  "sender": "admin",
  "senderName": "SJoy Support",
  "text": "Sorry! We are checking your payment.",
  "createdAt": "2026-12-18T10:20:00.000Z"
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `NOT_FOUND` (404), `TOO_MANY_REQUESTS` (429)

### POST /v1/support/tickets/{id}/read — Mark replies read

Call when the ticket screen shows the newest message. unreadCount turns 0.

**Auth:** Bearer token. Works for suspended and blocked accounts too.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Ticket id; e.g. `tkt_1` |

**Response 200** — [Ok](#ok)

```json
{
  "ok": true
}
```

**Errors:** `UNAUTHORIZED` (401), `NOT_FOUND` (404)

### POST /v1/support/tickets/{id}/close — Close my ticket

When the problem is solved. Writing in it later opens it again.

**Auth:** Bearer token. Works for suspended and blocked accounts too.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Ticket id; e.g. `tkt_1` |

**Response 200** — [SupportTicket](#supportticket)

```json
{
  "id": "tkt_8",
  "subject": "Coins not added",
  "category": "payment",
  "status": "open",
  "lastMessage": {
    "sender": "user",
    "text": "Sorry! We are checking your payment.",
    "createdAt": "2026-12-18T10:20:00.000Z"
  },
  "unreadCount": 1,
  "createdAt": "2026-12-18T10:00:00.000Z",
  "lastMessageAt": "2026-12-18T10:20:00.000Z",
  "closedAt": null,
  "closedBy": null
}
```

**Errors:** `UNAUTHORIZED` (401), `NOT_FOUND` (404), `INVALID_STATE` (409)

## Media

### GET /v1/media/voice/{name} — Voice note file (signed link)

Use the voiceUrl from a message as it is. Supports Range requests.

**Auth:** No token: the link signature is the permission.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `name` | string | yes | File name from voiceUrl; e.g. `4f1c2b9a8d7e6f5a4b3c2d1e0f9a8b7c.m4a` |

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `exp` | integer | yes | Expiry (unix seconds), from voiceUrl |
| `sig` | string | yes | Signature, from voiceUrl |

**Response 200:** Audio file (`audio/mp4`, `audio/aac`)

**Errors:** `LINK_EXPIRED` (403), `NOT_FOUND` (404)

## Admin: login

### POST /v1/admin/auth/login — Admin login

Email and password. A Super Admin adds admins in the panel; the first one is created on the server with `npm run admin -- create`. 5 wrong passwords in a row lock the account for 15 minutes.

**Auth:** Public.

**Rate limit:** 30 per 15 minutes per IP, plus the 5-try lock per account.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `email` | string | yes | e.g. `owner@example.com` |
| `password` | string | yes | e.g. `correct horse battery` |

```json
{
  "email": "owner@example.com",
  "password": "correct horse battery"
}
```

**Response 200** — [AdminLogin](#adminlogin)

```json
{
  "token": "sjadm_Qm9yZ2V0LW1lLW5vdC1hLXJlYWwtdG9rZW4",
  "expiresAt": "2026-12-11T18:30:00.000Z",
  "admin": {
    "id": "adm_1",
    "email": "owner@example.com",
    "name": "Riya",
    "role": "super_admin",
    "roleLabel": "Super Admin",
    "status": "active",
    "lastLoginAt": "2026-12-11T06:30:00.000Z",
    "createdAt": "2026-12-11T06:30:00.000Z"
  },
  "permissions": [
    "users.view"
  ]
}
```

**Errors:** `VALIDATION` (400), `INVALID_CREDENTIALS` (401), `FORBIDDEN` (403), `TOO_MANY_REQUESTS` (429)

### GET /v1/admin/auth/me — Who is logged in

Use permissions to show only what this role may do.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Response 200** — [AdminMe](#adminme)

```json
{
  "admin": {
    "id": "adm_1",
    "email": "owner@example.com",
    "name": "Riya",
    "role": "super_admin",
    "roleLabel": "Super Admin",
    "status": "active",
    "lastLoginAt": "2026-12-11T06:30:00.000Z",
    "createdAt": "2026-12-11T06:30:00.000Z"
  },
  "permissions": [
    "users.view"
  ],
  "session": {
    "expiresAt": "2026-12-11T18:30:00.000Z",
    "idleMinutes": 120
  }
}
```

**Errors:** `UNAUTHORIZED` (401)

### POST /v1/admin/auth/logout — Log out

Ends this session only.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Response 200** — [Ok](#ok)

```json
{
  "ok": true
}
```

**Errors:** `UNAUTHORIZED` (401)

### POST /v1/admin/auth/password — Change my password

Logs out your other sessions; this one stays logged in.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Rate limit:** 10 per 15 minutes per admin.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `currentPassword` | string | yes | e.g. `old password` |
| `newPassword` | string | yes | 10-128 characters; e.g. `a new long password` |

```json
{
  "currentPassword": "old password",
  "newPassword": "a new long password"
}
```

**Response 200** — [Ok](#ok)

```json
{
  "ok": true
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `TOO_MANY_REQUESTS` (429)

## Admin: dashboard

### GET /v1/admin/dashboard — Dashboard numbers

Totals, what is live now, pending work, and per-day figures for the last 7, 30 or 90 days.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** all admin roles.

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `days` | "7" \| "30" \| "90" | no | Period length; default 7 |

**Response 200** — [Dashboard](#dashboard)

```json
{
  "generatedAt": "2026-12-11T06:30:00.000Z",
  "days": 7,
  "utcOffsetMinutes": 330,
  "totals": {
    "users": 1204,
    "hosts": 45,
    "vipActive": 31,
    "suspended": 3,
    "blocked": 1
  },
  "live": {
    "hostsOnline": 12,
    "hostsBusy": 4,
    "activeCalls": 3,
    "ringingCalls": 1,
    "liveRooms": 2,
    "roomListeners": 25,
    "matchSearching": 2
  },
  "pending": {
    "kyc": 5,
    "payouts": 2,
    "payoutCoins": 900,
    "reports": 7
  },
  "today": {
    "date": "2026-12-11",
    "newUsers": 12,
    "revenueInr": 1490,
    "paidOrders": 9,
    "coinsPurchased": 2250,
    "coinsSpent": 1880,
    "hostEarnings": 752,
    "platformCoins": 1128,
    "calls": 40,
    "callsConnected": 26,
    "callMinutes": 118
  },
  "period": {
    "newUsers": 12,
    "revenueInr": 1490,
    "paidOrders": 9,
    "coinsPurchased": 2250,
    "coinsSpent": 1880,
    "hostEarnings": 752,
    "platformCoins": 1128,
    "calls": 40,
    "callsConnected": 26,
    "callMinutes": 118
  },
  "series": [
    {
      "date": "2026-12-11",
      "newUsers": 12,
      "revenueInr": 1490,
      "paidOrders": 9,
      "coinsPurchased": 2250,
      "coinsSpent": 1880,
      "hostEarnings": 752,
      "platformCoins": 1128,
      "calls": 40,
      "callsConnected": 26,
      "callMinutes": 118
    }
  ]
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401)

## Admin: users

### GET /v1/admin/users — Users list

Newest first. `q` finds a usr_ id, phone digits (with or without the country code) or part of the name.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** all admin roles.

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `q` | string | no | Search text; 0-80 characters; e.g. `98765` |
| `status` | "active" \| "suspended" \| "blocked" \| "deleted" | no |  |
| `type` | "user" \| "host" \| "applicant" | no | host = approved hosts, applicant = pending application, user = everyone else |
| `vip` | "true" \| "false" | no | true = VIP now |
| `page` | integer | no | Page number, from 1; 1 to ∞; default 1 |
| `limit` | integer | no | Rows per page, 1-100; 1 to 100; default 25 |

**Response 200**

```json
{
  "items": [
    {
      "id": "usr_12",
      "displayName": "Asha",
      "avatarUrl": "",
      "countryIso": "IN",
      "dialCode": "91",
      "phone": "9876543210",
      "status": "active",
      "deletedAt": null,
      "erasedAt": null,
      "isVip": false,
      "vipExpiresAt": null,
      "hostVerification": "none",
      "availability": "offline",
      "coinBalance": 250,
      "earningsBalance": 0,
      "level": 3,
      "frame": null,
      "rating": 4.6,
      "ratingCount": 28,
      "popularityScore": 63.4,
      "isBoosted": false,
      "boost": 0,
      "hostApprovedAt": null,
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ],
  "page": 1,
  "limit": 25,
  "total": 134,
  "pages": 6
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401)

### GET /v1/admin/users/{id} — User detail

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** all admin roles.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | User id; e.g. `usr_1` |

**Response 200** — [AdminUserView](#adminuserview)

```json
{
  "user": {
    "id": "usr_12",
    "displayName": "Asha",
    "avatarUrl": "",
    "countryIso": "IN",
    "dialCode": "91",
    "phone": "9876543210",
    "status": "active",
    "deletedAt": null,
    "erasedAt": null,
    "isVip": false,
    "vipExpiresAt": null,
    "hostVerification": "none",
    "availability": "offline",
    "coinBalance": 250,
    "earningsBalance": 0,
    "level": 3,
    "frame": null,
    "rating": 4.6,
    "ratingCount": 28,
    "popularityScore": 63.4,
    "isBoosted": false,
    "boost": 0,
    "hostApprovedAt": null,
    "createdAt": "2026-12-11T06:30:00.000Z",
    "bio": "Hello there",
    "gender": "female",
    "languages": [
      "Hindi"
    ],
    "ageConfirmed": true,
    "ageConfirmedAt": "2026-12-11T06:31:00.000Z",
    "termsVersion": 1,
    "termsAcceptedAt": "2026-12-11T06:30:00.000Z",
    "hostAgreementVersion": null,
    "hostAgreementAcceptedAt": null,
    "hostOnlinePref": false,
    "updatedAt": "2026-12-11T06:30:00.000Z"
  },
  "stats": {
    "coinsPurchased": 500,
    "coinsSpent": 320,
    "amountPaidInr": 198,
    "callsMade": 14,
    "callsReceived": 0,
    "reportsAgainst": 1,
    "reportsFiled": 0
  },
  "lastStatusChange": {
    "status": "suspended",
    "reason": "Abusive messages",
    "admin": {
      "id": "adm_1",
      "name": "Riya",
      "email": "owner@example.com"
    },
    "at": "2026-12-11T06:30:00.000Z"
  }
}
```

**Errors:** `UNAUTHORIZED` (401), `NOT_FOUND` (404)

### GET /v1/admin/users/{id}/wallet-ledger — User coin ledger

Every coin movement, newest first.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** all admin roles.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | User id; e.g. `usr_1` |

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `page` | integer | no | Page number, from 1; 1 to ∞; default 1 |
| `limit` | integer | no | Rows per page, 1-100; 1 to 100; default 20 |

**Response 200**

```json
{
  "items": [
    {
      "id": "led_30",
      "type": "purchase",
      "direction": "credit",
      "coins": 250,
      "title": "250 coins",
      "status": "success",
      "refType": "order",
      "refId": "ord_15",
      "adjustment": {
        "reason": "Call dropped after 10 seconds",
        "admin": {
          "id": "adm_1",
          "name": "Riya",
          "email": "owner@example.com"
        }
      },
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ],
  "page": 1,
  "limit": 25,
  "total": 134,
  "pages": 6
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `NOT_FOUND` (404)

### GET /v1/admin/users/{id}/earnings-ledger — Host earnings ledger

Earnings and payouts, newest first. Empty for non-hosts.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** all admin roles.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | User id; e.g. `usr_1` |

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `page` | integer | no | Page number, from 1; 1 to ∞; default 1 |
| `limit` | integer | no | Rows per page, 1-100; 1 to 100; default 20 |

**Response 200**

```json
{
  "items": [
    {
      "id": "led_30",
      "type": "purchase",
      "direction": "credit",
      "coins": 250,
      "title": "250 coins",
      "status": "success",
      "refType": "order",
      "refId": "ord_15",
      "adjustment": {
        "reason": "Call dropped after 10 seconds",
        "admin": {
          "id": "adm_1",
          "name": "Riya",
          "email": "owner@example.com"
        }
      },
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ],
  "page": 1,
  "limit": 25,
  "total": 134,
  "pages": 6
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `NOT_FOUND` (404)

### GET /v1/admin/users/{id}/calls — User calls

Calls made and received, newest first.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** all admin roles.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | User id; e.g. `usr_1` |

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `page` | integer | no | Page number, from 1; 1 to ∞; default 1 |
| `limit` | integer | no | Rows per page, 1-100; 1 to 100; default 20 |

**Response 200**

```json
{
  "items": [
    {
      "id": "call_7",
      "type": "voice",
      "source": "direct",
      "status": "ended",
      "endReason": "hangup",
      "role": "caller",
      "peer": {
        "id": "usr_12",
        "displayName": "Asha"
      },
      "ratePerMinute": 4,
      "hostSharePercent": 40,
      "minutesCharged": 2,
      "coinsCharged": 8,
      "hostEarned": 4,
      "platformEarned": 4,
      "durationSeconds": 75,
      "createdAt": "2026-12-11T06:30:00.000Z",
      "startedAt": "2026-12-11T06:30:00.000Z",
      "endedAt": "2026-12-11T06:31:15.000Z"
    }
  ],
  "page": 1,
  "limit": 25,
  "total": 134,
  "pages": 6
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `NOT_FOUND` (404)

### GET /v1/admin/users/{id}/payments — User payments

Coin and VIP orders, newest first.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** all admin roles.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | User id; e.g. `usr_1` |

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `page` | integer | no | Page number, from 1; 1 to ∞; default 1 |
| `limit` | integer | no | Rows per page, 1-100; 1 to 100; default 20 |

**Response 200**

```json
{
  "items": [
    {
      "id": "ord_15",
      "purpose": "coins",
      "packageId": "pkg_2",
      "amountInr": 99,
      "coins": 250,
      "vipDays": null,
      "status": "paid",
      "provider": "razorpay",
      "providerOrderId": "order_Nk2...",
      "providerPaymentId": "pay_Nk3...",
      "createdAt": "2026-12-11T06:30:00.000Z",
      "paidAt": "2026-12-11T06:31:00.000Z"
    }
  ],
  "page": 1,
  "limit": 25,
  "total": 134,
  "pages": 6
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `NOT_FOUND` (404)

### GET /v1/admin/users/{id}/reports — Reports about or by a user

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** all admin roles.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | User id; e.g. `usr_1` |

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `side` | "against" \| "filed" | no | against = reports about this user; filed = reports this user sent; default against |
| `page` | integer | no | Page number, from 1; 1 to ∞; default 1 |
| `limit` | integer | no | Rows per page, 1-100; 1 to 100; default 20 |

**Response 200**

```json
{
  "items": [
    {
      "id": "rpt_4",
      "reporter": {
        "id": "usr_12",
        "displayName": "Asha"
      },
      "targetType": "user",
      "targetId": "usr_5",
      "target": {
        "id": "usr_12",
        "displayName": "Asha"
      },
      "subject": {
        "id": "usr_12",
        "displayName": "Asha"
      },
      "contextType": "chat",
      "contextId": "cnv_3",
      "reason": "Spam or scam",
      "details": "",
      "status": "open",
      "outcome": null,
      "adminNote": null,
      "reviewedBy": {
        "id": "adm_1",
        "name": "Riya",
        "email": "owner@example.com"
      },
      "reviewedAt": null,
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ],
  "page": 1,
  "limit": 25,
  "total": 134,
  "pages": 6
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `NOT_FOUND` (404)

### POST /v1/admin/users/{id}/status — Suspend, block or reactivate

Suspend or block ends their calls (end reason "admin"), their room (room.ended reason "admin_closed") and match search, takes a host offline and drops their sockets. The app then gets ACCOUNT_SUSPENDED / ACCOUNT_BLOCKED. A reason (3+ characters) is required except for active. Sends a push. A deleted account cannot be changed (INVALID_STATE).

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Moderator.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | User id; e.g. `usr_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `status` | "active" \| "suspended" \| "blocked" | yes |  |
| `reason` | string | no | 0-500 characters; e.g. `Abusive messages` |

```json
{
  "status": "suspended",
  "reason": "Abusive messages"
}
```

**Response 200** — [AdminUserView](#adminuserview)

```json
{
  "user": {
    "id": "usr_12",
    "displayName": "Asha",
    "avatarUrl": "",
    "countryIso": "IN",
    "dialCode": "91",
    "phone": "9876543210",
    "status": "active",
    "deletedAt": null,
    "erasedAt": null,
    "isVip": false,
    "vipExpiresAt": null,
    "hostVerification": "none",
    "availability": "offline",
    "coinBalance": 250,
    "earningsBalance": 0,
    "level": 3,
    "frame": null,
    "rating": 4.6,
    "ratingCount": 28,
    "popularityScore": 63.4,
    "isBoosted": false,
    "boost": 0,
    "hostApprovedAt": null,
    "createdAt": "2026-12-11T06:30:00.000Z",
    "bio": "Hello there",
    "gender": "female",
    "languages": [
      "Hindi"
    ],
    "ageConfirmed": true,
    "ageConfirmedAt": "2026-12-11T06:31:00.000Z",
    "termsVersion": 1,
    "termsAcceptedAt": "2026-12-11T06:30:00.000Z",
    "hostAgreementVersion": null,
    "hostAgreementAcceptedAt": null,
    "hostOnlinePref": false,
    "updatedAt": "2026-12-11T06:30:00.000Z"
  },
  "stats": {
    "coinsPurchased": 500,
    "coinsSpent": 320,
    "amountPaidInr": 198,
    "callsMade": 14,
    "callsReceived": 0,
    "reportsAgainst": 1,
    "reportsFiled": 0
  },
  "lastStatusChange": {
    "status": "suspended",
    "reason": "Abusive messages",
    "admin": {
      "id": "adm_1",
      "name": "Riya",
      "email": "owner@example.com"
    },
    "at": "2026-12-11T06:30:00.000Z"
  }
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `INVALID_STATE` (409)

### POST /v1/admin/users/{id}/coins — Add or remove coins

For refunds and fixing mistakes. The user sees a wallet row ("Refund", "Coins added by support" or "Coins removed by support"), not the reason; the reason is in the audit log and in the admin wallet ledger. A refund only adds coins. Removing more coins than they have is refused. Adding sends a push.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Finance.

**Rate limit:** 60 per 15 minutes per admin.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | User id; e.g. `usr_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `direction` | "credit" \| "debit" | yes | credit adds, debit removes |
| `kind` | "refund" \| "correction" | no | Default correction |
| `coins` | integer | yes | 1 to 100000; e.g. `40` |
| `reason` | string | yes | 3-500 characters; e.g. `Call dropped after 10 seconds` |

```json
{
  "direction": "credit",
  "kind": "refund",
  "coins": 40,
  "reason": "Call dropped after 10 seconds"
}
```

**Response 200**

```json
{
  "user": {
    "id": "usr_12",
    "displayName": "Asha",
    "avatarUrl": "",
    "countryIso": "IN",
    "dialCode": "91",
    "phone": "9876543210",
    "status": "active",
    "deletedAt": null,
    "erasedAt": null,
    "isVip": false,
    "vipExpiresAt": null,
    "hostVerification": "none",
    "availability": "offline",
    "coinBalance": 250,
    "earningsBalance": 0,
    "level": 3,
    "frame": null,
    "rating": 4.6,
    "ratingCount": 28,
    "popularityScore": 63.4,
    "isBoosted": false,
    "boost": 0,
    "hostApprovedAt": null,
    "createdAt": "2026-12-11T06:30:00.000Z",
    "bio": "Hello there",
    "gender": "female",
    "languages": [
      "Hindi"
    ],
    "ageConfirmed": true,
    "ageConfirmedAt": "2026-12-11T06:31:00.000Z",
    "termsVersion": 1,
    "termsAcceptedAt": "2026-12-11T06:30:00.000Z",
    "hostAgreementVersion": null,
    "hostAgreementAcceptedAt": null,
    "hostOnlinePref": false,
    "updatedAt": "2026-12-11T06:30:00.000Z"
  },
  "adjustment": {
    "id": 3,
    "direction": "credit",
    "kind": "refund",
    "coins": 40,
    "balanceAfter": 140,
    "reason": "Call dropped after 10 seconds",
    "createdAt": "2026-12-11T06:30:00.000Z"
  }
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `INVALID_STATE` (409), `TOO_MANY_REQUESTS` (429)

### POST /v1/admin/users/{id}/vip — Activate or deactivate VIP

activate adds days to a running membership, or starts one now (default days: vipValidityDays from settings). deactivate ends it now; it then shows as expired. Not a payment: the reason and the dates before and after go to the audit log. Sends a push.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Finance.

**Rate limit:** 60 per 15 minutes per admin.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | User id; e.g. `usr_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `action` | "activate" \| "deactivate" | yes |  |
| `days` | integer | no | Only with activate; 1 to 3650; e.g. `30` |
| `reason` | string | yes | 3-500 characters; e.g. `Compensation for a failed payment` |

```json
{
  "action": "activate",
  "days": 30,
  "reason": "Compensation for a failed payment"
}
```

**Response 200** — [AdminUserView](#adminuserview)

```json
{
  "user": {
    "id": "usr_12",
    "displayName": "Asha",
    "avatarUrl": "",
    "countryIso": "IN",
    "dialCode": "91",
    "phone": "9876543210",
    "status": "active",
    "deletedAt": null,
    "erasedAt": null,
    "isVip": false,
    "vipExpiresAt": null,
    "hostVerification": "none",
    "availability": "offline",
    "coinBalance": 250,
    "earningsBalance": 0,
    "level": 3,
    "frame": null,
    "rating": 4.6,
    "ratingCount": 28,
    "popularityScore": 63.4,
    "isBoosted": false,
    "boost": 0,
    "hostApprovedAt": null,
    "createdAt": "2026-12-11T06:30:00.000Z",
    "bio": "Hello there",
    "gender": "female",
    "languages": [
      "Hindi"
    ],
    "ageConfirmed": true,
    "ageConfirmedAt": "2026-12-11T06:31:00.000Z",
    "termsVersion": 1,
    "termsAcceptedAt": "2026-12-11T06:30:00.000Z",
    "hostAgreementVersion": null,
    "hostAgreementAcceptedAt": null,
    "hostOnlinePref": false,
    "updatedAt": "2026-12-11T06:30:00.000Z"
  },
  "stats": {
    "coinsPurchased": 500,
    "coinsSpent": 320,
    "amountPaidInr": 198,
    "callsMade": 14,
    "callsReceived": 0,
    "reportsAgainst": 1,
    "reportsFiled": 0
  },
  "lastStatusChange": {
    "status": "suspended",
    "reason": "Abusive messages",
    "admin": {
      "id": "adm_1",
      "name": "Riya",
      "email": "owner@example.com"
    },
    "at": "2026-12-11T06:30:00.000Z"
  }
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `INVALID_STATE` (409), `TOO_MANY_REQUESTS` (429)

### POST /v1/admin/users/{id}/frame — Give or remove a picture frame

king, queen or vip around the user's picture in the app; null removes it (a VIP member then shows the vip frame while the membership runs). Written to the audit log.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Finance.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | User id; e.g. `usr_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `frame` | "king" \| "queen" \| "vip" \| null | yes |  |

```json
{
  "frame": "king"
}
```

**Response 200** — [AdminUserView](#adminuserview)

```json
{
  "user": {
    "id": "usr_12",
    "displayName": "Asha",
    "avatarUrl": "",
    "countryIso": "IN",
    "dialCode": "91",
    "phone": "9876543210",
    "status": "active",
    "deletedAt": null,
    "erasedAt": null,
    "isVip": false,
    "vipExpiresAt": null,
    "hostVerification": "none",
    "availability": "offline",
    "coinBalance": 250,
    "earningsBalance": 0,
    "level": 3,
    "frame": null,
    "rating": 4.6,
    "ratingCount": 28,
    "popularityScore": 63.4,
    "isBoosted": false,
    "boost": 0,
    "hostApprovedAt": null,
    "createdAt": "2026-12-11T06:30:00.000Z",
    "bio": "Hello there",
    "gender": "female",
    "languages": [
      "Hindi"
    ],
    "ageConfirmed": true,
    "ageConfirmedAt": "2026-12-11T06:31:00.000Z",
    "termsVersion": 1,
    "termsAcceptedAt": "2026-12-11T06:30:00.000Z",
    "hostAgreementVersion": null,
    "hostAgreementAcceptedAt": null,
    "hostOnlinePref": false,
    "updatedAt": "2026-12-11T06:30:00.000Z"
  },
  "stats": {
    "coinsPurchased": 500,
    "coinsSpent": 320,
    "amountPaidInr": 198,
    "callsMade": 14,
    "callsReceived": 0,
    "reportsAgainst": 1,
    "reportsFiled": 0
  },
  "lastStatusChange": {
    "status": "suspended",
    "reason": "Abusive messages",
    "admin": {
      "id": "adm_1",
      "name": "Riya",
      "email": "owner@example.com"
    },
    "at": "2026-12-11T06:30:00.000Z"
  }
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `INVALID_STATE` (409)

## Admin: hosts and KYC

### GET /v1/admin/hosts — Host applications

Users who applied, with their latest application. Pending comes oldest first (a queue); the others newest first, unless sort is given. `q` also matches the name on the ID. Each row has the ranking fields (rating, ratingCount, popularityScore, isBoosted, boost, level).

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** all admin roles.

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `sort` | "popularity" \| "rating" | no | popularity (highest score first) or rating (best first, unrated last) |
| `verification` | "pending" \| "approved" \| "rejected" \| "all" | no | default pending |
| `availability` | "online" \| "offline" \| "busy" | no |  |
| `status` | "active" \| "suspended" \| "blocked" | no |  |
| `q` | string | no | Search text; 0-80 characters |
| `page` | integer | no | Page number, from 1; 1 to ∞; default 1 |
| `limit` | integer | no | Rows per page, 1-100; 1 to 100; default 25 |

**Response 200**

```json
{
  "items": [
    {
      "id": "usr_12",
      "displayName": "Asha",
      "avatarUrl": "",
      "countryIso": "IN",
      "dialCode": "91",
      "phone": "9876543210",
      "status": "active",
      "deletedAt": null,
      "erasedAt": null,
      "isVip": false,
      "vipExpiresAt": null,
      "hostVerification": "none",
      "availability": "offline",
      "coinBalance": 250,
      "earningsBalance": 0,
      "level": 3,
      "frame": null,
      "rating": 4.6,
      "ratingCount": 28,
      "popularityScore": 63.4,
      "isBoosted": false,
      "boost": 0,
      "hostApprovedAt": null,
      "createdAt": "2026-12-11T06:30:00.000Z",
      "application": {
        "id": "kyc_3",
        "status": "pending",
        "fullName": "Maya Rao",
        "age": 24,
        "rejectReason": null,
        "submittedAt": "2026-12-11T06:30:00.000Z",
        "reviewedAt": null
      }
    }
  ],
  "page": 1,
  "limit": 25,
  "total": 134,
  "pages": 6
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401)

### GET /v1/admin/hosts/{id} — Host application detail

404 when the user never applied.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** all admin roles.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | User id; e.g. `usr_1` |

**Response 200** — [HostDetail](#hostdetail)

```json
{
  "user": {
    "id": "usr_12",
    "displayName": "Asha",
    "avatarUrl": "",
    "countryIso": "IN",
    "dialCode": "91",
    "phone": "9876543210",
    "status": "active",
    "deletedAt": null,
    "erasedAt": null,
    "isVip": false,
    "vipExpiresAt": null,
    "hostVerification": "none",
    "availability": "offline",
    "coinBalance": 250,
    "earningsBalance": 0,
    "level": 3,
    "frame": null,
    "rating": 4.6,
    "ratingCount": 28,
    "popularityScore": 63.4,
    "isBoosted": false,
    "boost": 0,
    "hostApprovedAt": null,
    "createdAt": "2026-12-11T06:30:00.000Z",
    "bio": "Hello there",
    "gender": "female",
    "languages": [
      "Hindi"
    ],
    "ageConfirmed": true,
    "ageConfirmedAt": "2026-12-11T06:31:00.000Z",
    "termsVersion": 1,
    "termsAcceptedAt": "2026-12-11T06:30:00.000Z",
    "hostAgreementVersion": null,
    "hostAgreementAcceptedAt": null,
    "hostOnlinePref": false,
    "updatedAt": "2026-12-11T06:30:00.000Z"
  },
  "application": {
    "id": "kyc_3",
    "status": "pending",
    "fullName": "Maya Rao",
    "age": 24,
    "rejectReason": null,
    "submittedAt": "2026-12-11T06:30:00.000Z",
    "reviewedAt": null,
    "gender": "female",
    "agreementVersion": 1,
    "agreementAcceptedAt": "2026-12-11T06:30:00.000Z",
    "documents": [
      {
        "kind": "identity",
        "label": "Identity document",
        "fileType": "image"
      }
    ]
  },
  "history": [
    {
      "id": "kyc_3",
      "status": "pending",
      "fullName": "Maya Rao",
      "age": 24,
      "rejectReason": null,
      "submittedAt": "2026-12-11T06:30:00.000Z",
      "reviewedAt": null,
      "gender": "female",
      "agreementVersion": 1,
      "agreementAcceptedAt": "2026-12-11T06:30:00.000Z",
      "documents": [
        {
          "kind": "identity",
          "label": "Identity document",
          "fileType": "image"
        }
      ]
    }
  ],
  "stats": {
    "earningsBalance": 120,
    "totalEarned": 840,
    "earnedThisMonth": 260,
    "callsAnswered": 31,
    "minutesBilled": 96,
    "roomsHosted": 4,
    "giftsReceived": 12,
    "payoutsPaid": 600,
    "payoutsPending": 0
  },
  "media": [
    {
      "id": "med_7",
      "kind": "photo",
      "url": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg",
      "thumbUrl": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg",
      "status": "pending",
      "rejectReason": null,
      "durationSeconds": null,
      "createdAt": "2026-12-11T06:30:00.000Z",
      "reviewedAt": null,
      "host": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "",
        "status": "active"
      }
    }
  ]
}
```

**Errors:** `UNAUTHORIZED` (401), `NOT_FOUND` (404)

### POST /v1/admin/hosts/{id}/approve — Approve application

The user becomes a host (offline until they go online). Sends a push.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Moderator.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | User id; e.g. `usr_1` |

**Response 200** — [HostDetail](#hostdetail)

```json
{
  "user": {
    "id": "usr_12",
    "displayName": "Asha",
    "avatarUrl": "",
    "countryIso": "IN",
    "dialCode": "91",
    "phone": "9876543210",
    "status": "active",
    "deletedAt": null,
    "erasedAt": null,
    "isVip": false,
    "vipExpiresAt": null,
    "hostVerification": "none",
    "availability": "offline",
    "coinBalance": 250,
    "earningsBalance": 0,
    "level": 3,
    "frame": null,
    "rating": 4.6,
    "ratingCount": 28,
    "popularityScore": 63.4,
    "isBoosted": false,
    "boost": 0,
    "hostApprovedAt": null,
    "createdAt": "2026-12-11T06:30:00.000Z",
    "bio": "Hello there",
    "gender": "female",
    "languages": [
      "Hindi"
    ],
    "ageConfirmed": true,
    "ageConfirmedAt": "2026-12-11T06:31:00.000Z",
    "termsVersion": 1,
    "termsAcceptedAt": "2026-12-11T06:30:00.000Z",
    "hostAgreementVersion": null,
    "hostAgreementAcceptedAt": null,
    "hostOnlinePref": false,
    "updatedAt": "2026-12-11T06:30:00.000Z"
  },
  "application": {
    "id": "kyc_3",
    "status": "pending",
    "fullName": "Maya Rao",
    "age": 24,
    "rejectReason": null,
    "submittedAt": "2026-12-11T06:30:00.000Z",
    "reviewedAt": null,
    "gender": "female",
    "agreementVersion": 1,
    "agreementAcceptedAt": "2026-12-11T06:30:00.000Z",
    "documents": [
      {
        "kind": "identity",
        "label": "Identity document",
        "fileType": "image"
      }
    ]
  },
  "history": [
    {
      "id": "kyc_3",
      "status": "pending",
      "fullName": "Maya Rao",
      "age": 24,
      "rejectReason": null,
      "submittedAt": "2026-12-11T06:30:00.000Z",
      "reviewedAt": null,
      "gender": "female",
      "agreementVersion": 1,
      "agreementAcceptedAt": "2026-12-11T06:30:00.000Z",
      "documents": [
        {
          "kind": "identity",
          "label": "Identity document",
          "fileType": "image"
        }
      ]
    }
  ],
  "stats": {
    "earningsBalance": 120,
    "totalEarned": 840,
    "earnedThisMonth": 260,
    "callsAnswered": 31,
    "minutesBilled": 96,
    "roomsHosted": 4,
    "giftsReceived": 12,
    "payoutsPaid": 600,
    "payoutsPending": 0
  },
  "media": [
    {
      "id": "med_7",
      "kind": "photo",
      "url": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg",
      "thumbUrl": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg",
      "status": "pending",
      "rejectReason": null,
      "durationSeconds": null,
      "createdAt": "2026-12-11T06:30:00.000Z",
      "reviewedAt": null,
      "host": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "",
        "status": "active"
      }
    }
  ]
}
```

**Errors:** `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `INVALID_STATE` (409)

### POST /v1/admin/hosts/{id}/reject — Reject application

The app shows the reason; the user can apply again. Sends a push.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Moderator.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | User id; e.g. `usr_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `reason` | string | yes | 3-500 characters; e.g. `ID photo is blurry` |

```json
{
  "reason": "ID photo is blurry"
}
```

**Response 200** — [HostDetail](#hostdetail)

```json
{
  "user": {
    "id": "usr_12",
    "displayName": "Asha",
    "avatarUrl": "",
    "countryIso": "IN",
    "dialCode": "91",
    "phone": "9876543210",
    "status": "active",
    "deletedAt": null,
    "erasedAt": null,
    "isVip": false,
    "vipExpiresAt": null,
    "hostVerification": "none",
    "availability": "offline",
    "coinBalance": 250,
    "earningsBalance": 0,
    "level": 3,
    "frame": null,
    "rating": 4.6,
    "ratingCount": 28,
    "popularityScore": 63.4,
    "isBoosted": false,
    "boost": 0,
    "hostApprovedAt": null,
    "createdAt": "2026-12-11T06:30:00.000Z",
    "bio": "Hello there",
    "gender": "female",
    "languages": [
      "Hindi"
    ],
    "ageConfirmed": true,
    "ageConfirmedAt": "2026-12-11T06:31:00.000Z",
    "termsVersion": 1,
    "termsAcceptedAt": "2026-12-11T06:30:00.000Z",
    "hostAgreementVersion": null,
    "hostAgreementAcceptedAt": null,
    "hostOnlinePref": false,
    "updatedAt": "2026-12-11T06:30:00.000Z"
  },
  "application": {
    "id": "kyc_3",
    "status": "pending",
    "fullName": "Maya Rao",
    "age": 24,
    "rejectReason": null,
    "submittedAt": "2026-12-11T06:30:00.000Z",
    "reviewedAt": null,
    "gender": "female",
    "agreementVersion": 1,
    "agreementAcceptedAt": "2026-12-11T06:30:00.000Z",
    "documents": [
      {
        "kind": "identity",
        "label": "Identity document",
        "fileType": "image"
      }
    ]
  },
  "history": [
    {
      "id": "kyc_3",
      "status": "pending",
      "fullName": "Maya Rao",
      "age": 24,
      "rejectReason": null,
      "submittedAt": "2026-12-11T06:30:00.000Z",
      "reviewedAt": null,
      "gender": "female",
      "agreementVersion": 1,
      "agreementAcceptedAt": "2026-12-11T06:30:00.000Z",
      "documents": [
        {
          "kind": "identity",
          "label": "Identity document",
          "fileType": "image"
        }
      ]
    }
  ],
  "stats": {
    "earningsBalance": 120,
    "totalEarned": 840,
    "earnedThisMonth": 260,
    "callsAnswered": 31,
    "minutesBilled": 96,
    "roomsHosted": 4,
    "giftsReceived": 12,
    "payoutsPaid": 600,
    "payoutsPending": 0
  },
  "media": [
    {
      "id": "med_7",
      "kind": "photo",
      "url": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg",
      "thumbUrl": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg",
      "status": "pending",
      "rejectReason": null,
      "durationSeconds": null,
      "createdAt": "2026-12-11T06:30:00.000Z",
      "reviewedAt": null,
      "host": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "",
        "status": "active"
      }
    }
  ]
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `INVALID_STATE` (409)

### POST /v1/admin/hosts/{id}/boost — Boost a host

isBoosted puts the host first in For you and Popular; boost (0-20) is added to the popularity score (applied at once). Approved hosts only. Written to the audit log.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Moderator.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | User id; e.g. `usr_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `isBoosted` | boolean | no | e.g. `true` |
| `boost` | integer | no | 0 to 20; e.g. `10` |

```json
{
  "isBoosted": true,
  "boost": 10
}
```

**Response 200** — [HostDetail](#hostdetail)

```json
{
  "user": {
    "id": "usr_12",
    "displayName": "Asha",
    "avatarUrl": "",
    "countryIso": "IN",
    "dialCode": "91",
    "phone": "9876543210",
    "status": "active",
    "deletedAt": null,
    "erasedAt": null,
    "isVip": false,
    "vipExpiresAt": null,
    "hostVerification": "none",
    "availability": "offline",
    "coinBalance": 250,
    "earningsBalance": 0,
    "level": 3,
    "frame": null,
    "rating": 4.6,
    "ratingCount": 28,
    "popularityScore": 63.4,
    "isBoosted": false,
    "boost": 0,
    "hostApprovedAt": null,
    "createdAt": "2026-12-11T06:30:00.000Z",
    "bio": "Hello there",
    "gender": "female",
    "languages": [
      "Hindi"
    ],
    "ageConfirmed": true,
    "ageConfirmedAt": "2026-12-11T06:31:00.000Z",
    "termsVersion": 1,
    "termsAcceptedAt": "2026-12-11T06:30:00.000Z",
    "hostAgreementVersion": null,
    "hostAgreementAcceptedAt": null,
    "hostOnlinePref": false,
    "updatedAt": "2026-12-11T06:30:00.000Z"
  },
  "application": {
    "id": "kyc_3",
    "status": "pending",
    "fullName": "Maya Rao",
    "age": 24,
    "rejectReason": null,
    "submittedAt": "2026-12-11T06:30:00.000Z",
    "reviewedAt": null,
    "gender": "female",
    "agreementVersion": 1,
    "agreementAcceptedAt": "2026-12-11T06:30:00.000Z",
    "documents": [
      {
        "kind": "identity",
        "label": "Identity document",
        "fileType": "image"
      }
    ]
  },
  "history": [
    {
      "id": "kyc_3",
      "status": "pending",
      "fullName": "Maya Rao",
      "age": 24,
      "rejectReason": null,
      "submittedAt": "2026-12-11T06:30:00.000Z",
      "reviewedAt": null,
      "gender": "female",
      "agreementVersion": 1,
      "agreementAcceptedAt": "2026-12-11T06:30:00.000Z",
      "documents": [
        {
          "kind": "identity",
          "label": "Identity document",
          "fileType": "image"
        }
      ]
    }
  ],
  "stats": {
    "earningsBalance": 120,
    "totalEarned": 840,
    "earnedThisMonth": 260,
    "callsAnswered": 31,
    "minutesBilled": 96,
    "roomsHosted": 4,
    "giftsReceived": 12,
    "payoutsPaid": 600,
    "payoutsPending": 0
  },
  "media": [
    {
      "id": "med_7",
      "kind": "photo",
      "url": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg",
      "thumbUrl": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg",
      "status": "pending",
      "rejectReason": null,
      "durationSeconds": null,
      "createdAt": "2026-12-11T06:30:00.000Z",
      "reviewedAt": null,
      "host": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "",
        "status": "active"
      }
    }
  ]
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `INVALID_STATE` (409)

### GET /v1/admin/host-media — Host photos and videos to review

Pending comes oldest first (a queue); the others newest first. Accounts deleted by their owner are left out.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** all admin roles.

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `status` | "pending" \| "approved" \| "rejected" \| "all" | no | default pending |
| `kind` | "photo" \| "video" | no |  |
| `hostId` | string | no | Only this host; e.g. `usr_5` |
| `page` | integer | no | Page number, from 1; 1 to ∞; default 1 |
| `limit` | integer | no | Rows per page, 1-100; 1 to 100; default 24 |

**Response 200**

```json
{
  "items": [
    {
      "id": "med_7",
      "kind": "photo",
      "url": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg",
      "thumbUrl": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg",
      "status": "pending",
      "rejectReason": null,
      "durationSeconds": null,
      "createdAt": "2026-12-11T06:30:00.000Z",
      "reviewedAt": null,
      "host": {
        "id": "usr_5",
        "displayName": "Maya",
        "avatarUrl": "",
        "status": "active"
      }
    }
  ],
  "page": 1,
  "limit": 25,
  "total": 134,
  "pages": 6
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401)

### GET /v1/admin/host-media/counts — Media counts by status

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** all admin roles.

**Response 200**

```json
{
  "pending": 4,
  "approved": 120,
  "rejected": 9
}
```

**Errors:** `UNAUTHORIZED` (401)

### POST /v1/admin/host-media/{id}/approve — Approve a photo or video

It shows in the app at once. Approving a cover video removes the host's earlier approved video.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Moderator.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Media id; e.g. `med_1` |

**Response 200**

```json
{
  "item": {
    "id": "med_7",
    "kind": "photo",
    "url": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg",
    "thumbUrl": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg",
    "status": "pending",
    "rejectReason": null,
    "durationSeconds": null,
    "createdAt": "2026-12-11T06:30:00.000Z",
    "reviewedAt": null,
    "host": {
      "id": "usr_5",
      "displayName": "Maya",
      "avatarUrl": "",
      "status": "active"
    }
  }
}
```

**Errors:** `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `INVALID_STATE` (409)

### POST /v1/admin/host-media/{id}/reject — Reject a photo or video

The host sees the reason and gets a media.rejected push. An approved item can be rejected too (it leaves the app).

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Moderator.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Media id; e.g. `med_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `reason` | string | yes | 3-200 characters; e.g. `Face not clearly visible` |

```json
{
  "reason": "Face not clearly visible"
}
```

**Response 200**

```json
{
  "item": {
    "id": "med_7",
    "kind": "photo",
    "url": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg",
    "thumbUrl": "https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg",
    "status": "pending",
    "rejectReason": null,
    "durationSeconds": null,
    "createdAt": "2026-12-11T06:30:00.000Z",
    "reviewedAt": null,
    "host": {
      "id": "usr_5",
      "displayName": "Maya",
      "avatarUrl": "",
      "status": "active"
    }
  }
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `INVALID_STATE` (409)

### GET /v1/admin/hosts/{id}/kyc/{kycId}/{document} — ID document file

The uploaded file, not cached. Each view is written to the audit log.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Moderator.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | User id; e.g. `usr_1` |
| `kycId` | string | yes | Application id; e.g. `kyc_1` |
| `document` | "identity" \| "age-proof" | yes | Which file |

**Response 200:** The file (`image/jpeg`, `image/png`, `application/pdf`)

**Errors:** `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404)

## Admin: payouts

### GET /v1/admin/payouts — Payout requests

Waiting requests come oldest first (a queue); the others newest first. `q` finds a pay_ id, or the host by name, phone or usr_ id. totalCoins adds up the coins of every matching request (all pages).

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Finance, Support.

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `status` | "pending" \| "paid" \| "rejected" \| "all" | no | default pending |
| `method` | "upi" \| "bank" | no |  |
| `host` | string | no | Only this host; e.g. `usr_5` |
| `q` | string | no | Search text; 0-80 characters |
| `page` | integer | no | Page number, from 1; 1 to ∞; default 1 |
| `limit` | integer | no | Rows per page, 1-100; 1 to 100; default 25 |

**Response 200**

```json
{
  "items": [
    {
      "id": "pay_9",
      "coins": 500,
      "method": "upi",
      "status": "paid",
      "rejectReason": null,
      "reference": "UTR 4455 6677",
      "paidAmountInr": 250,
      "processedBy": {
        "id": "adm_1",
        "name": "Riya",
        "email": "owner@example.com"
      },
      "createdAt": "2026-12-11T06:30:00.000Z",
      "processedAt": "2026-12-11T09:15:00.000Z",
      "host": {
        "id": "usr_12",
        "displayName": "Asha",
        "avatarUrl": "",
        "countryIso": "IN",
        "dialCode": "91",
        "phone": "9876543210",
        "status": "active",
        "deletedAt": null,
        "erasedAt": null,
        "isVip": false,
        "vipExpiresAt": null,
        "hostVerification": "none",
        "availability": "offline",
        "coinBalance": 250,
        "earningsBalance": 0,
        "level": 3,
        "frame": null,
        "rating": 4.6,
        "ratingCount": 28,
        "popularityScore": 63.4,
        "isBoosted": false,
        "boost": 0,
        "hostApprovedAt": null,
        "createdAt": "2026-12-11T06:30:00.000Z"
      }
    }
  ],
  "page": 1,
  "limit": 25,
  "total": 134,
  "pages": 6,
  "totalCoins": 1800
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404)

### GET /v1/admin/payouts/{id} — Payout request detail

The UPI / bank details only for Super Admin and Finance; every time they are shown it is written to the audit log (payout.details_view).

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Finance, Support.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Payout id; e.g. `pay_1` |

**Response 200** — [AdminPayoutDetail](#adminpayoutdetail)

```json
{
  "payout": {
    "id": "pay_9",
    "coins": 500,
    "method": "upi",
    "status": "paid",
    "rejectReason": null,
    "reference": "UTR 4455 6677",
    "paidAmountInr": 250,
    "processedBy": {
      "id": "adm_1",
      "name": "Riya",
      "email": "owner@example.com"
    },
    "createdAt": "2026-12-11T06:30:00.000Z",
    "processedAt": "2026-12-11T09:15:00.000Z"
  },
  "host": {
    "id": "usr_12",
    "displayName": "Asha",
    "avatarUrl": "",
    "countryIso": "IN",
    "dialCode": "91",
    "phone": "9876543210",
    "status": "active",
    "deletedAt": null,
    "erasedAt": null,
    "isVip": false,
    "vipExpiresAt": null,
    "hostVerification": "none",
    "availability": "offline",
    "coinBalance": 250,
    "earningsBalance": 0,
    "level": 3,
    "frame": null,
    "rating": 4.6,
    "ratingCount": 28,
    "popularityScore": 63.4,
    "isBoosted": false,
    "boost": 0,
    "hostApprovedAt": null,
    "createdAt": "2026-12-11T06:30:00.000Z"
  },
  "details": {
    "vpa": "asha@okaxis"
  },
  "detailsHidden": false,
  "detailsErased": false,
  "history": [
    {
      "id": "pay_9",
      "coins": 500,
      "method": "upi",
      "status": "paid",
      "rejectReason": null,
      "reference": "UTR 4455 6677",
      "paidAmountInr": 250,
      "processedBy": {
        "id": "adm_1",
        "name": "Riya",
        "email": "owner@example.com"
      },
      "createdAt": "2026-12-11T06:30:00.000Z",
      "processedAt": "2026-12-11T09:15:00.000Z"
    }
  ]
}
```

**Errors:** `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404)

### POST /v1/admin/payouts/{id}/paid — Mark payout as paid

Send the money first (bank or UPI, outside the app), then record it here with the transfer reference (UTR) and the rupees sent. The coins were already taken from the host's earnings when they asked. Sends the host a push.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Finance.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Payout id; e.g. `pay_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `reference` | string | yes | Letters, digits, spaces and . / _ -; 4-100 characters; e.g. `UTR 4455 6677` |
| `amountInr` | integer | yes | Whole rupees sent; 1 to 10000000; e.g. `250` |
| `note` | string | no | For the audit log only; 0-500 characters; e.g. `Paid by IMPS` |

```json
{
  "reference": "UTR 4455 6677",
  "amountInr": 250,
  "note": "Paid by IMPS"
}
```

**Response 200**

```json
{
  "payout": {
    "id": "pay_9",
    "coins": 500,
    "method": "upi",
    "status": "paid",
    "rejectReason": null,
    "reference": "UTR 4455 6677",
    "paidAmountInr": 250,
    "processedBy": {
      "id": "adm_1",
      "name": "Riya",
      "email": "owner@example.com"
    },
    "createdAt": "2026-12-11T06:30:00.000Z",
    "processedAt": "2026-12-11T09:15:00.000Z"
  }
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `INVALID_STATE` (409)

### POST /v1/admin/payouts/{id}/reject — Reject payout

The coins go back to the host's earnings balance; the app shows the reason. Sends the host a push.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Finance.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Payout id; e.g. `pay_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `reason` | string | yes | 3-500 characters; e.g. `Account number does not match the name` |

```json
{
  "reason": "Account number does not match the name"
}
```

**Response 200**

```json
{
  "payout": {
    "id": "pay_9",
    "coins": 500,
    "method": "upi",
    "status": "paid",
    "rejectReason": null,
    "reference": "UTR 4455 6677",
    "paidAmountInr": 250,
    "processedBy": {
      "id": "adm_1",
      "name": "Riya",
      "email": "owner@example.com"
    },
    "createdAt": "2026-12-11T06:30:00.000Z",
    "processedAt": "2026-12-11T09:15:00.000Z"
  }
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `INVALID_STATE` (409)

## Admin: payments

### GET /v1/admin/payments — Coin and VIP orders

Newest first. `q` finds an ord_ id, a Razorpay order_ or pay_ id, or the buyer by name, phone or usr_ id. paidAmountInr adds up the paid orders that match the filters (all pages).

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Finance, Support.

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `status` | "pending" \| "paid" \| "failed" | no |  |
| `purpose` | "coins" \| "vip" | no |  |
| `user` | string | no | Only this user; e.g. `usr_12` |
| `q` | string | no | Search text; 0-80 characters |
| `page` | integer | no | Page number, from 1; 1 to ∞; default 1 |
| `limit` | integer | no | Rows per page, 1-100; 1 to 100; default 25 |

**Response 200**

```json
{
  "items": [
    {
      "id": "ord_15",
      "purpose": "coins",
      "packageId": "pkg_2",
      "amountInr": 99,
      "coins": 250,
      "vipDays": null,
      "status": "paid",
      "provider": "razorpay",
      "providerOrderId": "order_Nk2...",
      "providerPaymentId": "pay_Nk3...",
      "createdAt": "2026-12-11T06:30:00.000Z",
      "paidAt": "2026-12-11T06:31:00.000Z",
      "user": {
        "id": "usr_12",
        "displayName": "Asha",
        "avatarUrl": "",
        "dialCode": "91",
        "phone": "9876543210"
      }
    }
  ],
  "page": 1,
  "limit": 25,
  "total": 134,
  "pages": 6,
  "paidAmountInr": 14990
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404)

## Admin: settings, coin packages and gifts

### GET /v1/admin/settings — Prices and settings

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Finance.

**Response 200** — [AdminSettings](#adminsettings)

```json
{
  "settings": {
    "voiceCoinsPerMinute": 4,
    "videoCoinsPerMinute": 6,
    "hostSharePercent": 40,
    "vipName": "VIP",
    "vipPriceInr": 299,
    "vipValidityDays": 30,
    "vipBenefits": [
      "VIP badge on your profile"
    ],
    "roomEntryFeeCoins": 20,
    "roomListenerLimit": 50,
    "roomVipSeats": 5,
    "supportEmail": "support@example.com",
    "newHostDays": 5,
    "ratingMinCallSeconds": 60,
    "hostMaxPhotos": 10,
    "coverVideoMaxSeconds": 15,
    "roomStageSeats": 15,
    "chatBlockedWords": [
      "badword"
    ]
  },
  "updatedAt": "2026-12-11T09:15:00.000Z"
}
```

**Errors:** `UNAUTHORIZED` (401), `FORBIDDEN` (403)

### PATCH /v1/admin/settings — Change prices and settings

Send only what changes. Calls, room entries, gifts and orders already started keep their price; the app reads the new values from GET /config. Only real changes are saved and written to the audit log ({ before, after }); 400 "Nothing changed" otherwise. A change to roomEntryFeeCoins (paid rooms), roomListenerLimit, roomVipSeats or roomStageSeats (all rooms) sends room.updated to the live rooms it affects; fewer roomStageSeats also frees the seats that are gone (room.seats).

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `voiceCoinsPerMinute` | integer | no | 1 to 10000; e.g. `4` |
| `videoCoinsPerMinute` | integer | no | 1 to 10000; e.g. `6` |
| `hostSharePercent` | integer | no | 0 to 100; e.g. `40` |
| `vipName` | string | no | 1-30 characters; e.g. `VIP` |
| `vipPriceInr` | integer | no | 1 to 100000; e.g. `299` |
| `vipValidityDays` | integer | no | 1 to 3650; e.g. `30` |
| `vipBenefits` | string[] | no |  |
| `roomEntryFeeCoins` | integer \| null | no | 1 to 100000; e.g. `20` |
| `roomListenerLimit` | integer \| null | no | null = no limit; 2 to 10000; e.g. `50` |
| `roomVipSeats` | integer | no | Must be less than roomListenerLimit; 0 to 10000; e.g. `5` |
| `supportEmail` | string \| null | no | An email address; null removes it; 0-120 characters; e.g. `support@example.com` |
| `newHostDays` | integer | yes | 1 to 90; e.g. `5` |
| `ratingMinCallSeconds` | integer | yes | 0 to 3600; e.g. `60` |
| `hostMaxPhotos` | integer | yes | 1 to 20; e.g. `10` |
| `coverVideoMaxSeconds` | integer | yes | 5 to 60; e.g. `15` |
| `roomStageSeats` | integer | yes | Fewer seats frees the seats that are gone in live rooms; 1 to 30; e.g. `15` |
| `chatBlockedWords` | string[] | yes | Saved lower-case, without duplicates |

```json
{
  "voiceCoinsPerMinute": 4,
  "videoCoinsPerMinute": 6,
  "hostSharePercent": 40,
  "vipName": "VIP",
  "vipPriceInr": 299,
  "vipValidityDays": 30,
  "vipBenefits": [
    "VIP badge"
  ],
  "roomEntryFeeCoins": 20,
  "roomListenerLimit": 50,
  "roomVipSeats": 5,
  "supportEmail": "support@example.com",
  "newHostDays": 5,
  "ratingMinCallSeconds": 60,
  "hostMaxPhotos": 10,
  "coverVideoMaxSeconds": 15,
  "roomStageSeats": 15,
  "chatBlockedWords": [
    "badword"
  ]
}
```

**Response 200** — [AdminSettings](#adminsettings)

```json
{
  "settings": {
    "voiceCoinsPerMinute": 4,
    "videoCoinsPerMinute": 6,
    "hostSharePercent": 40,
    "vipName": "VIP",
    "vipPriceInr": 299,
    "vipValidityDays": 30,
    "vipBenefits": [
      "VIP badge on your profile"
    ],
    "roomEntryFeeCoins": 20,
    "roomListenerLimit": 50,
    "roomVipSeats": 5,
    "supportEmail": "support@example.com",
    "newHostDays": 5,
    "ratingMinCallSeconds": 60,
    "hostMaxPhotos": 10,
    "coverVideoMaxSeconds": 15,
    "roomStageSeats": 15,
    "chatBlockedWords": [
      "badword"
    ]
  },
  "updatedAt": "2026-12-11T09:15:00.000Z"
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403)

### GET /v1/admin/coin-packages — Coin packages

Hidden ones too, in app order.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Finance.

**Response 200**

```json
{
  "items": [
    {
      "id": "pkg_2",
      "coins": 250,
      "priceInr": 99,
      "isPopular": true,
      "isActive": true,
      "sortOrder": 2,
      "sold": 41,
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ]
}
```

**Errors:** `UNAUTHORIZED` (401), `FORBIDDEN` (403)

### POST /v1/admin/coin-packages — Add coin package

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `coins` | integer | yes | 1 to 1000000; e.g. `250` |
| `priceInr` | integer | yes | 1 to 100000; e.g. `99` |
| `isPopular` | boolean | no | e.g. `false` |
| `isActive` | boolean | no | e.g. `true` |
| `sortOrder` | integer | no | 0 to 9999; e.g. `2` |

```json
{
  "coins": 250,
  "priceInr": 99,
  "isPopular": false,
  "isActive": true,
  "sortOrder": 2
}
```

**Response 200**

```json
{
  "package": {
    "id": "pkg_2",
    "coins": 250,
    "priceInr": 99,
    "isPopular": true,
    "isActive": true,
    "sortOrder": 2,
    "sold": 41,
    "createdAt": "2026-12-11T06:30:00.000Z"
  }
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403)

### PATCH /v1/admin/coin-packages/{id} — Change or hide coin package

Packages are hidden (isActive false), never deleted. Orders already started keep their price.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Coin package id; e.g. `pkg_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `coins` | integer | no | 1 to 1000000; e.g. `250` |
| `priceInr` | integer | no | 1 to 100000; e.g. `99` |
| `isPopular` | boolean | no | e.g. `false` |
| `isActive` | boolean | no | e.g. `true` |
| `sortOrder` | integer | no | 0 to 9999; e.g. `2` |

```json
{
  "coins": 250,
  "priceInr": 99,
  "isPopular": false,
  "isActive": true,
  "sortOrder": 2
}
```

**Response 200**

```json
{
  "package": {
    "id": "pkg_2",
    "coins": 250,
    "priceInr": 99,
    "isPopular": true,
    "isActive": true,
    "sortOrder": 2,
    "sold": 41,
    "createdAt": "2026-12-11T06:30:00.000Z"
  }
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404)

### GET /v1/admin/gifts — Gifts

Hidden ones too, in app order.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Finance.

**Response 200**

```json
{
  "items": [
    {
      "id": "gft_1",
      "name": "Rose",
      "icon": "🌹",
      "animationUrl": null,
      "priceCoins": 10,
      "isActive": true,
      "sortOrder": 1,
      "sent": 130,
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ]
}
```

**Errors:** `UNAUTHORIZED` (401), `FORBIDDEN` (403)

### POST /v1/admin/gifts — Add gift

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `name` | string | yes | 1-40 characters; e.g. `Rose` |
| `icon` | string | yes | An emoji (up to 16 characters) or an image URL (POST /admin/uploads); e.g. `🌹` |
| `animationUrl` | string \| null | no | A Lottie JSON link (POST /admin/uploads); null removes it; 0-500 characters |
| `priceCoins` | integer | yes | 1 to 1000000; e.g. `10` |
| `isActive` | boolean | no | e.g. `true` |
| `sortOrder` | integer | no | 0 to 9999; e.g. `1` |

```json
{
  "name": "Rose",
  "icon": "🌹",
  "animationUrl": null,
  "priceCoins": 10,
  "isActive": true,
  "sortOrder": 1
}
```

**Response 200**

```json
{
  "gift": {
    "id": "gft_1",
    "name": "Rose",
    "icon": "🌹",
    "animationUrl": null,
    "priceCoins": 10,
    "isActive": true,
    "sortOrder": 1,
    "sent": 130,
    "createdAt": "2026-12-11T06:30:00.000Z"
  }
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403)

### PATCH /v1/admin/gifts/{id} — Change or hide gift

Gifts are hidden (isActive false), never deleted.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Gift id; e.g. `gft_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `name` | string | no | 1-40 characters; e.g. `Rose` |
| `icon` | string | no | An emoji (up to 16 characters) or an image URL (POST /admin/uploads); e.g. `🌹` |
| `animationUrl` | string \| null | no | A Lottie JSON link (POST /admin/uploads); null removes it; 0-500 characters |
| `priceCoins` | integer | no | 1 to 1000000; e.g. `10` |
| `isActive` | boolean | no | e.g. `true` |
| `sortOrder` | integer | no | 0 to 9999; e.g. `1` |

```json
{
  "name": "Rose",
  "icon": "🌹",
  "animationUrl": null,
  "priceCoins": 10,
  "isActive": true,
  "sortOrder": 1
}
```

**Response 200**

```json
{
  "gift": {
    "id": "gft_1",
    "name": "Rose",
    "icon": "🌹",
    "animationUrl": null,
    "priceCoins": 10,
    "isActive": true,
    "sortOrder": 1,
    "sent": 130,
    "createdAt": "2026-12-11T06:30:00.000Z"
  }
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404)

### GET /v1/admin/banners — Home banners

Hidden ones too, in app order.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Finance.

**Response 200**

```json
{
  "items": [
    {
      "id": "bnr_1",
      "title": "Get 20% extra coins",
      "subtitle": "Today only",
      "imageUrl": "https://sjoybackend.cyberimpulses.com/uploads/assets/4c5d6e.png",
      "action": "wallet",
      "isActive": true,
      "sortOrder": 1,
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ]
}
```

**Errors:** `UNAUTHORIZED` (401), `FORBIDDEN` (403)

### POST /v1/admin/banners — Add a banner

Active banners show in GET /config (banners), by sortOrder.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `title` | string | yes | 1-60 characters; e.g. `Get 20% extra coins` |
| `subtitle` | string | no | 0-120 characters; e.g. `Today only` |
| `imageUrl` | string | yes | Upload with POST /admin/uploads; 0-500 characters; e.g. `https://sjoybackend.cyberimpulses.com/uploads/assets/4c5d6e.png` |
| `action` | string | no | wallet, vip, match, an https link, or "" (nothing); 0-500 characters; e.g. `wallet` |
| `isActive` | boolean | no | e.g. `true` |
| `sortOrder` | integer | no | 0 to 9999; e.g. `1` |

```json
{
  "title": "Get 20% extra coins",
  "subtitle": "Today only",
  "imageUrl": "https://sjoybackend.cyberimpulses.com/uploads/assets/4c5d6e.png",
  "action": "wallet",
  "isActive": true,
  "sortOrder": 1
}
```

**Response 200**

```json
{
  "banner": {
    "id": "bnr_1",
    "title": "Get 20% extra coins",
    "subtitle": "Today only",
    "imageUrl": "https://sjoybackend.cyberimpulses.com/uploads/assets/4c5d6e.png",
    "action": "wallet",
    "isActive": true,
    "sortOrder": 1,
    "createdAt": "2026-12-11T06:30:00.000Z"
  }
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403)

### PATCH /v1/admin/banners/{id} — Change or hide a banner

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Banner id; e.g. `bnr_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `title` | string | no | 1-60 characters; e.g. `Get 20% extra coins` |
| `subtitle` | string | no | 0-120 characters; e.g. `Today only` |
| `imageUrl` | string | no | Upload with POST /admin/uploads; 0-500 characters; e.g. `https://sjoybackend.cyberimpulses.com/uploads/assets/4c5d6e.png` |
| `action` | string | no | wallet, vip, match, an https link, or "" (nothing); 0-500 characters; e.g. `wallet` |
| `isActive` | boolean | no | e.g. `true` |
| `sortOrder` | integer | no | 0 to 9999; e.g. `1` |

```json
{
  "title": "Get 20% extra coins",
  "subtitle": "Today only",
  "imageUrl": "https://sjoybackend.cyberimpulses.com/uploads/assets/4c5d6e.png",
  "action": "wallet",
  "isActive": true,
  "sortOrder": 1
}
```

**Response 200**

```json
{
  "banner": {
    "id": "bnr_1",
    "title": "Get 20% extra coins",
    "subtitle": "Today only",
    "imageUrl": "https://sjoybackend.cyberimpulses.com/uploads/assets/4c5d6e.png",
    "action": "wallet",
    "isActive": true,
    "sortOrder": 1,
    "createdAt": "2026-12-11T06:30:00.000Z"
  }
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404)

### DELETE /v1/admin/banners/{id} — Delete a banner

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Banner id; e.g. `bnr_1` |

**Response 200** — [Ok](#ok)

```json
{
  "ok": true
}
```

**Errors:** `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404)

### POST /v1/admin/uploads — Upload a banner image, gift icon or gift animation

JPG, PNG, WebP or GIF image, or a Lottie JSON animation, up to 5 MB. Returns the public URL to put in a banner or gift.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin.

**Rate limit:** 60 per hour per admin.

**Body (multipart/form-data)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `file` | file | yes |  |

**Response 200**

```json
{
  "url": "https://sjoybackend.cyberimpulses.com/uploads/assets/4c5d6e.png",
  "type": "image",
  "bytes": 48213
}
```

**Errors:** `VALIDATION` (400), `UNSUPPORTED_FORMAT` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `TOO_MANY_REQUESTS` (429)

## Admin: admin accounts

### GET /v1/admin/admins — Admin accounts

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin.

**Response 200**

```json
{
  "items": [
    {
      "id": "adm_1",
      "email": "owner@example.com",
      "name": "Riya",
      "role": "super_admin",
      "roleLabel": "Super Admin",
      "status": "active",
      "lastLoginAt": "2026-12-11T06:30:00.000Z",
      "createdAt": "2026-12-11T06:30:00.000Z",
      "lockedUntil": null
    }
  ]
}
```

**Errors:** `UNAUTHORIZED` (401), `FORBIDDEN` (403)

### POST /v1/admin/admins — Add admin

A password is generated and returned once; they change it under My account.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin.

**Rate limit:** 30 per 15 minutes per admin, with reset-password.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `email` | string | yes | 0-190 characters; e.g. `riya@example.com` |
| `name` | string | yes | 1-80 characters; e.g. `Riya` |
| `role` | "super_admin" \| "finance" \| "moderator" \| "support" | yes |  |

```json
{
  "email": "riya@example.com",
  "name": "Riya",
  "role": "support"
}
```

**Response 200** — [AdminAccountWithPassword](#adminaccountwithpassword)

```json
{
  "admin": {
    "id": "adm_1",
    "email": "owner@example.com",
    "name": "Riya",
    "role": "super_admin",
    "roleLabel": "Super Admin",
    "status": "active",
    "lastLoginAt": "2026-12-11T06:30:00.000Z",
    "createdAt": "2026-12-11T06:30:00.000Z",
    "lockedUntil": null
  },
  "password": "xY3kP9qLm2Rt8vWz"
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `INVALID_STATE` (409), `TOO_MANY_REQUESTS` (429)

### PATCH /v1/admin/admins/{id} — Change admin name or role

A new role applies from their next request. You cannot change your own role, and one active Super Admin must stay.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Admin id; e.g. `adm_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `name` | string | no | 1-80 characters; e.g. `Riya` |
| `role` | "super_admin" \| "finance" \| "moderator" \| "support" | no |  |

```json
{
  "name": "Riya",
  "role": "support"
}
```

**Response 200**

```json
{
  "admin": {
    "id": "adm_1",
    "email": "owner@example.com",
    "name": "Riya",
    "role": "super_admin",
    "roleLabel": "Super Admin",
    "status": "active",
    "lastLoginAt": "2026-12-11T06:30:00.000Z",
    "createdAt": "2026-12-11T06:30:00.000Z",
    "lockedUntil": null
  }
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `INVALID_STATE` (409)

### POST /v1/admin/admins/{id}/status — Disable or enable admin

Disabling logs them out everywhere. Not for yourself; one active Super Admin must stay.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Admin id; e.g. `adm_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `status` | "active" \| "disabled" | yes |  |

```json
{
  "status": "disabled"
}
```

**Response 200**

```json
{
  "admin": {
    "id": "adm_1",
    "email": "owner@example.com",
    "name": "Riya",
    "role": "super_admin",
    "roleLabel": "Super Admin",
    "status": "active",
    "lastLoginAt": "2026-12-11T06:30:00.000Z",
    "createdAt": "2026-12-11T06:30:00.000Z",
    "lockedUntil": null
  }
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `INVALID_STATE` (409)

### POST /v1/admin/admins/{id}/reset-password — Reset admin password

New password returned once; also unlocks the account and logs them out everywhere. For your own password use POST /admin/auth/password.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin.

**Rate limit:** 30 per 15 minutes per admin, with add admin.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Admin id; e.g. `adm_1` |

**Response 200** — [AdminAccountWithPassword](#adminaccountwithpassword)

```json
{
  "admin": {
    "id": "adm_1",
    "email": "owner@example.com",
    "name": "Riya",
    "role": "super_admin",
    "roleLabel": "Super Admin",
    "status": "active",
    "lastLoginAt": "2026-12-11T06:30:00.000Z",
    "createdAt": "2026-12-11T06:30:00.000Z",
    "lockedUntil": null
  },
  "password": "xY3kP9qLm2Rt8vWz"
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `TOO_MANY_REQUESTS` (429)

## Admin: reports

### GET /v1/admin/reports — Reports

Open reports come oldest first (a queue); the others newest first. `q` finds an rpt_ id, or the person reported by name, phone or usr_ id. subjectOpenReports shows repeat offenders.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** all admin roles.

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `status` | "open" \| "closed" \| "all" | no | default open |
| `reason` | "Harassment or bullying" \| "Spam or scam" \| "Inappropriate content" \| "Impersonation" \| "Underage user concern" \| "Other" | no |  |
| `targetType` | "user" \| "call" \| "room" \| "app" | no | app = problem reports from the app Settings |
| `outcome` | "dismissed" \| "warned" \| "suspended" \| "blocked" | no |  |
| `subject` | string | no | Reports about this person; e.g. `usr_5` |
| `reporter` | string | no | Reports sent by this person; e.g. `usr_9` |
| `q` | string | no | Search text; 0-80 characters |
| `page` | integer | no | Page number, from 1; 1 to ∞; default 1 |
| `limit` | integer | no | Rows per page, 1-100; 1 to 100; default 25 |

**Response 200**

```json
{
  "items": [
    {
      "id": "rpt_4",
      "reporter": {
        "id": "usr_12",
        "displayName": "Asha"
      },
      "targetType": "user",
      "targetId": "usr_5",
      "target": {
        "id": "usr_12",
        "displayName": "Asha"
      },
      "subject": {
        "id": "usr_12",
        "displayName": "Asha"
      },
      "contextType": "chat",
      "contextId": "cnv_3",
      "reason": "Spam or scam",
      "details": "",
      "status": "open",
      "outcome": null,
      "adminNote": null,
      "reviewedBy": {
        "id": "adm_1",
        "name": "Riya",
        "email": "owner@example.com"
      },
      "reviewedAt": null,
      "createdAt": "2026-12-11T06:30:00.000Z",
      "subjectStatus": "active",
      "subjectOpenReports": 3
    }
  ],
  "page": 1,
  "limit": 25,
  "total": 134,
  "pages": 6
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `NOT_FOUND` (404)

### GET /v1/admin/reports/{id} — Report detail with evidence

Reporter, the person reported (status, report counts, other reports) and where it happened. For a chat, the last 50 messages up to the report, only for Super Admin and Moderator and only when the reporter is in that chat; every time they are shown it is written to the audit log (report.chat_view).

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** all admin roles.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Report id; e.g. `rpt_1` |

**Response 200** — [AdminReportDetail](#adminreportdetail)

```json
{
  "report": {
    "id": "rpt_4",
    "reporter": {
      "id": "usr_12",
      "displayName": "Asha"
    },
    "targetType": "user",
    "targetId": "usr_5",
    "target": {
      "id": "usr_12",
      "displayName": "Asha"
    },
    "subject": {
      "id": "usr_12",
      "displayName": "Asha"
    },
    "contextType": "chat",
    "contextId": "cnv_3",
    "reason": "Spam or scam",
    "details": "",
    "status": "open",
    "outcome": null,
    "adminNote": null,
    "reviewedBy": {
      "id": "adm_1",
      "name": "Riya",
      "email": "owner@example.com"
    },
    "reviewedAt": null,
    "createdAt": "2026-12-11T06:30:00.000Z"
  },
  "reporter": {
    "id": "usr_12",
    "displayName": "Asha",
    "avatarUrl": "",
    "countryIso": "IN",
    "dialCode": "91",
    "phone": "9876543210",
    "status": "active",
    "deletedAt": null,
    "erasedAt": null,
    "isVip": false,
    "vipExpiresAt": null,
    "hostVerification": "none",
    "availability": "offline",
    "coinBalance": 250,
    "earningsBalance": 0,
    "level": 3,
    "frame": null,
    "rating": 4.6,
    "ratingCount": 28,
    "popularityScore": 63.4,
    "isBoosted": false,
    "boost": 0,
    "hostApprovedAt": null,
    "createdAt": "2026-12-11T06:30:00.000Z"
  },
  "subject": {
    "id": "usr_12",
    "displayName": "Asha",
    "avatarUrl": "",
    "countryIso": "IN",
    "dialCode": "91",
    "phone": "9876543210",
    "status": "active",
    "deletedAt": null,
    "erasedAt": null,
    "isVip": false,
    "vipExpiresAt": null,
    "hostVerification": "none",
    "availability": "offline",
    "coinBalance": 250,
    "earningsBalance": 0,
    "level": 3,
    "frame": null,
    "rating": 4.6,
    "ratingCount": 28,
    "popularityScore": 63.4,
    "isBoosted": false,
    "boost": 0,
    "hostApprovedAt": null,
    "createdAt": "2026-12-11T06:30:00.000Z"
  },
  "subjectStats": {
    "reportsTotal": 4,
    "reportsOpen": 2
  },
  "lastStatusChange": {
    "status": "suspended",
    "reason": "Abusive messages",
    "admin": {
      "id": "adm_1",
      "name": "Riya",
      "email": "owner@example.com"
    },
    "at": "2026-12-11T06:30:00.000Z"
  },
  "context": {
    "type": "chat",
    "id": "cnv_3",
    "messages": [
      {
        "id": "msg_88",
        "senderId": "usr_5",
        "type": "text",
        "text": "send me your number",
        "voiceUrl": null,
        "durationSeconds": null,
        "createdAt": "2026-12-11T06:30:00.000Z"
      }
    ],
    "hasOlder": false,
    "call": {
      "id": "call_7",
      "type": "voice",
      "source": "direct",
      "status": "active",
      "endReason": null,
      "caller": {
        "id": "usr_12",
        "displayName": "Asha"
      },
      "callee": {
        "id": "usr_12",
        "displayName": "Asha"
      },
      "ratePerMinute": 6,
      "minutesCharged": 3,
      "coinsCharged": 18,
      "hostEarned": 7,
      "durationSeconds": 140,
      "createdAt": "2026-12-11T06:30:00.000Z",
      "startedAt": "2026-12-11T06:30:00.000Z",
      "endedAt": null
    },
    "room": {
      "id": "room_3",
      "name": "Night talks",
      "status": "live",
      "isPaid": false,
      "host": {
        "id": "usr_12",
        "displayName": "Asha"
      },
      "notice": "Be kind",
      "listenerCount": 12,
      "durationSeconds": 1800,
      "createdAt": "2026-12-11T06:30:00.000Z",
      "endedAt": null
    },
    "note": null
  },
  "otherReports": [
    {
      "id": "rpt_4",
      "reporter": {
        "id": "usr_12",
        "displayName": "Asha"
      },
      "targetType": "user",
      "targetId": "usr_5",
      "target": {
        "id": "usr_12",
        "displayName": "Asha"
      },
      "subject": {
        "id": "usr_12",
        "displayName": "Asha"
      },
      "contextType": "chat",
      "contextId": "cnv_3",
      "reason": "Spam or scam",
      "details": "",
      "status": "open",
      "outcome": null,
      "adminNote": null,
      "reviewedBy": {
        "id": "adm_1",
        "name": "Riya",
        "email": "owner@example.com"
      },
      "reviewedAt": null,
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ]
}
```

**Errors:** `UNAUTHORIZED` (401), `NOT_FOUND` (404)

### POST /v1/admin/reports/{id}/review — Close a report with a decision

dismissed: nothing to do. warned: the person gets `message` as a push and the `account.warning` socket event (never who reported them). suspended / blocked: also sets their account status, like POST /admin/users/{id}/status, with `note` as the reason (a stricter status they already have is kept; statusChanged says if it changed). closeOthers closes their other open reports with the same decision. Every reporter gets a "report reviewed" push.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Moderator.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Report id; e.g. `rpt_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `outcome` | "dismissed" \| "warned" \| "suspended" \| "blocked" | yes |  |
| `note` | string | no | Admin only. Required (3+) for suspended and blocked; 0-500 characters; e.g. `Asked for phone numbers twice` |
| `message` | string | no | Required (3+) for warned: what they see; 0-300 characters; e.g. `Sharing phone numbers is not allowed on SJoy.` |
| `closeOthers` | boolean | no | e.g. `false` |

```json
{
  "outcome": "warned",
  "note": "Asked for phone numbers twice",
  "message": "Sharing phone numbers is not allowed on SJoy.",
  "closeOthers": false
}
```

**Response 200**

```json
{
  "report": {
    "id": "rpt_4",
    "reporter": {
      "id": "usr_12",
      "displayName": "Asha"
    },
    "targetType": "user",
    "targetId": "usr_5",
    "target": {
      "id": "usr_12",
      "displayName": "Asha"
    },
    "subject": {
      "id": "usr_12",
      "displayName": "Asha"
    },
    "contextType": "chat",
    "contextId": "cnv_3",
    "reason": "Spam or scam",
    "details": "",
    "status": "open",
    "outcome": null,
    "adminNote": null,
    "reviewedBy": {
      "id": "adm_1",
      "name": "Riya",
      "email": "owner@example.com"
    },
    "reviewedAt": null,
    "createdAt": "2026-12-11T06:30:00.000Z"
  },
  "closedReports": 1,
  "statusChanged": false
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `INVALID_STATE` (409)

## Admin: help & support

### GET /v1/admin/support/tickets — Support tickets

Open (default): tickets waiting for a reply first, the longest wait first. Closed and all: latest message first.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** all admin roles.

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `status` | "open" \| "closed" \| "all" | no | default open |
| `waiting` | "true" \| "false" | no | true = only open tickets the team owes a reply (the sidebar badge) |
| `category` | "account" \| "payment" \| "calls" \| "host" \| "safety" \| "other" | no |  |
| `user` | string | no | One user's tickets; e.g. `usr_12` |
| `q` | string | no | Ticket id (tkt_8), user id (usr_12), or part of the subject, name or phone |
| `page` | integer | no | Page number, from 1; 1 to ∞; default 1 |
| `limit` | integer | no | Rows per page, 1-100; 1 to 100; default 25 |

**Response 200**

```json
{
  "items": [
    {
      "id": "tkt_8",
      "subject": "Coins not added",
      "category": "payment",
      "status": "open",
      "lastMessage": {
        "sender": "user",
        "text": "My coins did not arrive",
        "createdAt": "2026-12-11T06:30:00.000Z"
      },
      "unreadCount": 1,
      "createdAt": "2026-12-11T06:30:00.000Z",
      "lastMessageAt": "2026-12-11T06:30:00.000Z",
      "closedAt": null,
      "closedBy": null,
      "user": {
        "id": "usr_12",
        "displayName": "Asha",
        "status": "active",
        "isHost": false
      },
      "waitingForReply": true,
      "closedByAdmin": {
        "id": "adm_1",
        "name": "Riya",
        "email": "owner@example.com"
      }
    }
  ],
  "page": 1,
  "limit": 25,
  "total": 134,
  "pages": 6
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401)

### GET /v1/admin/support/tickets/{id} — Ticket with its messages

Opening it marks the user's messages read for the team.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** all admin roles.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Ticket id; e.g. `tkt_1` |

**Response 200** — [AdminTicketView](#adminticketview)

```json
{
  "ticket": {
    "id": "tkt_8",
    "subject": "Coins not added",
    "category": "payment",
    "status": "open",
    "lastMessage": {
      "sender": "user",
      "text": "My coins did not arrive",
      "createdAt": "2026-12-11T06:30:00.000Z"
    },
    "unreadCount": 1,
    "createdAt": "2026-12-11T06:30:00.000Z",
    "lastMessageAt": "2026-12-11T06:30:00.000Z",
    "closedAt": null,
    "closedBy": null,
    "user": {
      "id": "usr_12",
      "displayName": "Asha",
      "status": "active",
      "isHost": false
    },
    "waitingForReply": true,
    "closedByAdmin": {
      "id": "adm_1",
      "name": "Riya",
      "email": "owner@example.com"
    }
  },
  "user": {
    "id": "usr_12",
    "displayName": "Asha",
    "avatarUrl": "",
    "countryIso": "IN",
    "dialCode": "91",
    "phone": "9876543210",
    "status": "active",
    "deletedAt": null,
    "erasedAt": null,
    "isVip": false,
    "vipExpiresAt": null,
    "hostVerification": "none",
    "availability": "offline",
    "coinBalance": 250,
    "earningsBalance": 0,
    "level": 3,
    "frame": null,
    "rating": 4.6,
    "ratingCount": 28,
    "popularityScore": 63.4,
    "isBoosted": false,
    "boost": 0,
    "hostApprovedAt": null,
    "createdAt": "2026-12-11T06:30:00.000Z"
  },
  "messages": [
    {
      "id": "tmsg_31",
      "sender": "user",
      "senderName": null,
      "text": "My coins did not arrive",
      "createdAt": "2026-12-11T06:30:00.000Z",
      "admin": {
        "id": "adm_1",
        "name": "Riya",
        "email": "owner@example.com"
      }
    }
  ],
  "hasOlder": false
}
```

**Errors:** `UNAUTHORIZED` (401), `NOT_FOUND` (404)

### POST /v1/admin/support/tickets/{id}/messages — Reply

The user sees it from "SJoy Support" (never the admin name): socket support.message, a push and a row in the notification list (support.reply). Replying to a closed ticket opens it again. `push` says whether the user's phone got the push, and if not, why.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** all admin roles.

**Rate limit:** 60 per minute per admin.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Ticket id; e.g. `tkt_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `text` | string | yes | 0-2000 characters; e.g. `Sorry! We are checking your payment.` |

```json
{
  "text": "Sorry! We are checking your payment."
}
```

**Response 200** — [AdminTicketReply](#adminticketreply)

```json
{
  "ticket": {
    "id": "tkt_8",
    "subject": "Coins not added",
    "category": "payment",
    "status": "open",
    "lastMessage": {
      "sender": "user",
      "text": "My coins did not arrive",
      "createdAt": "2026-12-11T06:30:00.000Z"
    },
    "unreadCount": 1,
    "createdAt": "2026-12-11T06:30:00.000Z",
    "lastMessageAt": "2026-12-11T06:30:00.000Z",
    "closedAt": null,
    "closedBy": null,
    "user": {
      "id": "usr_12",
      "displayName": "Asha",
      "status": "active",
      "isHost": false
    },
    "waitingForReply": true,
    "closedByAdmin": {
      "id": "adm_1",
      "name": "Riya",
      "email": "owner@example.com"
    }
  },
  "user": {
    "id": "usr_12",
    "displayName": "Asha",
    "avatarUrl": "",
    "countryIso": "IN",
    "dialCode": "91",
    "phone": "9876543210",
    "status": "active",
    "deletedAt": null,
    "erasedAt": null,
    "isVip": false,
    "vipExpiresAt": null,
    "hostVerification": "none",
    "availability": "offline",
    "coinBalance": 250,
    "earningsBalance": 0,
    "level": 3,
    "frame": null,
    "rating": 4.6,
    "ratingCount": 28,
    "popularityScore": 63.4,
    "isBoosted": false,
    "boost": 0,
    "hostApprovedAt": null,
    "createdAt": "2026-12-11T06:30:00.000Z"
  },
  "messages": [
    {
      "id": "tmsg_31",
      "sender": "user",
      "senderName": null,
      "text": "My coins did not arrive",
      "createdAt": "2026-12-11T06:30:00.000Z",
      "admin": {
        "id": "adm_1",
        "name": "Riya",
        "email": "owner@example.com"
      }
    }
  ],
  "hasOlder": false,
  "push": {
    "status": "sent",
    "devices": 1
  }
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `NOT_FOUND` (404), `TOO_MANY_REQUESTS` (429)

### POST /v1/admin/support/tickets/{id}/close — Close a ticket

The user gets support.ticket, a push and a list row (support.closed). They can still write in it, which opens it again. Audit: support.close.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** all admin roles.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Ticket id; e.g. `tkt_1` |

**Response 200** — [AdminTicketView](#adminticketview)

```json
{
  "ticket": {
    "id": "tkt_8",
    "subject": "Coins not added",
    "category": "payment",
    "status": "open",
    "lastMessage": {
      "sender": "user",
      "text": "My coins did not arrive",
      "createdAt": "2026-12-11T06:30:00.000Z"
    },
    "unreadCount": 1,
    "createdAt": "2026-12-11T06:30:00.000Z",
    "lastMessageAt": "2026-12-11T06:30:00.000Z",
    "closedAt": null,
    "closedBy": null,
    "user": {
      "id": "usr_12",
      "displayName": "Asha",
      "status": "active",
      "isHost": false
    },
    "waitingForReply": true,
    "closedByAdmin": {
      "id": "adm_1",
      "name": "Riya",
      "email": "owner@example.com"
    }
  },
  "user": {
    "id": "usr_12",
    "displayName": "Asha",
    "avatarUrl": "",
    "countryIso": "IN",
    "dialCode": "91",
    "phone": "9876543210",
    "status": "active",
    "deletedAt": null,
    "erasedAt": null,
    "isVip": false,
    "vipExpiresAt": null,
    "hostVerification": "none",
    "availability": "offline",
    "coinBalance": 250,
    "earningsBalance": 0,
    "level": 3,
    "frame": null,
    "rating": 4.6,
    "ratingCount": 28,
    "popularityScore": 63.4,
    "isBoosted": false,
    "boost": 0,
    "hostApprovedAt": null,
    "createdAt": "2026-12-11T06:30:00.000Z"
  },
  "messages": [
    {
      "id": "tmsg_31",
      "sender": "user",
      "senderName": null,
      "text": "My coins did not arrive",
      "createdAt": "2026-12-11T06:30:00.000Z",
      "admin": {
        "id": "adm_1",
        "name": "Riya",
        "email": "owner@example.com"
      }
    }
  ],
  "hasOlder": false
}
```

**Errors:** `UNAUTHORIZED` (401), `NOT_FOUND` (404), `INVALID_STATE` (409)

### POST /v1/admin/support/tickets/{id}/reopen — Reopen a ticket

The user gets support.ticket. Audit: support.reopen.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** all admin roles.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Ticket id; e.g. `tkt_1` |

**Response 200** — [AdminTicketView](#adminticketview)

```json
{
  "ticket": {
    "id": "tkt_8",
    "subject": "Coins not added",
    "category": "payment",
    "status": "open",
    "lastMessage": {
      "sender": "user",
      "text": "My coins did not arrive",
      "createdAt": "2026-12-11T06:30:00.000Z"
    },
    "unreadCount": 1,
    "createdAt": "2026-12-11T06:30:00.000Z",
    "lastMessageAt": "2026-12-11T06:30:00.000Z",
    "closedAt": null,
    "closedBy": null,
    "user": {
      "id": "usr_12",
      "displayName": "Asha",
      "status": "active",
      "isHost": false
    },
    "waitingForReply": true,
    "closedByAdmin": {
      "id": "adm_1",
      "name": "Riya",
      "email": "owner@example.com"
    }
  },
  "user": {
    "id": "usr_12",
    "displayName": "Asha",
    "avatarUrl": "",
    "countryIso": "IN",
    "dialCode": "91",
    "phone": "9876543210",
    "status": "active",
    "deletedAt": null,
    "erasedAt": null,
    "isVip": false,
    "vipExpiresAt": null,
    "hostVerification": "none",
    "availability": "offline",
    "coinBalance": 250,
    "earningsBalance": 0,
    "level": 3,
    "frame": null,
    "rating": 4.6,
    "ratingCount": 28,
    "popularityScore": 63.4,
    "isBoosted": false,
    "boost": 0,
    "hostApprovedAt": null,
    "createdAt": "2026-12-11T06:30:00.000Z"
  },
  "messages": [
    {
      "id": "tmsg_31",
      "sender": "user",
      "senderName": null,
      "text": "My coins did not arrive",
      "createdAt": "2026-12-11T06:30:00.000Z",
      "admin": {
        "id": "adm_1",
        "name": "Riya",
        "email": "owner@example.com"
      }
    }
  ],
  "hasOlder": false
}
```

**Errors:** `UNAUTHORIZED` (401), `NOT_FOUND` (404), `INVALID_STATE` (409)

## Admin: send notifications

### GET /v1/admin/notifications/audiences — Group sizes

How many active accounts each group has now, for the "Send to" choice. pushReady is false when the server has no working Firebase key (then nobody gets a push, only the list row).

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Support.

**Response 200**

```json
{
  "everyone": 1250,
  "hosts": 85,
  "users": 1165,
  "pushReady": true
}
```

**Errors:** `UNAUTHORIZED` (401), `FORBIDDEN` (403)

### GET /v1/admin/notifications — Sent notifications

Newest first.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Support.

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `page` | integer | no | Page number, from 1; 1 to ∞; default 1 |
| `limit` | integer | no | Rows per page, 1-100; 1 to 100; default 25 |

**Response 200**

```json
{
  "items": [
    {
      "id": "bc_3",
      "audience": "chosen",
      "title": "New gifts are here",
      "message": "Send the new Diwali gifts in voice rooms this week.",
      "status": "sent",
      "recipients": 2,
      "done": 2,
      "push": {
        "sent": 1,
        "off": 0,
        "noPhone": 1,
        "failed": 0
      },
      "admin": {
        "id": "adm_1",
        "name": "Riya",
        "email": "owner@example.com"
      },
      "createdAt": "2026-12-11T06:30:00.000Z",
      "finishedAt": "2026-12-19T10:00:02.000Z"
    }
  ],
  "page": 1,
  "limit": 25,
  "total": 134,
  "pages": 6
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403)

### POST /v1/admin/notifications — Send a notification

A subject and a message. Every account gets a row in its notification list (type announcement), the socket event notification.new and a push (Android channel general), following its push setting. The app shows the team as SJoy, never the admin name.

- **chosen**: userIds with 1 to 100 usr_ ids. Suspended and blocked accounts can be chosen; deleted ones cannot. Sent before the answer comes back (status sent, with the push counts).
- **hosts**, **users**, **everyone**: active accounts only. Needs confirm: true. Answers at once with status sending; the rest goes out in the background (GET /admin/notifications/{id} shows how far it got). Only one group notification is sent at a time (INVALID_STATE).

Audit: notification.send.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Support.

**Rate limit:** 30 per hour per admin.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `audience` | "chosen" \| "hosts" \| "users" \| "everyone" | yes |  |
| `userIds` | string[] | no | Only for chosen: 1 to 100 ids |
| `title` | string | yes | 0-100 characters; e.g. `New gifts are here` |
| `message` | string | yes | 0-500 characters; e.g. `Send the new Diwali gifts in voice rooms this week.` |
| `confirm` | boolean | no | Must be true for a group; e.g. `true` |

```json
{
  "audience": "chosen",
  "userIds": [
    "usr_12"
  ],
  "title": "New gifts are here",
  "message": "Send the new Diwali gifts in voice rooms this week.",
  "confirm": true
}
```

**Response 200** — [AdminBroadcastView](#adminbroadcastview)

```json
{
  "notification": {
    "id": "bc_3",
    "audience": "chosen",
    "title": "New gifts are here",
    "message": "Send the new Diwali gifts in voice rooms this week.",
    "status": "sent",
    "recipients": 2,
    "done": 2,
    "push": {
      "sent": 1,
      "off": 0,
      "noPhone": 1,
      "failed": 0
    },
    "admin": {
      "id": "adm_1",
      "name": "Riya",
      "email": "owner@example.com"
    },
    "createdAt": "2026-12-11T06:30:00.000Z",
    "finishedAt": "2026-12-19T10:00:02.000Z"
  },
  "users": [
    {
      "id": "usr_12",
      "displayName": "Asha",
      "avatarUrl": "",
      "countryIso": "IN",
      "dialCode": "91",
      "phone": "9876543210",
      "status": "active",
      "deletedAt": null,
      "erasedAt": null,
      "isVip": false,
      "vipExpiresAt": null,
      "hostVerification": "none",
      "availability": "offline",
      "coinBalance": 250,
      "earningsBalance": 0,
      "level": 3,
      "frame": null,
      "rating": 4.6,
      "ratingCount": 28,
      "popularityScore": 63.4,
      "isBoosted": false,
      "boost": 0,
      "hostApprovedAt": null,
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ]
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `INVALID_STATE` (409), `TOO_MANY_REQUESTS` (429)

### GET /v1/admin/notifications/{id} — A sent notification

With the chosen accounts. Ask again while status is sending to see the progress.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Support.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Notification id; e.g. `bc_1` |

**Response 200** — [AdminBroadcastView](#adminbroadcastview)

```json
{
  "notification": {
    "id": "bc_3",
    "audience": "chosen",
    "title": "New gifts are here",
    "message": "Send the new Diwali gifts in voice rooms this week.",
    "status": "sent",
    "recipients": 2,
    "done": 2,
    "push": {
      "sent": 1,
      "off": 0,
      "noPhone": 1,
      "failed": 0
    },
    "admin": {
      "id": "adm_1",
      "name": "Riya",
      "email": "owner@example.com"
    },
    "createdAt": "2026-12-11T06:30:00.000Z",
    "finishedAt": "2026-12-19T10:00:02.000Z"
  },
  "users": [
    {
      "id": "usr_12",
      "displayName": "Asha",
      "avatarUrl": "",
      "countryIso": "IN",
      "dialCode": "91",
      "phone": "9876543210",
      "status": "active",
      "deletedAt": null,
      "erasedAt": null,
      "isVip": false,
      "vipExpiresAt": null,
      "hostVerification": "none",
      "availability": "offline",
      "coinBalance": 250,
      "earningsBalance": 0,
      "level": 3,
      "frame": null,
      "rating": 4.6,
      "ratingCount": 28,
      "popularityScore": 63.4,
      "isBoosted": false,
      "boost": 0,
      "hostApprovedAt": null,
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ]
}
```

**Errors:** `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404)

## Admin: legal pages

### GET /v1/admin/pages — Legal pages

Terms & Conditions, Privacy Policy, Community Guidelines, Host Agreement and Delete account: the pages the app opens in a WebView.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** all admin roles.

**Response 200**

```json
{
  "items": [
    {
      "slug": "terms",
      "title": "Terms & Conditions",
      "url": "https://sjoybackend.cyberimpulses.com/pages/terms",
      "version": 1,
      "updatedAt": "2026-12-11T06:30:00.000Z",
      "acceptance": true
    }
  ]
}
```

**Errors:** `UNAUTHORIZED` (401)

### GET /v1/admin/pages/{slug} — One legal page (for the editor)

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** all admin roles.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `slug` | "terms" \| "privacy" \| "guidelines" \| "host-agreement" \| "delete-account" | yes |  |

**Response 200** — [AdminLegalPageDetail](#adminlegalpagedetail)

```json
{
  "slug": "terms",
  "title": "Terms & Conditions",
  "url": "https://sjoybackend.cyberimpulses.com/pages/terms",
  "version": 1,
  "updatedAt": "2026-12-11T06:30:00.000Z",
  "acceptance": true,
  "content": "## 1. Who can use SJoy\nYou must be **18 or older**.",
  "html": "<h2>1. Who can use SJoy</h2><p>You must be <strong>18 or older</strong>.</p>",
  "document": "<!DOCTYPE html><html lang=\"en\">...",
  "updatedBy": {
    "id": "adm_1",
    "name": "Riya",
    "email": "owner@example.com"
  }
}
```

**Errors:** `UNAUTHORIZED` (401), `NOT_FOUND` (404)

### PUT /v1/admin/pages/{slug} — Save a legal page

The text is Markdown: `## Heading`, `### Small heading`, `**bold**`, `*italic*`, `- list`, `1. list`, `[text](https://...)`, `---`. HTML is shown as text, never run. `{{supportEmail}}` becomes the support email from settings. The app sees the change at once. newVersion (terms and host-agreement only) raises the version: every user (or host) must accept the page again (mustAcceptTerms / mustAcceptAgreement). Leave it off for small fixes. Written to the audit log (page.update: title, version and text length before and after).

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin.

**Rate limit:** 30 per minute per admin.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `slug` | "terms" \| "privacy" \| "guidelines" \| "host-agreement" \| "delete-account" | yes |  |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `title` | string | yes | 2-120 characters; e.g. `Terms & Conditions` |
| `content` | string | yes | 20-100000 characters; e.g. `## 1. Who can use SJoy You must be **18 or older**.` |
| `newVersion` | boolean | no | Only for terms and host-agreement (VALIDATION on the others); e.g. `false` |

```json
{
  "title": "Terms & Conditions",
  "content": "## 1. Who can use SJoy\nYou must be **18 or older**.",
  "newVersion": false
}
```

**Response 200** — [AdminLegalPageDetail](#adminlegalpagedetail)

```json
{
  "slug": "terms",
  "title": "Terms & Conditions",
  "url": "https://sjoybackend.cyberimpulses.com/pages/terms",
  "version": 1,
  "updatedAt": "2026-12-11T06:30:00.000Z",
  "acceptance": true,
  "content": "## 1. Who can use SJoy\nYou must be **18 or older**.",
  "html": "<h2>1. Who can use SJoy</h2><p>You must be <strong>18 or older</strong>.</p>",
  "document": "<!DOCTYPE html><html lang=\"en\">...",
  "updatedBy": {
    "id": "adm_1",
    "name": "Riya",
    "email": "owner@example.com"
  }
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `TOO_MANY_REQUESTS` (429)

## Admin: live calls and rooms

### GET /v1/admin/live — Calls and voice rooms happening now

Ringing and active calls, live rooms (with listeners and gift coins) and how many people are in random match search.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** all admin roles.

**Response 200** — [AdminLive](#adminlive)

```json
{
  "calls": [
    {
      "id": "call_7",
      "type": "voice",
      "source": "direct",
      "status": "active",
      "endReason": null,
      "caller": {
        "id": "usr_12",
        "displayName": "Asha"
      },
      "callee": {
        "id": "usr_12",
        "displayName": "Asha"
      },
      "ratePerMinute": 6,
      "minutesCharged": 3,
      "coinsCharged": 18,
      "hostEarned": 7,
      "durationSeconds": 140,
      "createdAt": "2026-12-11T06:30:00.000Z",
      "startedAt": "2026-12-11T06:30:00.000Z",
      "endedAt": null
    }
  ],
  "rooms": [
    {
      "id": "room_3",
      "name": "Night talks",
      "status": "live",
      "isPaid": false,
      "host": {
        "id": "usr_12",
        "displayName": "Asha"
      },
      "notice": "Be kind",
      "listenerCount": 12,
      "durationSeconds": 1800,
      "createdAt": "2026-12-11T06:30:00.000Z",
      "endedAt": null,
      "giftCoins": 120
    }
  ],
  "matchSearching": 2,
  "roomEntryFeeCoins": 20,
  "at": "2026-12-11T06:30:00.000Z"
}
```

**Errors:** `UNAUTHORIZED` (401)

### POST /v1/admin/calls/{id}/end — End a call

An active call ends with endReason "admin" (both apps get call.ended); a ringing one is cancelled. Minutes already charged stay charged.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Moderator.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Call id; e.g. `call_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `reason` | string | yes | For the audit log; 3-300 characters; e.g. `Nudity reported during the call` |

```json
{
  "reason": "Nudity reported during the call"
}
```

**Response 200**

```json
{
  "call": {
    "id": "call_7",
    "type": "voice",
    "source": "direct",
    "status": "active",
    "endReason": null,
    "caller": {
      "id": "usr_12",
      "displayName": "Asha"
    },
    "callee": {
      "id": "usr_12",
      "displayName": "Asha"
    },
    "ratePerMinute": 6,
    "minutesCharged": 3,
    "coinsCharged": 18,
    "hostEarned": 7,
    "durationSeconds": 140,
    "createdAt": "2026-12-11T06:30:00.000Z",
    "startedAt": "2026-12-11T06:30:00.000Z",
    "endedAt": null
  }
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `INVALID_STATE` (409)

### POST /v1/admin/rooms/{id}/end — End a voice room

Everyone in it gets room.ended with reason "admin_closed". Entry fees are not refunded.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Moderator.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Room id; e.g. `room_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `reason` | string | yes | For the audit log; 3-300 characters; e.g. `Hate speech in the room` |

```json
{
  "reason": "Hate speech in the room"
}
```

**Response 200**

```json
{
  "room": {
    "id": "room_3",
    "name": "Night talks",
    "status": "live",
    "isPaid": false,
    "host": {
      "id": "usr_12",
      "displayName": "Asha"
    },
    "notice": "Be kind",
    "listenerCount": 12,
    "durationSeconds": 1800,
    "createdAt": "2026-12-11T06:30:00.000Z",
    "endedAt": null
  }
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `INVALID_STATE` (409)

### POST /v1/admin/rooms/{id}/entry — Make a live room free or paid

Paid rooms charge the one standard entry fee (roomEntryFeeCoins in settings, which must be set first). Only people who join after the change pay; nobody inside is charged or refunded. The room gets the socket event room.updated.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Moderator.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Room id; e.g. `room_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `isPaid` | boolean | yes | e.g. `true` |

```json
{
  "isPaid": true
}
```

**Response 200**

```json
{
  "room": {
    "id": "room_3",
    "name": "Night talks",
    "status": "live",
    "isPaid": false,
    "host": {
      "id": "usr_12",
      "displayName": "Asha"
    },
    "notice": "Be kind",
    "listenerCount": 12,
    "durationSeconds": 1800,
    "createdAt": "2026-12-11T06:30:00.000Z",
    "endedAt": null
  }
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `INVALID_STATE` (409)

### GET /v1/admin/rooms/{id}/messages — Room chat (moderation)

Newest first, deleted messages too (deletedAt). Also the room and who is muted in its chat. Works for ended rooms.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** all admin roles.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Room id; e.g. `room_1` |

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `type` | "text" \| "gift" \| "join" \| "system" | no |  |
| `page` | integer | no | Page number, from 1; 1 to ∞; default 1 |
| `limit` | integer | no | Rows per page, 1-100; 1 to 100; default 50 |

**Response 200**

```json
{
  "items": [
    {
      "id": "rmsg_51",
      "roomId": "room_3",
      "type": "text",
      "sender": {
        "id": "usr_12",
        "displayName": "Asha",
        "avatarUrl": "",
        "isVip": false,
        "level": 1,
        "frame": null
      },
      "text": "Hello everyone",
      "gift": {
        "id": "gft_1",
        "name": "Rose",
        "icon": "🌹",
        "animationUrl": null,
        "priceCoins": 10,
        "isActive": true,
        "sortOrder": 1,
        "sent": 130,
        "createdAt": "2026-12-11T06:30:00.000Z"
      },
      "count": 1,
      "recipient": {
        "id": "usr_5",
        "displayName": "Maya"
      },
      "createdAt": "2026-12-11T06:30:00.000Z",
      "deletedAt": null
    }
  ],
  "page": 1,
  "limit": 25,
  "total": 134,
  "pages": 6,
  "room": {
    "id": "room_3",
    "name": "Night talks",
    "status": "live",
    "isPaid": false,
    "host": {
      "id": "usr_12",
      "displayName": "Asha"
    },
    "notice": "Be kind",
    "listenerCount": 12,
    "durationSeconds": 1800,
    "createdAt": "2026-12-11T06:30:00.000Z",
    "endedAt": null
  },
  "mutedUsers": [
    {
      "user": {
        "id": "usr_12",
        "displayName": "Asha"
      },
      "admin": {
        "id": "adm_1",
        "name": "Riya"
      },
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ]
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `NOT_FOUND` (404)

### POST /v1/admin/rooms/{id}/messages/{messageId}/delete — Delete a room chat message

Everyone in the room gets room.message_deleted. Written to the audit log with the text.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Moderator.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Room id; e.g. `room_1` |
| `messageId` | string | yes | Room message id; e.g. `rmsg_1` |

**Response 200**

```json
{
  "ok": true,
  "messageId": "rmsg_51"
}
```

**Errors:** `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `INVALID_STATE` (409)

### POST /v1/admin/rooms/{id}/chat-mute — Mute or unmute someone in a room chat

A muted user gets CHAT_MUTED when sending in this room, and the socket event room.chat_muted. Written to the audit log.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin, Moderator.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Room id; e.g. `room_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `userId` | string | yes | e.g. `usr_12` |
| `muted` | boolean | yes | e.g. `true` |

```json
{
  "userId": "usr_12",
  "muted": true
}
```

**Response 200**

```json
{
  "ok": true,
  "mutedUsers": [
    {
      "user": {
        "id": "usr_12",
        "displayName": "Asha"
      },
      "admin": {
        "id": "adm_1",
        "name": "Riya"
      },
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ]
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `INVALID_STATE` (409)

## Admin: audit log

### GET /v1/admin/audit-logs — Audit log

Every admin action, newest first.

**Auth:** Admin session token from POST /admin/auth/login (`Authorization: Bearer sjadm_...`). Not the app token.

**Roles:** Super Admin.

**Query parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `action` | "auth.login" \| "auth.logout" \| "auth.password_change" \| "user.status" \| "user.vip" \| "user.frame" \| "host.approve" \| "host.reject" \| "host.boost" \| "media.approve" \| "media.reject" \| "kyc.document_view" \| "admin.create" \| "admin.update" \| "admin.password_reset" \| "admin.status" \| "payout.paid" \| "payout.reject" \| "payout.details_view" \| "settings.update" \| "package.create" \| "package.update" \| "gift.create" \| "gift.update" \| "banner.create" \| "banner.update" \| "banner.delete" \| "report.review" \| "report.chat_view" \| "call.end" \| "room.end" \| "room.entry" \| "room.message_delete" \| "room.chat_mute" \| "room.chat_unmute" \| "coins.adjust" \| "page.update" \| "support.close" \| "support.reopen" \| "notification.send" | no |  |
| `target` | string | no | Id of what was changed: usr_, kyc_, adm_, pay_, pkg_, gft_, rpt_, call_, room_ or tkt_; e.g. `usr_12` |
| `admin` | string | no | Who did it; e.g. `adm_1` |
| `page` | integer | no | Page number, from 1; 1 to ∞; default 1 |
| `limit` | integer | no | Rows per page, 1-100; 1 to 100; default 50 |

**Response 200**

```json
{
  "items": [
    {
      "id": "aud_51",
      "action": "user.status",
      "admin": {
        "id": "adm_1",
        "name": "Riya",
        "email": "owner@example.com"
      },
      "targetType": "user",
      "targetId": "usr_12",
      "details": {
        "before": {
          "status": "active"
        },
        "after": {
          "status": "suspended"
        },
        "reason": "Abusive messages"
      },
      "ip": "203.0.113.7",
      "createdAt": "2026-12-11T06:30:00.000Z"
    }
  ],
  "page": 1,
  "limit": 25,
  "total": 134,
  "pages": 6
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403)

## Dev only (testing stand-ins)

### POST /v1/dev/hosts/{id}/approve — Approve host application

**Auth:** Development server only. Header `x-dev-key`.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | User id; e.g. `usr_1` |

**Response 200** — [Verification](#verification)

```json
{
  "status": "pending",
  "age": 24,
  "fullName": "Maya Rao",
  "gender": "female",
  "rejectReason": null,
  "submittedAt": "2026-12-11T06:30:00.000Z",
  "reviewedAt": null,
  "agreementVersion": 1,
  "agreementAcceptedAt": "2026-12-11T06:30:00.000Z",
  "currentAgreementVersion": 1,
  "mustAcceptAgreement": false
}
```

**Errors:** `UNAUTHORIZED` (401), `NOT_FOUND` (404), `INVALID_STATE` (409)

### POST /v1/dev/hosts/{id}/reject — Reject host application

**Auth:** Development server only. Header `x-dev-key`.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | User id; e.g. `usr_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `reason` | string | no | e.g. `Document unclear` |

```json
{
  "reason": "Document unclear"
}
```

**Response 200** — [Verification](#verification)

```json
{
  "status": "pending",
  "age": 24,
  "fullName": "Maya Rao",
  "gender": "female",
  "rejectReason": null,
  "submittedAt": "2026-12-11T06:30:00.000Z",
  "reviewedAt": null,
  "agreementVersion": 1,
  "agreementAcceptedAt": "2026-12-11T06:30:00.000Z",
  "currentAgreementVersion": 1,
  "mustAcceptAgreement": false
}
```

**Errors:** `UNAUTHORIZED` (401), `NOT_FOUND` (404), `INVALID_STATE` (409)

### POST /v1/dev/payments/orders/{id}/mark-paid — Mark order paid (adds coins / VIP)

What the Razorpay webhook does, without paying. Works for Razorpay orders too. Safe to repeat.

**Auth:** Development server only. Header `x-dev-key`.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Order id; e.g. `ord_1` |

**Response 200** — [Order](#order)

```json
{
  "id": "ord_15",
  "purpose": "coins",
  "packageId": "pkg_2",
  "amountInr": 99,
  "coins": 250,
  "vipDays": null,
  "status": "pending",
  "provider": "razorpay",
  "providerPayload": {
    "razorpayKeyId": "rzp_test_AbCdEf123456",
    "razorpayOrderId": "order_NRx1y2z3",
    "amountPaise": 9900,
    "currency": "INR",
    "name": "SJoy",
    "description": "250 coins",
    "prefill": {
      "contact": "+919876543210",
      "email": ""
    },
    "notes": {
      "sjoyOrderId": "ord_42",
      "purpose": "coins",
      "userId": "usr_12"
    }
  },
  "createdAt": "2026-12-11T06:30:00.000Z",
  "paidAt": null
}
```

**Errors:** `UNAUTHORIZED` (401), `NOT_FOUND` (404)

### POST /v1/dev/payments/orders/{id}/mark-failed — Mark order failed

**Auth:** Development server only. Header `x-dev-key`.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Order id; e.g. `ord_1` |

**Response 200** — [Order](#order)

```json
{
  "id": "ord_15",
  "purpose": "coins",
  "packageId": "pkg_2",
  "amountInr": 99,
  "coins": 250,
  "vipDays": null,
  "status": "pending",
  "provider": "razorpay",
  "providerPayload": {
    "razorpayKeyId": "rzp_test_AbCdEf123456",
    "razorpayOrderId": "order_NRx1y2z3",
    "amountPaise": 9900,
    "currency": "INR",
    "name": "SJoy",
    "description": "250 coins",
    "prefill": {
      "contact": "+919876543210",
      "email": ""
    },
    "notes": {
      "sjoyOrderId": "ord_42",
      "purpose": "coins",
      "userId": "usr_12"
    }
  },
  "createdAt": "2026-12-11T06:30:00.000Z",
  "paidAt": null
}
```

**Errors:** `UNAUTHORIZED` (401), `NOT_FOUND` (404)

### POST /v1/dev/rooms/{id}/paid — Make a room paid / free

Paid needs roomEntryFeeCoins set (PATCH /dev/config).

**Auth:** Development server only. Header `x-dev-key`.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Room id; e.g. `room_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `isPaid` | boolean | yes | e.g. `true` |

```json
{
  "isPaid": true
}
```

**Response 200** — [Room](#room)

```json
{
  "id": "room_3",
  "name": "Night talk",
  "status": "live",
  "isPaid": false,
  "entryFee": 0,
  "listenerCount": 4,
  "listenerLimit": null,
  "vipSeats": 0,
  "notice": "Be kind, no spam",
  "seatCount": 15,
  "host": {
    "id": "usr_5",
    "displayName": "Maya",
    "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png",
    "isVip": false,
    "level": 3,
    "frame": null
  },
  "createdAt": "2026-12-18T10:00:00.000Z",
  "endedAt": null
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `NOT_FOUND` (404), `INVALID_STATE` (409)

### POST /v1/dev/payouts/{id}/paid — Mark payout paid

**Auth:** Development server only. Header `x-dev-key`.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Payout id; e.g. `pay_1` |

**Response 200** — [Payout](#payout)

```json
{
  "id": "pay_2",
  "coins": 500,
  "method": "upi",
  "status": "pending",
  "rejectReason": null,
  "createdAt": "2026-12-11T06:30:00.000Z"
}
```

**Errors:** `UNAUTHORIZED` (401), `NOT_FOUND` (404), `INVALID_STATE` (409)

### POST /v1/dev/payouts/{id}/reject — Reject payout (credits earnings back)

**Auth:** Development server only. Header `x-dev-key`.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Payout id; e.g. `pay_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `reason` | string | no | e.g. `Wrong UPI id` |

```json
{
  "reason": "Wrong UPI id"
}
```

**Response 200** — [Payout](#payout)

```json
{
  "id": "pay_2",
  "coins": 500,
  "method": "upi",
  "status": "pending",
  "rejectReason": null,
  "createdAt": "2026-12-11T06:30:00.000Z"
}
```

**Errors:** `UNAUTHORIZED` (401), `NOT_FOUND` (404), `INVALID_STATE` (409)

### POST /v1/dev/users/{id}/status — Suspend / block / reactivate a user

Suspend or block also ends their calls, room and match search, and disconnects their sockets.

**Auth:** Development server only. Header `x-dev-key`.

**Path parameters**

| Name | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | User id; e.g. `usr_1` |

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `status` | "active" \| "suspended" \| "blocked" | yes |  |

```json
{
  "status": "suspended"
}
```

**Response 200** — [Account](#account)

```json
{
  "id": "usr_12",
  "countryIso": "IN",
  "dialCode": "91",
  "phone": "9876543210",
  "displayName": "Asha",
  "bio": "Hello there",
  "avatarUrl": "https://sjoybackend.cyberimpulses.com/uploads/avatars/3f2a9c0d1e5b4a7c8d9e0f1a2b3c4d5e.jpg",
  "gender": "female",
  "ageConfirmed": true,
  "ageConfirmedAt": "2026-12-11T06:31:00.000Z",
  "status": "active",
  "isVip": false,
  "vipExpiresAt": null,
  "hostVerification": "none",
  "availability": "offline",
  "coinBalance": 250,
  "level": 3,
  "frame": null,
  "languages": [
    "Hindi"
  ],
  "termsAcceptedVersion": 1,
  "termsAcceptedAt": "2026-12-11T06:30:00.000Z",
  "mustAcceptTerms": false,
  "createdAt": "2026-12-11T06:30:00.000Z",
  "updatedAt": "2026-12-11T06:35:00.000Z"
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `NOT_FOUND` (404)

### POST /v1/dev/push/test — Send a test push

Sends a test notification (data.type test) to every logged-in device of the user, and adds it to their notification list. firebase false means the server has no Firebase key; pushEnabled false means the user turned push off (nothing sent); devices 0 means the app never called PUT /me/device for a live login. removed = dead tokens deleted.

**Auth:** Development server only. Header `x-dev-key`.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `userId` | string | yes | e.g. `usr_12` |
| `title` | string | no | 0-100 characters; e.g. `SJoy test` |
| `body` | string | no | 0-300 characters; e.g. `Push notifications work.` |

```json
{
  "userId": "usr_12",
  "title": "SJoy test",
  "body": "Push notifications work."
}
```

**Response 200**

```json
{
  "firebase": true,
  "pushEnabled": true,
  "devices": 1,
  "sent": 1,
  "failed": 0,
  "removed": 0,
  "notificationId": "ntf_41"
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401), `NOT_FOUND` (404)

### POST /v1/dev/jobs/sync-razorpay-orders — Run the Razorpay check

The job (every 5 minutes) that asks Razorpay about unpaid orders from the last 30 minutes. asOf runs it as if it were that time.

**Auth:** Development server only. Header `x-dev-key`.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `asOf` | string | no | e.g. `2027-01-02T00:00:00Z` |

```json
{
  "asOf": "2027-01-02T00:00:00Z"
}
```

**Response 200**

```json
{
  "paid": 1
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401)

### POST /v1/dev/jobs/close-empty-rooms — Run the empty-room clean-up

The job (every minute) that ends live rooms with no listener for 30 minutes. asOf runs it as if it were that time.

**Auth:** Development server only. Header `x-dev-key`.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `asOf` | string | no | e.g. `2027-01-02T00:00:00Z` |

```json
{
  "asOf": "2027-01-02T00:00:00Z"
}
```

**Response 200**

```json
{
  "closed": 1
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401)

### POST /v1/dev/jobs/ranking — Recalculate popularity and levels

The job (every 15 minutes) that updates every host's popularityScore and every account's level.

**Auth:** Development server only. Header `x-dev-key`.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `asOf` | string | no | e.g. `2027-01-02T00:00:00Z` |

```json
{
  "asOf": "2027-01-02T00:00:00Z"
}
```

**Response 200**

```json
{
  "hosts": 3,
  "levels": 2
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401)

### POST /v1/dev/jobs/cleanup-notifications — Run the notification clean-up

The hourly job that deletes notifications older than 90 days. asOf runs it as if it were that time.

**Auth:** Development server only. Header `x-dev-key`.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `asOf` | string | no | e.g. `2027-04-01T00:00:00Z` |

```json
{
  "asOf": "2027-04-01T00:00:00Z"
}
```

**Response 200**

```json
{
  "deleted": 12
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401)

### POST /v1/dev/jobs/expire-pending-orders — Run the unpaid-order clean-up

The hourly job that fails orders still pending after 24 hours. asOf runs it as if it were that time.

**Auth:** Development server only. Header `x-dev-key`.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `asOf` | string | no | e.g. `2027-01-02T00:00:00Z` |

```json
{
  "asOf": "2027-01-02T00:00:00Z"
}
```

**Response 200**

```json
{
  "expired": 1
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401)

### POST /v1/dev/jobs/erase-deleted-accounts — Run the 180-day erase of deleted accounts

The hourly job that erases what was kept of accounts deleted more than 180 days ago: phone number, chats and voice notes, KYC files and names, payout details, support tickets, blocks and old logins. asOf runs it as if it were that time, to test it without waiting.

**Auth:** Development server only. Header `x-dev-key`.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `asOf` | string | no | e.g. `2027-07-01T00:00:00Z` |

```json
{
  "asOf": "2027-07-01T00:00:00Z"
}
```

**Response 200**

```json
{
  "erased": 1
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401)

### PATCH /v1/dev/config — Change rates and settings

Send at least one field.

**Auth:** Development server only. Header `x-dev-key`.

**Body (JSON)**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `voiceCoinsPerMinute` | integer | no | 1 to ∞; e.g. `4` |
| `videoCoinsPerMinute` | integer | no | 1 to ∞; e.g. `6` |
| `hostSharePercent` | integer | no | 0 to 100; e.g. `40` |
| `vipName` | string | no | 1-30 characters; e.g. `VIP` |
| `vipPriceInr` | integer | no | 1 to ∞; e.g. `299` |
| `vipValidityDays` | integer | no | 1 to ∞; e.g. `30` |
| `vipBenefits` | string[] | no |  |
| `roomEntryFeeCoins` | integer \| null | no | 1 to ∞; e.g. `20` |
| `roomListenerLimit` | integer \| null | no | 2 to 10000; e.g. `50` |
| `roomVipSeats` | integer | no | 0 to 10000; e.g. `5` |
| `newHostDays` | integer | no | 1 to 90; e.g. `5` |
| `ratingMinCallSeconds` | integer | no | 0 to 3600; e.g. `60` |
| `hostMaxPhotos` | integer | no | 1 to 20; e.g. `10` |
| `coverVideoMaxSeconds` | integer | no | 5 to 60; e.g. `15` |
| `roomStageSeats` | integer | no | 1 to 30; e.g. `15` |

```json
{
  "voiceCoinsPerMinute": 4,
  "videoCoinsPerMinute": 6,
  "hostSharePercent": 40,
  "vipName": "VIP",
  "vipPriceInr": 299,
  "vipValidityDays": 30,
  "vipBenefits": [
    "VIP badge"
  ],
  "roomEntryFeeCoins": 20,
  "roomListenerLimit": 50,
  "roomVipSeats": 5,
  "newHostDays": 5,
  "ratingMinCallSeconds": 60,
  "hostMaxPhotos": 10,
  "coverVideoMaxSeconds": 15,
  "roomStageSeats": 15
}
```

**Response 200** — [Config](#config)

```json
{
  "voiceCoinsPerMinute": 4,
  "videoCoinsPerMinute": 6,
  "hostSharePercent": 40,
  "platformSharePercent": 60,
  "vipName": "VIP",
  "vipPriceInr": 299,
  "vipValidityDays": 30,
  "vipBenefits": [
    "VIP badge on your profile, in chat, and in voice rooms"
  ],
  "roomEntryFeeCoins": null,
  "roomListenerLimit": null,
  "roomVipSeats": 0,
  "termsUrl": "https://sjoybackend.cyberimpulses.com/pages/terms",
  "privacyUrl": "https://sjoybackend.cyberimpulses.com/pages/privacy",
  "guidelinesUrl": "https://sjoybackend.cyberimpulses.com/pages/guidelines",
  "hostAgreementUrl": "https://sjoybackend.cyberimpulses.com/pages/host-agreement",
  "deleteAccountUrl": "https://sjoybackend.cyberimpulses.com/pages/delete-account",
  "termsVersion": 1,
  "hostAgreementVersion": 1,
  "supportEmail": "support@example.com",
  "newHostDays": 5,
  "ratingMinCallSeconds": 60,
  "hostMaxPhotos": 10,
  "coverVideoMaxSeconds": 15,
  "roomStageSeats": 15,
  "banners": [
    {
      "id": "bnr_1",
      "title": "Get 20% extra coins",
      "subtitle": "Today only",
      "imageUrl": "https://sjoybackend.cyberimpulses.com/uploads/assets/4c5d6e.png",
      "action": "wallet"
    }
  ]
}
```

**Errors:** `VALIDATION` (400), `UNAUTHORIZED` (401)

## Schemas

### Error

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `error` | object | yes |  |
| `error.code` | "VALIDATION" \| "UNAUTHORIZED" \| "INVALID_CREDENTIALS" \| "OTP_INVALID" \| "OTP_EXPIRED" \| "INSUFFICIENT_COINS" \| "FORBIDDEN" \| "USER_BLOCKED" \| "HOST_NOT_APPROVED" \| "TERMS_NOT_ACCEPTED" \| "AGE_NOT_CONFIRMED" \| "PROFILE_INCOMPLETE" \| "ACCOUNT_SUSPENDED" \| "ACCOUNT_BLOCKED" \| "ACCOUNT_DELETED" \| "LINK_EXPIRED" \| "NOT_FOUND" \| "ALREADY_IN_CALL" \| "HOST_UNAVAILABLE" \| "ALREADY_PENDING" \| "ALREADY_APPROVED" \| "INVALID_STATE" \| "ROOM_ENDED" \| "ROOM_FULL" \| "VIP_SEATS_ONLY" \| "PAYOUT_PENDING" \| "OFFER_EXPIRED" \| "MEDIA_LIMIT" \| "VIDEO_TOO_LONG" \| "UNSUPPORTED_FORMAT" \| "ALREADY_RATED" \| "CALL_TOO_SHORT" \| "CHAT_MUTED" \| "MESSAGE_BLOCKED" \| "TOO_MANY_REQUESTS" \| "INTERNAL" \| "PAYMENT_PROVIDER_ERROR" \| "SMS_NOT_CONFIGURED" \| "VIDEO_PROCESSING_UNAVAILABLE" | yes |  |
| `error.message` | string | yes | e.g. `phone is required` |

### Ok

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `ok` | "true" | yes |  |

### Account

Your own account. Never shown to other users.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `usr_12` |
| `countryIso` | string | yes | e.g. `IN` |
| `dialCode` | string | yes | e.g. `91` |
| `phone` | string | yes | e.g. `9876543210` |
| `displayName` | string | yes | Empty string until set with PATCH /me; e.g. `Asha` |
| `bio` | string | yes | e.g. `Hello there` |
| `avatarUrl` | string | yes | Empty string when no photo; e.g. `https://sjoybackend.cyberimpulses.com/uploads/avatars/3f2a9c0d1e5b4a7c8d9e0f1a2b3c4d5e.jpg` |
| `gender` | "female" \| "male" \| "other" \| null | yes | Optional; null when not given. Set with PATCH /me |
| `ageConfirmed` | boolean | yes | e.g. `true` |
| `ageConfirmedAt` | string \| null | yes | When the 18+ confirmation was given; null until then; e.g. `2026-12-11T06:31:00.000Z` |
| `status` | "active" \| "suspended" \| "blocked" | yes |  |
| `isVip` | boolean | yes | e.g. `false` |
| `vipExpiresAt` | string \| null | yes |  |
| `hostVerification` | "none" \| "pending" \| "approved" \| "rejected" | yes |  |
| `availability` | "online" \| "offline" \| "busy" | yes | Hosts only. "busy" is set by the server during a call or a live room |
| `coinBalance` | integer | yes | e.g. `250` |
| `level` | integer | yes | From lifetime coins spent plus earned: level n needs 50 x n x n coins (1 = 50, 10 = 5,000, 30 = 45,000). Updated every 15 minutes; e.g. `3` |
| `frame` | "king" \| "queen" \| "vip" \| null | yes | Border around the picture: king or queen (given by SJoy), vip (given by SJoy, or any active VIP member), null = none. The app adds its own ring from level 30 |
| `languages` | string[] | yes | Languages the user speaks (PATCH /me); [] when not given. Shown on host cards |
| `termsAcceptedVersion` | integer \| null | yes | Version of the Terms & Conditions this account accepted; null for accounts from before the Terms existed; e.g. `1` |
| `termsAcceptedAt` | string \| null | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `mustAcceptTerms` | boolean | yes | true when SJoy published new Terms (or the account never accepted them): show the Terms (termsUrl in GET /config) with an "I agree" button that calls POST /me/terms-acceptance; e.g. `false` |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `updatedAt` | string | yes | e.g. `2026-12-11T06:35:00.000Z` |

### Peer

Another user as others see them (no phone, no balance). The "User" of rooms, chat and gifts.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `usr_5` |
| `displayName` | string | yes | e.g. `Maya` |
| `avatarUrl` | string | yes | e.g. `https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png` |
| `isVip` | boolean | yes | e.g. `false` |
| `level` | integer | yes | From lifetime coins spent plus earned: level n needs 50 x n x n coins (1 = 50, 10 = 5,000, 30 = 45,000). Updated every 15 minutes; e.g. `3` |
| `frame` | "king" \| "queen" \| "vip" \| null | yes | Border around the picture: king or queen (given by SJoy), vip (given by SJoy, or any active VIP member), null = none. The app adds its own ring from level 30 |

### BlockedUser

Someone you blocked (Peer fields plus when you blocked them). "Deleted user" when that account was deleted.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `usr_702` |
| `displayName` | string | yes | e.g. `Ria` |
| `avatarUrl` | string | yes | Empty string when no photo |
| `isVip` | boolean | yes | e.g. `false` |
| `blockedAt` | string | yes | e.g. `2026-12-18T10:00:00.000Z` |

### Notification

One row of the in-app notification list.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `ntf_41` |
| `type` | "call.missed" \| "host.approved" \| "host.rejected" \| "payout.paid" \| "payout.rejected" \| "wallet.credit" \| "vip" \| "account.status" \| "account.warning" \| "report.reviewed" \| "support.reply" \| "support.closed" \| "announcement" \| "media.rejected" \| "test" | yes | Same as the push data.type. Treat an unknown type as "open nothing" |
| `title` | string | yes | e.g. `Missed voice call` |
| `body` | string | yes | e.g. `Asha tried to call you` |
| `createdAt` | string | yes | e.g. `2026-12-18T10:05:00.000Z` |
| `readAt` | string \| null | yes | null = unread |
| `data` | object | yes | The same ids as the push data, all strings (see the push table). {} when there are none |

### UserSettings

Account settings, the same on all devices of the account.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `pushEnabled` | boolean | yes | false: no push to any device of this account (the list still fills). Account suspended/blocked/reactivated and warnings are always pushed. A host with push off hears no incoming call while the app is closed; e.g. `true` |
| `messagePreview` | boolean | yes | false: a chat message push says "New message" instead of the text (title is still the sender name); e.g. `true` |

### PeerWithAvailability

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `usr_5` |
| `displayName` | string | yes | e.g. `Maya` |
| `avatarUrl` | string | yes |  |
| `isVip` | boolean | yes | e.g. `false` |
| `level` | integer | yes | e.g. `0` |
| `frame` | "king" \| "queen" \| "vip" \| null | yes |  |
| `availability` | "online" \| "offline" \| "busy" | yes |  |

### HostItem

Call rates are the same for every host: show voiceCoinsPerMinute / videoCoinsPerMinute from GET /config.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `usr_5` |
| `displayName` | string | yes | e.g. `Maya` |
| `bio` | string | yes | e.g. `Let us talk music` |
| `avatarUrl` | string | yes |  |
| `gender` | "female" \| "male" \| "other" \| null | yes | Optional; null when the host did not give it |
| `age` | integer \| null | yes | The age the host gave in their host application, plus the full years since they applied; null when not known; e.g. `24` |
| `countryIso` | string | yes | Country of the phone number the host signed up with; e.g. `IN` |
| `availability` | "online" \| "busy" \| "offline" | yes |  |
| `isVip` | boolean | yes | e.g. `false` |
| `isHost` | boolean | yes | e.g. `true` |
| `isFavorite` | boolean | yes | You saved this host (heart). Change with POST / DELETE /hosts/{id}/favorite; e.g. `false` |
| `rating` | number \| null | yes | Average call rating, one decimal; null = no rating yet (show "New"); e.g. `4.6` |
| `ratingCount` | integer | yes | e.g. `28` |
| `hostApprovedAt` | string \| null | yes | When SJoy approved the host. The New tab: within newHostDays (GET /config); e.g. `2026-12-15T09:00:00.000Z` |
| `popularityScore` | number | yes | 0-100 (plus an admin boost up to 20), updated every 15 minutes from the last 30 days: rating 30, paid minutes 25, repeat callers 15, answered calls 15, gift coins 10, accept rate 5; e.g. `63.4` |
| `level` | integer | yes | e.g. `12` |
| `languages` | string[] | yes | [] when not given |
| `isBoosted` | boolean | yes | Pushed up by SJoy: comes first in For you and Popular; e.g. `false` |
| `frame` | "king" \| "queen" \| "vip" \| null | yes |  |
| `photos` | string[] | yes | Approved gallery photos in the host's order, at most hostMaxPhotos; [0] is the main photo. [] when none (use avatarUrl) |
| `coverVideoUrl` | string \| null | yes | Approved cover video (720p H.264 MP4, at most coverVideoMaxSeconds); null when none; e.g. `https://sjoybackend.cyberimpulses.com/uploads/host-media/5/9f8e7d.mp4` |
| `coverThumbUrl` | string \| null | yes | Poster frame of the cover video; null when none; e.g. `https://sjoybackend.cyberimpulses.com/uploads/host-media/5/9f8e7d.jpg` |

### HostProfile

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `usr_5` |
| `displayName` | string | yes | e.g. `Maya` |
| `bio` | string | yes | e.g. `Let us talk music` |
| `avatarUrl` | string | yes |  |
| `gender` | "female" \| "male" \| "other" \| null | yes | Optional; null when the host did not give it |
| `age` | integer \| null | yes | The age the host gave in their host application, plus the full years since they applied; null when not known; e.g. `24` |
| `countryIso` | string | yes | Country of the phone number the host signed up with; e.g. `IN` |
| `availability` | "online" \| "busy" \| "offline" | yes |  |
| `isVip` | boolean | yes | e.g. `false` |
| `isHost` | boolean | yes | e.g. `true` |
| `isFavorite` | boolean | yes | You saved this host (heart). Change with POST / DELETE /hosts/{id}/favorite; e.g. `false` |
| `rating` | number \| null | yes | Average call rating, one decimal; null = no rating yet (show "New"); e.g. `4.6` |
| `ratingCount` | integer | yes | e.g. `28` |
| `hostApprovedAt` | string \| null | yes | When SJoy approved the host. The New tab: within newHostDays (GET /config); e.g. `2026-12-15T09:00:00.000Z` |
| `popularityScore` | number | yes | 0-100 (plus an admin boost up to 20), updated every 15 minutes from the last 30 days: rating 30, paid minutes 25, repeat callers 15, answered calls 15, gift coins 10, accept rate 5; e.g. `63.4` |
| `level` | integer | yes | e.g. `12` |
| `languages` | string[] | yes | [] when not given |
| `isBoosted` | boolean | yes | Pushed up by SJoy: comes first in For you and Popular; e.g. `false` |
| `frame` | "king" \| "queen" \| "vip" \| null | yes |  |
| `photos` | string[] | yes | Approved gallery photos in the host's order, at most hostMaxPhotos; [0] is the main photo. [] when none (use avatarUrl) |
| `coverVideoUrl` | string \| null | yes | Approved cover video (720p H.264 MP4, at most coverVideoMaxSeconds); null when none; e.g. `https://sjoybackend.cyberimpulses.com/uploads/host-media/5/9f8e7d.mp4` |
| `coverThumbUrl` | string \| null | yes | Poster frame of the cover video; null when none; e.g. `https://sjoybackend.cyberimpulses.com/uploads/host-media/5/9f8e7d.jpg` |
| `totalCalls` | integer | yes | Answered calls of this host (including random matches); 0 for a new host; e.g. `120` |

### FavoriteState

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `ok` | "true" | yes |  |
| `isFavorite` | boolean | yes | e.g. `true` |

### Verification

Your latest host application. The ID documents are never sent back (they stay private).

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `status` | "none" \| "pending" \| "approved" \| "rejected" | yes |  |
| `age` | integer \| null | yes | e.g. `24` |
| `fullName` | string \| null | yes | e.g. `Maya Rao` |
| `gender` | "female" \| "male" \| "other" \| null | yes | null when not given |
| `rejectReason` | string \| null | yes | Only when status is rejected |
| `submittedAt` | string \| null | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `reviewedAt` | string \| null | yes | When an admin approved or rejected it |
| `agreementVersion` | integer \| null | yes | Version of the Host Agreement accepted (with the application, or later with POST /host/agreement-acceptance); e.g. `1` |
| `agreementAcceptedAt` | string \| null | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `currentAgreementVersion` | integer | yes | The Host Agreement version in force now; e.g. `1` |
| `mustAcceptAgreement` | boolean | yes | true when the application is pending or approved but the current Host Agreement is not accepted: show it (hostAgreementUrl in GET /config) and call POST /host/agreement-acceptance. Always false with status none or rejected (the next application form accepts it); e.g. `false` |

### Session

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `accessToken` | string | yes | JWT, valid 1 hour. Send as Authorization: Bearer <token>; e.g. `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...` |
| `refreshToken` | string | yes | Valid 30 days. Use POST /auth/refresh to get new tokens; e.g. `kq3V0y2s7...` |
| `isNewUser` | boolean | yes | true when this login created the account (go to profile setup); e.g. `true` |
| `account` | [Account](#account) | yes |  |

### Tokens

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `accessToken` | string | yes | e.g. `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...` |
| `refreshToken` | string | yes | e.g. `Zt8pQ1m4...` |

### LastMessage

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `type` | "text" \| "voice" | yes |  |
| `preview` | string | yes | Text cut at 100 characters, or "Voice note"; e.g. `See you at 8?` |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |

### Conversation

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `cnv_3` |
| `peer` | [PeerWithAvailability](#peerwithavailability) | yes |  |
| `lastMessage` | [LastMessage](#lastmessage) \| null | yes |  |
| `unreadCount` | integer | yes | e.g. `2` |

### Message

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `msg_41` |
| `senderId` | string | yes | e.g. `usr_12` |
| `type` | "text" \| "voice" | yes |  |
| `text` | string \| null | yes | Text messages only; e.g. `See you at 8?` |
| `voiceUrl` | string \| null | yes | Voice notes only. Signed link valid 24 hours; after that it returns 403 LINK_EXPIRED, so reload the messages |
| `durationSeconds` | integer \| null | yes | Voice notes only, 1-60 |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |

### Call

`peer` is the other person in the call.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `call_7` |
| `type` | "voice" \| "video" | yes |  |
| `status` | "ringing" \| "active" \| "ended" \| "rejected" \| "cancelled" \| "missed" | yes |  |
| `ratePerMinute` | integer | yes | Coins per minute, fixed when the call started; e.g. `4` |
| `callerId` | string | yes | e.g. `usr_12` |
| `calleeId` | string | yes | e.g. `usr_5` |
| `coinsCharged` | integer | yes | e.g. `8` |
| `peer` | [CallPeer](#callpeer) | yes |  |
| `durationSeconds` | integer | yes | e.g. `75` |
| `endReason` | "hangup" \| "rejected" \| "cancelled" \| "missed" \| "insufficient_coins" \| "admin" \| null | yes |  |
| `startedAt` | string \| null | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `endedAt` | string \| null | yes |  |
| `createdAt` | string | yes | e.g. `2026-12-11T06:29:52.000Z` |
| `hostEarnings` | integer | no | Only present when you are the host (callee); e.g. `3` |

### Rtc

Voice/video connection details (Agora). Join with `joinChannelWithUserAccount(token, channelId: channel, userAccount: uid)`. `uid` is a string user account, so every app in a channel joins with a user account, never an int uid. Before the token runs out (Agora `onTokenPrivilegeWillExpire`), call the same `/rtc` route again and pass the new token to `renewToken`.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `provider` | "agora" \| "pending" | yes | "agora" normally. "pending" (empty token, appId null) only on a server without Agora keys: then no audio/video. |
| `appId` | string \| null | yes | Agora App ID for RtcEngineContext(appId); not a secret; e.g. `0123456789abcdef0123456789abcdef` |
| `channel` | string | yes | Agora channel name; e.g. `call_7` |
| `token` | string | yes | Works only for this channel and this uid, until expiresAt; e.g. `007eJxTYJgVsS...` |
| `uid` | string | yes | Your Agora *user account* (a string): join with joinChannelWithUserAccount; e.g. `usr_12` |
| `expiresAt` | string | yes | 1 hour after the request; e.g. `2026-12-11T07:30:00.000Z` |

### CallWithRtc

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `call_7` |
| `type` | "voice" \| "video" | yes |  |
| `status` | "ringing" \| "active" \| "ended" \| "rejected" \| "cancelled" \| "missed" | yes |  |
| `ratePerMinute` | integer | yes | Coins per minute, fixed when the call started; e.g. `4` |
| `callerId` | string | yes | e.g. `usr_12` |
| `calleeId` | string | yes | e.g. `usr_5` |
| `coinsCharged` | integer | yes | e.g. `8` |
| `peer` | [CallPeer](#callpeer) | yes |  |
| `durationSeconds` | integer | yes | e.g. `75` |
| `endReason` | "hangup" \| "rejected" \| "cancelled" \| "missed" \| "insufficient_coins" \| "admin" \| null | yes |  |
| `startedAt` | string \| null | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `endedAt` | string \| null | yes |  |
| `createdAt` | string | yes | e.g. `2026-12-11T06:29:52.000Z` |
| `hostEarnings` | integer | no | Only present when you are the host (callee); e.g. `3` |
| `rtc` | [Rtc](#rtc) | yes |  |

### CallPeer

The other person in a call. When that is an approved host it also has the host fields of HostItem (photos and cover video in GET /calls and GET /calls/{id}).

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `usr_5` |
| `displayName` | string | yes | e.g. `Maya` |
| `avatarUrl` | string | yes | e.g. `https://sjoybackend.cyberimpulses.com/uploads/avatars/9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.png` |
| `isVip` | boolean | yes | e.g. `false` |
| `level` | integer | yes | From lifetime coins spent plus earned: level n needs 50 x n x n coins (1 = 50, 10 = 5,000, 30 = 45,000). Updated every 15 minutes; e.g. `3` |
| `frame` | "king" \| "queen" \| "vip" \| null | yes | Border around the picture: king or queen (given by SJoy), vip (given by SJoy, or any active VIP member), null = none. The app adds its own ring from level 30 |
| `rating` | number \| null | no | e.g. `4.6` |
| `ratingCount` | integer | no | e.g. `28` |
| `hostApprovedAt` | string \| null | no | e.g. `2026-12-15T09:00:00.000Z` |
| `popularityScore` | number | no | e.g. `63.4` |
| `languages` | string[] | no |  |
| `isBoosted` | boolean | no | e.g. `false` |
| `photos` | string[] | no |  |
| `coverVideoUrl` | string \| null | no |  |
| `coverThumbUrl` | string \| null | no |  |

### CallRating

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `ok` | "true" | yes |  |
| `stars` | integer | yes | e.g. `4` |
| `comment` | string \| null | yes | e.g. `Nice talk` |
| `hostRating` | number \| null | yes | The host's new average; e.g. `4.5` |
| `hostRatingCount` | integer | yes | e.g. `29` |

### Media

One of your gallery photos or your cover video (host).

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `med_7` |
| `kind` | "photo" \| "video" | yes |  |
| `url` | string | yes | Photo, or the transcoded 720p MP4 video; e.g. `https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg` |
| `thumbUrl` | string | yes | Video: the poster frame (JPEG). Photo: the photo itself; e.g. `https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg` |
| `status` | "pending" \| "approved" \| "rejected" | yes | Only approved items show to users |
| `rejectReason` | string \| null | yes | Why SJoy rejected it (also sent as a media.rejected push); null otherwise |
| `durationSeconds` | number \| null | yes | Videos: length in seconds (one decimal) |
| `createdAt` | string | yes | e.g. `2026-12-21T09:00:00.000Z` |

### RoomRtc

Voice room audio (Agora). Same rules as `Rtc`; use the live-broadcasting channel profile. Channel = the room id, uid = your user id string (joinChannelWithUserAccount). An audience token has no publish rights; Agora enforces that only when co-host authentication is turned on for the project, so the app must also keep the listener mic off.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `provider` | "agora" \| "pending" | yes |  |
| `appId` | string \| null | yes | e.g. `0123456789abcdef0123456789abcdef` |
| `channel` | string | yes | e.g. `room_3` |
| `token` | string | yes | e.g. `007eJxTYJgVsS...` |
| `uid` | string | yes | e.g. `usr_12` |
| `account` | string | yes | Same as uid: your Agora user account (your user id); e.g. `usr_12` |
| `role` | "host" \| "speaker" \| "audience" | yes | host = the room host and speaker = someone on a stage seat: join as broadcaster (publisher token, mic on unless the seat is muted). audience = other listeners: join as audience, never publish. After room.seats moves you on or off a seat, ask again and switch the client role. |
| `seat` | integer \| null | yes | Your stage seat number when role is speaker; otherwise null |
| `expiresAt` | string | yes | e.g. `2026-12-11T07:30:00.000Z` |

### MatchOffered

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `status` | "offered" | yes |  |
| `offerId` | string | yes | e.g. `off_9` |
| `host` | [HostItem](#hostitem) | yes | The full host card (photos, cover video, rating, level...). isFavorite is always false here |
| `ratePerMinute` | integer | yes | e.g. `6` |
| `expiresInSeconds` | integer | yes | e.g. `20` |

### MatchSearching

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `status` | "searching" | yes |  |

### MatchLeft

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `status` | "left" | yes |  |

### Room

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `room_3` |
| `name` | string | yes | e.g. `Night talk` |
| `status` | "live" \| "ended" | yes |  |
| `isPaid` | boolean | yes | e.g. `false` |
| `entryFee` | integer | yes | Coins charged on each join; 0 = free; e.g. `0` |
| `listenerCount` | integer | yes | e.g. `4` |
| `listenerLimit` | integer \| null | yes | Most listeners the room can hold; null = no limit |
| `vipSeats` | integer | yes | Of listenerLimit, the last seats only VIP members can take. Others can join while listenerCount < listenerLimit - vipSeats; e.g. `0` |
| `notice` | string \| null | yes | The host's pinned announcement (at most 200 characters); null when none; e.g. `Be kind, no spam` |
| `seatCount` | integer | yes | Stage seats, numbered 0 to seatCount - 1 (roomStageSeats in GET /config); e.g. `15` |
| `host` | [Peer](#peer) | yes |  |
| `createdAt` | string | yes | e.g. `2026-12-18T10:00:00.000Z` |
| `endedAt` | string \| null | yes | null while live |

### RoomDetail

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `room_3` |
| `name` | string | yes | e.g. `Night talk` |
| `status` | "live" \| "ended" | yes |  |
| `isPaid` | boolean | yes | e.g. `false` |
| `entryFee` | integer | yes | Coins charged on each join; 0 = free; e.g. `0` |
| `listenerCount` | integer | yes | e.g. `4` |
| `listenerLimit` | integer \| null | yes | Most listeners the room can hold; null = no limit |
| `vipSeats` | integer | yes | Of listenerLimit, the last seats only VIP members can take. Others can join while listenerCount < listenerLimit - vipSeats; e.g. `0` |
| `notice` | string \| null | yes | The host's pinned announcement (at most 200 characters); null when none; e.g. `Be kind, no spam` |
| `seatCount` | integer | yes | Stage seats, numbered 0 to seatCount - 1 (roomStageSeats in GET /config); e.g. `15` |
| `host` | [Peer](#peer) | yes |  |
| `createdAt` | string | yes | e.g. `2026-12-18T10:00:00.000Z` |
| `endedAt` | string \| null | yes | null while live |
| `hostGiftCoins` | integer | yes | Coins of gifts the host received in this room; e.g. `320` |
| `seats` | [Seat](#seat)[] | yes | All seatCount stage seats, in order |
| `seatRequests` | [SeatRequest](#seatrequest)[] | yes | Only for the room host: who asks for a seat, oldest first. [] for everyone else |
| `myRequest` | object \| null | yes | Your own waiting seat request; null when none (and always for the host) |
| `topGifters` | [TopGifter](#topgifter)[] | yes | The 3 biggest gift senders in this room, most coins first |
| `listeners` | [Peer](#peer)[] | yes | VIP members first, then in the order they joined |

### Seat

A stage seat. Someone on a seat speaks (POST /rooms/{id}/rtc gives role speaker).

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `index` | integer | yes | 0 to seatCount - 1; e.g. `0` |
| `user` | [Peer](#peer) \| null | yes | Who is on the seat; null when empty |
| `muted` | boolean | yes | The app keeps this speaker's mic off; e.g. `false` |
| `mutedByHost` | boolean | yes | Muted by the host: the speaker cannot unmute themselves; e.g. `false` |
| `locked` | boolean | yes | Locked by the host: nobody can take it (only empty seats are locked); e.g. `false` |
| `giftCoins` | integer | yes | Coins of gifts the person on the seat received in this room (only approved hosts can receive gifts); 0 when empty; e.g. `30` |

### SeatRequest

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `user` | [Peer](#peer) | yes |  |
| `seat` | integer \| null | yes | The seat asked for; null = any free seat; e.g. `3` |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |

### TopGifter

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `user` | [Peer](#peer) | yes |  |
| `coins` | integer | yes | e.g. `150` |

### SeatsResult

The stage after the change. Everyone in the room also gets room.seats when the seats changed.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `seats` | [Seat](#seat)[] | yes |  |
| `myRequest` | object \| null | no | Seat request and leave routes: your waiting request, or null |
| `seatRequests` | [SeatRequest](#seatrequest)[] | no | Host routes (approve, remove, lock): the waiting requests |

### RoomMessage

One entry of the room chat.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `rmsg_51` |
| `roomId` | string | yes | e.g. `room_3` |
| `type` | "text" \| "gift" \| "join" \| "system" | yes | Treat an unknown type like system |
| `sender` | [Peer](#peer) \| null | yes | Who wrote it, sent the gift or joined |
| `text` | string | yes | text and system entries; "" for gift and join. Blocked words show as ***; e.g. `Hello everyone` |
| `gift` | [Gift](#gift) \| null | yes | gift entries only |
| `count` | integer | yes | gift entries: how many of the gift (1-99); e.g. `1` |
| `recipient` | [Peer](#peer) \| null | yes | gift entries: who got it (the room host or a host on a seat) |
| `createdAt` | string | yes | e.g. `2026-12-21T10:00:00.000Z` |

### RoomJoined

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `room_3` |
| `name` | string | yes | e.g. `Night talk` |
| `status` | "live" \| "ended" | yes |  |
| `isPaid` | boolean | yes | e.g. `false` |
| `entryFee` | integer | yes | Coins charged on each join; 0 = free; e.g. `0` |
| `listenerCount` | integer | yes | e.g. `4` |
| `listenerLimit` | integer \| null | yes | Most listeners the room can hold; null = no limit |
| `vipSeats` | integer | yes | Of listenerLimit, the last seats only VIP members can take. Others can join while listenerCount < listenerLimit - vipSeats; e.g. `0` |
| `notice` | string \| null | yes | The host's pinned announcement (at most 200 characters); null when none; e.g. `Be kind, no spam` |
| `seatCount` | integer | yes | Stage seats, numbered 0 to seatCount - 1 (roomStageSeats in GET /config); e.g. `15` |
| `host` | [Peer](#peer) | yes |  |
| `createdAt` | string | yes | e.g. `2026-12-18T10:00:00.000Z` |
| `endedAt` | string \| null | yes | null while live |
| `hostGiftCoins` | integer | yes | Coins of gifts the host received in this room; e.g. `320` |
| `seats` | [Seat](#seat)[] | yes | All seatCount stage seats, in order |
| `seatRequests` | [SeatRequest](#seatrequest)[] | yes | Only for the room host: who asks for a seat, oldest first. [] for everyone else |
| `myRequest` | object \| null | yes | Your own waiting seat request; null when none (and always for the host) |
| `topGifters` | [TopGifter](#topgifter)[] | yes | The 3 biggest gift senders in this room, most coins first |
| `listeners` | [Peer](#peer)[] | yes | VIP members first, then in the order they joined |
| `coinsCharged` | integer | yes | Coins this request took: the entry fee, or 0 (free room, or you were already inside); e.g. `20` |
| `coinBalance` | integer | yes | Your coin balance after the join; e.g. `180` |

### Gift

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `gft_1` |
| `name` | string | yes | e.g. `Rose` |
| `icon` | string | yes | An emoji, or an image URL (starts with http): show it as an image then; e.g. `🌹` |
| `animationUrl` | string \| null | yes | A Lottie JSON file to play when this gift is sent; null when none |
| `priceCoins` | integer | yes | e.g. `10` |
| `fullScreen` | boolean | yes | true when the gift costs 99 coins or more, or has an animation: play it full screen (room.gift also says fullScreen for price x count); e.g. `false` |
| `isActive` | boolean | yes | Always true here: hidden gifts are not listed; e.g. `true` |

### GiftSent

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `gift` | [Gift](#gift) | yes |  |
| `count` | integer | yes | e.g. `1` |
| `coinsCharged` | integer | yes | priceCoins x count; e.g. `10` |
| `coinBalance` | integer | yes | e.g. `170` |
| `hostEarningsCredited` | integer | yes | The recipient's share (hostSharePercent of the coins, rounded); e.g. `4` |

### CoinPackage

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `pkg_2` |
| `coins` | integer | yes | e.g. `250` |
| `priceInr` | integer | yes | e.g. `99` |
| `isPopular` | boolean | yes | e.g. `true` |

### Order

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `ord_15` |
| `purpose` | "coins" \| "vip" | yes |  |
| `packageId` | string \| null | yes | The coin package; null for VIP orders; e.g. `pkg_2` |
| `amountInr` | integer | yes | e.g. `99` |
| `coins` | integer \| null | yes | null for VIP orders; e.g. `250` |
| `vipDays` | integer \| null | yes | Days of VIP this order adds; null for coin orders |
| `status` | "pending" \| "paid" \| "failed" | yes | failed also covers an order the user cancelled or nobody paid for within 24 hours. A payment confirmed later still turns it paid. |
| `provider` | "razorpay" \| "pending" | yes | razorpay: pay with Razorpay Checkout. pending: this server has no Razorpay keys (dev: use mark-paid) |
| `providerPayload` | [RazorpayCheckout](#razorpaycheckout) \| object | yes | Open Razorpay Checkout with this while status is pending. {} once the order is paid or failed, or when provider is pending |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `paidAt` | string \| null | yes | When the payment was confirmed; null until then |

### RazorpayCheckout

Pass these to razorpay_flutter `open()`. The key secret never leaves the server.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `razorpayKeyId` | string | yes | Checkout `key`. Test or live key, chosen by the server; e.g. `rzp_test_AbCdEf123456` |
| `razorpayOrderId` | string | yes | Checkout `order_id`; e.g. `order_NRx1y2z3` |
| `amountPaise` | integer | yes | Checkout `amount` (rupees x 100); e.g. `9900` |
| `currency` | string | yes | e.g. `INR` |
| `name` | string | yes | Checkout `name`; e.g. `SJoy` |
| `description` | string | yes | Checkout `description`; e.g. `250 coins` |
| `prefill` | object | yes |  |
| `prefill.contact` | string | yes | e.g. `+919876543210` |
| `prefill.email` | string | yes | Empty: SJoy has no email |
| `notes` | object | yes |  |
| `notes.sjoyOrderId` | string | yes | e.g. `ord_42` |
| `notes.purpose` | "coins" \| "vip" | yes |  |
| `notes.userId` | string | yes | e.g. `usr_12` |

### LedgerItem

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `led_30` |
| `type` | "purchase" \| "call_charge" \| "room_entry" \| "gift" \| "vip" \| "refund" \| "correction" | yes |  |
| `direction` | "credit" \| "debit" | yes |  |
| `coins` | integer | yes | One row per call that grows each billed minute; e.g. `8` |
| `title` | string | yes | e.g. `Voice call` |
| `status` | "pending" \| "success" \| "failed" | yes |  |
| `orderId` | string \| null | yes | purchase and vip rows: the order, to poll it again (e.g. after the app restarted); null for other rows; e.g. `ord_15` |
| `amountInr` | integer \| null | yes | purchase and vip rows: rupees paid (a vip row moves 0 coins); null for other rows |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |

### VipStatus

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `name` | string | yes | e.g. `VIP` |
| `priceInr` | integer | yes | e.g. `299` |
| `validityDays` | integer | yes | e.g. `30` |
| `benefits` | string[] | yes |  |
| `active` | boolean | yes | e.g. `false` |
| `expiresAt` | string \| null | yes |  |

### EarningItem

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `led_31` |
| `type` | "call_earn" \| "room_entry_earn" \| "gift_earn" | yes |  |
| `coins` | integer | yes | e.g. `2` |
| `title` | string | yes | e.g. `Voice call` |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |

### Payout

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `pay_2` |
| `coins` | integer | yes | e.g. `500` |
| `method` | "upi" \| "bank" | yes |  |
| `status` | "pending" \| "paid" \| "rejected" | yes |  |
| `rejectReason` | string \| null | yes |  |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |

### Config

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `voiceCoinsPerMinute` | integer | yes | Same for every host. Show it on host cards and before a call; e.g. `4` |
| `videoCoinsPerMinute` | integer | yes | Same for every host; e.g. `6` |
| `hostSharePercent` | integer | yes | e.g. `40` |
| `platformSharePercent` | integer | yes | e.g. `60` |
| `vipName` | string | yes | e.g. `VIP` |
| `vipPriceInr` | integer | yes | e.g. `299` |
| `vipValidityDays` | integer | yes | e.g. `30` |
| `vipBenefits` | string[] | yes |  |
| `roomEntryFeeCoins` | integer \| null | yes | Fee for rooms marked paid; null = no paid rooms |
| `roomListenerLimit` | integer \| null | yes | Most listeners one room can hold; null = no limit |
| `roomVipSeats` | integer | yes | Of those, the last seats only VIP members can take (VIP priority access); 0 without a limit; e.g. `0` |
| `termsUrl` | string | yes | Terms & Conditions web page (open in a WebView). Pages are written by SJoy in the admin panel; e.g. `https://sjoybackend.cyberimpulses.com/pages/terms` |
| `privacyUrl` | string | yes | Privacy Policy web page; e.g. `https://sjoybackend.cyberimpulses.com/pages/privacy` |
| `guidelinesUrl` | string | yes | Community Guidelines web page; e.g. `https://sjoybackend.cyberimpulses.com/pages/guidelines` |
| `hostAgreementUrl` | string | yes | Host Agreement web page (show it on the host application form); e.g. `https://sjoybackend.cyberimpulses.com/pages/host-agreement` |
| `deleteAccountUrl` | string | yes | How to delete an account and what happens to the data. Also the public link for the Play Store "account deletion" form; e.g. `https://sjoybackend.cyberimpulses.com/pages/delete-account` |
| `termsVersion` | integer | yes | Current Terms version. Account.mustAcceptTerms already compares it for you; e.g. `1` |
| `hostAgreementVersion` | integer | yes | Current Host Agreement version; e.g. `1` |
| `supportEmail` | string \| null | yes | Where users write for help by email; null until set. In the app, Help & Support (/support/tickets) is the main way; e.g. `support@example.com` |
| `newHostDays` | integer | yes | The New tab: hosts approved in the last this many days (GET /hosts?feed=new); e.g. `5` |
| `ratingMinCallSeconds` | integer | yes | Ask for a rating only after a call at least this long (POST /calls/{id}/rating); e.g. `60` |
| `hostMaxPhotos` | integer | yes | Most gallery photos a host can have (pending ones count); e.g. `10` |
| `coverVideoMaxSeconds` | integer | yes | Longest cover video; one second more is tolerated, longer gives VIDEO_TOO_LONG; e.g. `15` |
| `roomStageSeats` | integer | yes | Stage seats in every voice room; e.g. `15` |
| `banners` | [Banner](#banner)[] | yes | Home screen carousel, in order; [] when none |

### Banner

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `bnr_1` |
| `title` | string | yes | e.g. `Get 20% extra coins` |
| `subtitle` | string | yes | "" when none; e.g. `Today only` |
| `imageUrl` | string | yes | e.g. `https://sjoybackend.cyberimpulses.com/uploads/assets/4c5d6e.png` |
| `action` | string | yes | wallet, vip or match: open that screen. An https link: open it in the browser. "" (or anything else): do nothing; e.g. `wallet` |

### LegalPage

A page SJoy writes in the admin panel: terms, privacy, guidelines, host-agreement, delete-account.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `slug` | "terms" \| "privacy" \| "guidelines" \| "host-agreement" \| "delete-account" | yes |  |
| `title` | string | yes | e.g. `Terms & Conditions` |
| `url` | string | yes | The web page to open in a WebView (same as the *Url keys of GET /config); e.g. `https://sjoybackend.cyberimpulses.com/pages/terms` |
| `version` | integer | yes | Goes up only when SJoy asks everyone to accept the Terms / Host Agreement again; e.g. `1` |
| `updatedAt` | string | yes | Last change, also small fixes that keep the version; e.g. `2026-12-18T10:00:00.000Z` |

### SupportTicket

A Help & Support conversation with the SJoy team.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `tkt_8` |
| `subject` | string | yes | e.g. `Coins not added` |
| `category` | "account" \| "payment" \| "calls" \| "host" \| "safety" \| "other" | yes |  |
| `status` | "open" \| "closed" | yes |  |
| `lastMessage` | object \| null | yes | For the ticket list |
| `unreadCount` | integer | yes | Replies from SJoy Support you have not read (POST /support/tickets/{id}/read clears it); e.g. `1` |
| `createdAt` | string | yes | e.g. `2026-12-18T10:00:00.000Z` |
| `lastMessageAt` | string | yes | e.g. `2026-12-18T10:20:00.000Z` |
| `closedAt` | string \| null | yes | null while open |
| `closedBy` | "user" \| "admin" \| null | yes | Who closed it; null while open |

### SupportMessage

One message in a ticket. The team never shows a personal name.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `tmsg_31` |
| `sender` | "user" \| "admin" | yes | user = you, admin = the SJoy team |
| `senderName` | string \| null | yes | "SJoy Support" for the team; null for your own messages; e.g. `SJoy Support` |
| `text` | string | yes | e.g. `Sorry! We are checking your payment.` |
| `createdAt` | string | yes | e.g. `2026-12-18T10:20:00.000Z` |

### Admin

An admin panel account.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `adm_1` |
| `email` | string | yes | e.g. `owner@example.com` |
| `name` | string | yes | e.g. `Riya` |
| `role` | "super_admin" \| "finance" \| "moderator" \| "support" | yes |  |
| `roleLabel` | string | yes | e.g. `Super Admin` |
| `status` | "active" \| "disabled" | yes |  |
| `lastLoginAt` | string \| null | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |

### AdminRef

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `adm_1` |
| `name` | string | yes | e.g. `Riya` |
| `email` | string | yes | e.g. `owner@example.com` |

### AdminLogin

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `token` | string | yes | Send as Authorization: Bearer <token>; e.g. `sjadm_Qm9yZ2V0LW1lLW5vdC1hLXJlYWwtdG9rZW4` |
| `expiresAt` | string | yes | 12 hours after login. Also ends after 2 hours without a request; e.g. `2026-12-11T18:30:00.000Z` |
| `admin` | [Admin](#admin) | yes |  |
| `permissions` | "dashboard.view" \| "users.view" \| "users.status" \| "hosts.view" \| "hosts.review" \| "hosts.boost" \| "kyc.documents" \| "audit.view" \| "payouts.view" \| "payouts.manage" \| "payments.view" \| "settings.view" \| "settings.edit" \| "admins.manage" \| "reports.view" \| "reports.review" \| "live.view" \| "live.end" \| "coins.adjust" \| "vip.manage" \| "users.frame" \| "rooms.entry" \| "legal.view" \| "legal.edit" \| "support.view" \| "support.reply" \| "notifications.send"[] | yes |  |

### AdminMe

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `admin` | [Admin](#admin) | yes |  |
| `permissions` | "dashboard.view" \| "users.view" \| "users.status" \| "hosts.view" \| "hosts.review" \| "hosts.boost" \| "kyc.documents" \| "audit.view" \| "payouts.view" \| "payouts.manage" \| "payments.view" \| "settings.view" \| "settings.edit" \| "admins.manage" \| "reports.view" \| "reports.review" \| "live.view" \| "live.end" \| "coins.adjust" \| "vip.manage" \| "users.frame" \| "rooms.entry" \| "legal.view" \| "legal.edit" \| "support.view" \| "support.reply" \| "notifications.send"[] | yes | What this role may do; hide the rest in the panel |
| `session` | object | yes |  |
| `session.expiresAt` | string | yes | e.g. `2026-12-11T18:30:00.000Z` |
| `session.idleMinutes` | integer | yes | e.g. `120` |

### AdminUser

A user as the admin panel sees it: with phone number and balances.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `usr_12` |
| `displayName` | string | yes | e.g. `Asha` |
| `avatarUrl` | string | yes |  |
| `countryIso` | string | yes | e.g. `IN` |
| `dialCode` | string | yes | e.g. `91` |
| `phone` | string \| null | yes | For a deleted account, the number it had; null once it was removed, 180 days after the deletion; e.g. `9876543210` |
| `status` | "active" \| "suspended" \| "blocked" \| "deleted" | yes | deleted = the owner deleted the account in the app (cannot be changed) |
| `deletedAt` | string \| null | yes | When the owner deleted the account |
| `erasedAt` | string \| null | yes | When the data kept for 180 days after the deletion (number, chats, voice notes, KYC files, payout details, support tickets) was erased |
| `isVip` | boolean | yes | e.g. `false` |
| `vipExpiresAt` | string \| null | yes |  |
| `hostVerification` | "none" \| "pending" \| "approved" \| "rejected" | yes |  |
| `availability` | "online" \| "offline" \| "busy" | yes |  |
| `coinBalance` | integer | yes | e.g. `250` |
| `earningsBalance` | integer | yes | Host earnings not paid out yet (coins); e.g. `0` |
| `level` | integer | yes | From lifetime coins spent plus earned (updated every 15 minutes); e.g. `3` |
| `frame` | "king" \| "queen" \| "vip" \| null | yes | Frame given by an admin; null = none (a VIP member still shows the vip frame in the app) |
| `rating` | number \| null | yes | Hosts: average call rating; null = none yet; e.g. `4.6` |
| `ratingCount` | integer | yes | e.g. `28` |
| `popularityScore` | number | yes | Hosts: Popular / For you score, boost included; e.g. `63.4` |
| `isBoosted` | boolean | yes | Hosts: comes first in For you and Popular; e.g. `false` |
| `boost` | integer | yes | Hosts: added to the score, 0-20; e.g. `0` |
| `hostApprovedAt` | string \| null | yes | When the host was approved (the New tab) |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |

### AdminUserDetail

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `usr_12` |
| `displayName` | string | yes | e.g. `Asha` |
| `avatarUrl` | string | yes |  |
| `countryIso` | string | yes | e.g. `IN` |
| `dialCode` | string | yes | e.g. `91` |
| `phone` | string \| null | yes | For a deleted account, the number it had; null once it was removed, 180 days after the deletion; e.g. `9876543210` |
| `status` | "active" \| "suspended" \| "blocked" \| "deleted" | yes | deleted = the owner deleted the account in the app (cannot be changed) |
| `deletedAt` | string \| null | yes | When the owner deleted the account |
| `erasedAt` | string \| null | yes | When the data kept for 180 days after the deletion (number, chats, voice notes, KYC files, payout details, support tickets) was erased |
| `isVip` | boolean | yes | e.g. `false` |
| `vipExpiresAt` | string \| null | yes |  |
| `hostVerification` | "none" \| "pending" \| "approved" \| "rejected" | yes |  |
| `availability` | "online" \| "offline" \| "busy" | yes |  |
| `coinBalance` | integer | yes | e.g. `250` |
| `earningsBalance` | integer | yes | Host earnings not paid out yet (coins); e.g. `0` |
| `level` | integer | yes | From lifetime coins spent plus earned (updated every 15 minutes); e.g. `3` |
| `frame` | "king" \| "queen" \| "vip" \| null | yes | Frame given by an admin; null = none (a VIP member still shows the vip frame in the app) |
| `rating` | number \| null | yes | Hosts: average call rating; null = none yet; e.g. `4.6` |
| `ratingCount` | integer | yes | e.g. `28` |
| `popularityScore` | number | yes | Hosts: Popular / For you score, boost included; e.g. `63.4` |
| `isBoosted` | boolean | yes | Hosts: comes first in For you and Popular; e.g. `false` |
| `boost` | integer | yes | Hosts: added to the score, 0-20; e.g. `0` |
| `hostApprovedAt` | string \| null | yes | When the host was approved (the New tab) |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `bio` | string | yes | e.g. `Hello there` |
| `gender` | "female" \| "male" \| "other" \| null | yes | null when not given |
| `languages` | string[] | yes |  |
| `ageConfirmed` | boolean | yes | e.g. `true` |
| `ageConfirmedAt` | string \| null | yes | e.g. `2026-12-11T06:31:00.000Z` |
| `termsVersion` | integer \| null | yes | Terms & Conditions version this account accepted; null = never (account from before the Terms); e.g. `1` |
| `termsAcceptedAt` | string \| null | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `hostAgreementVersion` | integer \| null | yes | Host Agreement version accepted; null = never (not a host applicant) |
| `hostAgreementAcceptedAt` | string \| null | yes |  |
| `hostOnlinePref` | boolean | yes | e.g. `false` |
| `updatedAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |

### StatusChange

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `status` | "active" \| "suspended" \| "blocked" | yes |  |
| `reason` | string \| null | yes | e.g. `Abusive messages` |
| `admin` | [AdminRef](#adminref) \| null | yes |  |
| `at` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |

### AdminUserView

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `user` | [AdminUserDetail](#adminuserdetail) | yes |  |
| `stats` | object | yes |  |
| `stats.coinsPurchased` | integer | yes | e.g. `500` |
| `stats.coinsSpent` | integer | yes | e.g. `320` |
| `stats.amountPaidInr` | integer | yes | e.g. `198` |
| `stats.callsMade` | integer | yes | e.g. `14` |
| `stats.callsReceived` | integer | yes | e.g. `0` |
| `stats.reportsAgainst` | integer | yes | e.g. `1` |
| `stats.reportsFiled` | integer | yes | e.g. `0` |
| `lastStatusChange` | [StatusChange](#statuschange) \| null | yes |  |

### AdminLedgerItem

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `led_30` |
| `type` | "purchase" \| "call_charge" \| "room_entry" \| "gift" \| "vip" \| "refund" \| "correction" \| "call_earn" \| "room_entry_earn" \| "gift_earn" \| "payout" \| "payout_reversal" | yes |  |
| `direction` | "credit" \| "debit" | yes |  |
| `coins` | integer | yes | e.g. `250` |
| `title` | string | yes | e.g. `250 coins` |
| `status` | "pending" \| "success" \| "failed" | yes | Earnings rows are always success |
| `refType` | string | yes | order, call, room_join, gift_send, payout or adjustment; e.g. `order` |
| `refId` | string | yes | e.g. `ord_15` |
| `adjustment` | object \| null | yes | Coins added or removed by an admin (refType adjustment): why and who. Wallet ledger only. |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |

### AdminCall

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `call_7` |
| `type` | "voice" \| "video" | yes |  |
| `source` | "direct" \| "match" | yes |  |
| `status` | "ringing" \| "active" \| "ended" \| "rejected" \| "cancelled" \| "missed" | yes |  |
| `endReason` | "hangup" \| "rejected" \| "cancelled" \| "missed" \| "insufficient_coins" \| "admin" \| null | yes |  |
| `role` | "caller" \| "callee" | yes | This user's side of the call |
| `peer` | object | yes |  |
| `peer.id` | string | yes | e.g. `usr_12` |
| `peer.displayName` | string | yes | e.g. `Asha` |
| `ratePerMinute` | integer | yes | e.g. `4` |
| `hostSharePercent` | integer | yes | e.g. `40` |
| `minutesCharged` | integer | yes | e.g. `2` |
| `coinsCharged` | integer | yes | e.g. `8` |
| `hostEarned` | integer | yes | e.g. `4` |
| `platformEarned` | integer | yes | e.g. `4` |
| `durationSeconds` | integer | yes | e.g. `75` |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `startedAt` | string \| null | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `endedAt` | string \| null | yes | e.g. `2026-12-11T06:31:15.000Z` |

### AdminOrder

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `ord_15` |
| `purpose` | "coins" \| "vip" | yes |  |
| `packageId` | string \| null | yes | e.g. `pkg_2` |
| `amountInr` | integer | yes | e.g. `99` |
| `coins` | integer \| null | yes | e.g. `250` |
| `vipDays` | integer \| null | yes |  |
| `status` | "pending" \| "paid" \| "failed" | yes |  |
| `provider` | string | yes | e.g. `razorpay` |
| `providerOrderId` | string \| null | yes | e.g. `order_Nk2...` |
| `providerPaymentId` | string \| null | yes | e.g. `pay_Nk3...` |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `paidAt` | string \| null | yes | e.g. `2026-12-11T06:31:00.000Z` |

### AdminReport

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `rpt_4` |
| `reporter` | object | yes |  |
| `reporter.id` | string | yes | e.g. `usr_12` |
| `reporter.displayName` | string | yes | e.g. `Asha` |
| `targetType` | "user" \| "call" \| "room" \| "app" | yes | app: "Report a problem" from the app Settings (no person to act on: only dismiss) |
| `targetId` | string \| null | yes | null for app; e.g. `usr_5` |
| `target` | object \| null | yes |  |
| `subject` | object \| null | yes | Who the report is about: the user, the other side of the call, or the room host |
| `contextType` | "chat" \| "call" \| "room" \| "settings" | yes |  |
| `contextId` | string \| null | yes | null for settings; e.g. `cnv_3` |
| `reason` | string | yes | e.g. `Spam or scam` |
| `details` | string | yes |  |
| `status` | "open" \| "closed" | yes | closed after an admin review |
| `outcome` | "dismissed" \| "warned" \| "suspended" \| "blocked" \| null | yes |  |
| `adminNote` | string \| null | yes | Admin only |
| `reviewedBy` | [AdminRef](#adminref) \| null | yes |  |
| `reviewedAt` | string \| null | yes |  |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |

### AdminReportItem

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `rpt_4` |
| `reporter` | object | yes |  |
| `reporter.id` | string | yes | e.g. `usr_12` |
| `reporter.displayName` | string | yes | e.g. `Asha` |
| `targetType` | "user" \| "call" \| "room" \| "app" | yes | app: "Report a problem" from the app Settings (no person to act on: only dismiss) |
| `targetId` | string \| null | yes | null for app; e.g. `usr_5` |
| `target` | object \| null | yes |  |
| `subject` | object \| null | yes | Who the report is about: the user, the other side of the call, or the room host |
| `contextType` | "chat" \| "call" \| "room" \| "settings" | yes |  |
| `contextId` | string \| null | yes | null for settings; e.g. `cnv_3` |
| `reason` | string | yes | e.g. `Spam or scam` |
| `details` | string | yes |  |
| `status` | "open" \| "closed" | yes | closed after an admin review |
| `outcome` | "dismissed" \| "warned" \| "suspended" \| "blocked" \| null | yes |  |
| `adminNote` | string \| null | yes | Admin only |
| `reviewedBy` | [AdminRef](#adminref) \| null | yes |  |
| `reviewedAt` | string \| null | yes |  |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `subjectStatus` | "active" \| "suspended" \| "blocked" \| null | yes |  |
| `subjectOpenReports` | integer | yes | Open reports about the same person (this one included); e.g. `3` |

### ChatEvidenceMessage

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `msg_88` |
| `senderId` | string | yes | e.g. `usr_5` |
| `type` | "text" \| "voice" | yes |  |
| `text` | string \| null | yes | e.g. `send me your number` |
| `voiceUrl` | string \| null | yes | Signed link, valid 24 hours |
| `durationSeconds` | integer \| null | yes |  |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |

### AdminCallSummary

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `call_7` |
| `type` | "voice" \| "video" | yes |  |
| `source` | "direct" \| "match" | yes |  |
| `status` | "ringing" \| "active" \| "ended" \| "rejected" \| "cancelled" \| "missed" | yes |  |
| `endReason` | "hangup" \| "rejected" \| "cancelled" \| "missed" \| "insufficient_coins" \| "admin" \| null | yes |  |
| `caller` | object | yes |  |
| `caller.id` | string | yes | e.g. `usr_12` |
| `caller.displayName` | string | yes | e.g. `Asha` |
| `callee` | object | yes |  |
| `callee.id` | string | yes | e.g. `usr_12` |
| `callee.displayName` | string | yes | e.g. `Asha` |
| `ratePerMinute` | integer | yes | e.g. `6` |
| `minutesCharged` | integer | yes | e.g. `3` |
| `coinsCharged` | integer | yes | e.g. `18` |
| `hostEarned` | integer | yes | e.g. `7` |
| `durationSeconds` | integer | yes | 0 while ringing; e.g. `140` |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `startedAt` | string \| null | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `endedAt` | string \| null | yes |  |

### AdminRoom

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `room_3` |
| `name` | string | yes | e.g. `Night talks` |
| `status` | "live" \| "ended" | yes |  |
| `isPaid` | boolean | yes | e.g. `false` |
| `host` | object | yes |  |
| `host.id` | string | yes | e.g. `usr_12` |
| `host.displayName` | string | yes | e.g. `Asha` |
| `notice` | string \| null | yes | The host's pinned notice; e.g. `Be kind` |
| `listenerCount` | integer | yes | Inside right now; e.g. `12` |
| `durationSeconds` | integer | yes | e.g. `1800` |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `endedAt` | string \| null | yes |  |

### AdminReportDetail

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `report` | [AdminReport](#adminreport) | yes |  |
| `reporter` | [AdminUser](#adminuser) | yes |  |
| `subject` | [AdminUser](#adminuser) \| null | yes |  |
| `subjectStats` | object \| null | yes |  |
| `lastStatusChange` | [StatusChange](#statuschange) \| null | yes |  |
| `context` | object | yes | Where it happened |
| `context.type` | "chat" \| "call" \| "room" \| "settings" | yes |  |
| `context.id` | string \| null | yes | null for settings; e.g. `cnv_3` |
| `context.messages` | [ChatEvidenceMessage](#chatevidencemessage)[] \| null | yes | Chat only: the last 50 messages up to the report, oldest first. Null for roles that cannot read chats, or when the reporter is not in that chat. |
| `context.hasOlder` | boolean | yes | e.g. `false` |
| `context.call` | [AdminCallSummary](#admincallsummary) \| null | yes |  |
| `context.room` | [AdminRoom](#adminroom) \| null | yes |  |
| `context.note` | string \| null | yes | Why something is not shown |
| `otherReports` | [AdminReport](#adminreport)[] | yes | Up to 10 other reports about the same person, newest first |

### AdminLive

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `calls` | [AdminCallSummary](#admincallsummary)[] | yes | Ringing and active, oldest first (up to 200) |
| `rooms` | [AdminRoom](#adminroom) + object[] | yes |  |
| `matchSearching` | integer | yes | People in random match search; e.g. `2` |
| `roomEntryFeeCoins` | integer \| null | yes | What a paid room charges each new listener; null = not set, so rooms cannot be made paid; e.g. `20` |
| `at` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |

### CoinAdjustment

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | integer | yes | e.g. `3` |
| `direction` | "credit" \| "debit" | yes |  |
| `kind` | "refund" \| "correction" | yes |  |
| `coins` | integer | yes | e.g. `40` |
| `balanceAfter` | integer | yes | e.g. `140` |
| `reason` | string | yes | e.g. `Call dropped after 10 seconds` |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |

### HostApplicationSummary

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `kyc_3` |
| `status` | "pending" \| "approved" \| "rejected" | yes |  |
| `fullName` | string | yes | Name on the ID, from the application; e.g. `Maya Rao` |
| `age` | integer | yes | e.g. `24` |
| `rejectReason` | string \| null | yes |  |
| `submittedAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `reviewedAt` | string \| null | yes |  |

### HostApplication

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `kyc_3` |
| `status` | "pending" \| "approved" \| "rejected" | yes |  |
| `fullName` | string | yes | Name on the ID, from the application; e.g. `Maya Rao` |
| `age` | integer | yes | e.g. `24` |
| `rejectReason` | string \| null | yes |  |
| `submittedAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `reviewedAt` | string \| null | yes |  |
| `gender` | "female" \| "male" \| "other" \| null | yes | From the application; null when not given |
| `agreementVersion` | integer \| null | yes | Host Agreement version accepted with this application; null for applications from before the agreement; e.g. `1` |
| `agreementAcceptedAt` | string \| null | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `documents` | object[] \| null | yes | null when your role may not see ID documents; [] once they were erased (180 days after the account was deleted). Open one with GET /admin/hosts/{id}/kyc/{kycId}/{document} |

### HostQueueItem

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `usr_12` |
| `displayName` | string | yes | e.g. `Asha` |
| `avatarUrl` | string | yes |  |
| `countryIso` | string | yes | e.g. `IN` |
| `dialCode` | string | yes | e.g. `91` |
| `phone` | string \| null | yes | For a deleted account, the number it had; null once it was removed, 180 days after the deletion; e.g. `9876543210` |
| `status` | "active" \| "suspended" \| "blocked" \| "deleted" | yes | deleted = the owner deleted the account in the app (cannot be changed) |
| `deletedAt` | string \| null | yes | When the owner deleted the account |
| `erasedAt` | string \| null | yes | When the data kept for 180 days after the deletion (number, chats, voice notes, KYC files, payout details, support tickets) was erased |
| `isVip` | boolean | yes | e.g. `false` |
| `vipExpiresAt` | string \| null | yes |  |
| `hostVerification` | "none" \| "pending" \| "approved" \| "rejected" | yes |  |
| `availability` | "online" \| "offline" \| "busy" | yes |  |
| `coinBalance` | integer | yes | e.g. `250` |
| `earningsBalance` | integer | yes | Host earnings not paid out yet (coins); e.g. `0` |
| `level` | integer | yes | From lifetime coins spent plus earned (updated every 15 minutes); e.g. `3` |
| `frame` | "king" \| "queen" \| "vip" \| null | yes | Frame given by an admin; null = none (a VIP member still shows the vip frame in the app) |
| `rating` | number \| null | yes | Hosts: average call rating; null = none yet; e.g. `4.6` |
| `ratingCount` | integer | yes | e.g. `28` |
| `popularityScore` | number | yes | Hosts: Popular / For you score, boost included; e.g. `63.4` |
| `isBoosted` | boolean | yes | Hosts: comes first in For you and Popular; e.g. `false` |
| `boost` | integer | yes | Hosts: added to the score, 0-20; e.g. `0` |
| `hostApprovedAt` | string \| null | yes | When the host was approved (the New tab) |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `application` | [HostApplicationSummary](#hostapplicationsummary) | yes |  |

### HostDetail

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `user` | [AdminUserDetail](#adminuserdetail) | yes |  |
| `application` | [HostApplication](#hostapplication) | yes |  |
| `history` | [HostApplication](#hostapplication)[] | yes | Earlier applications, newest first |
| `stats` | object | yes |  |
| `stats.earningsBalance` | integer | yes | e.g. `120` |
| `stats.totalEarned` | integer | yes | e.g. `840` |
| `stats.earnedThisMonth` | integer | yes | e.g. `260` |
| `stats.callsAnswered` | integer | yes | e.g. `31` |
| `stats.minutesBilled` | integer | yes | e.g. `96` |
| `stats.roomsHosted` | integer | yes | e.g. `4` |
| `stats.giftsReceived` | integer | yes | e.g. `12` |
| `stats.payoutsPaid` | integer | yes | Coins paid out; e.g. `600` |
| `stats.payoutsPending` | integer | yes | Coins in pending payout requests; e.g. `0` |
| `media` | [AdminMedia](#adminmedia)[] | yes | Gallery photos and cover videos, every status |

### AdminMedia

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `med_7` |
| `kind` | "photo" \| "video" | yes |  |
| `url` | string | yes | e.g. `https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg` |
| `thumbUrl` | string | yes | Video: poster frame; e.g. `https://sjoybackend.cyberimpulses.com/uploads/host-media/5/1a2b3c.jpg` |
| `status` | "pending" \| "approved" \| "rejected" | yes |  |
| `rejectReason` | string \| null | yes |  |
| `durationSeconds` | number \| null | yes |  |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `reviewedAt` | string \| null | yes |  |
| `host` | object \| null | yes | null inside the host page |

### AdminBanner

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `bnr_1` |
| `title` | string | yes | e.g. `Get 20% extra coins` |
| `subtitle` | string | yes | e.g. `Today only` |
| `imageUrl` | string | yes | e.g. `https://sjoybackend.cyberimpulses.com/uploads/assets/4c5d6e.png` |
| `action` | string | yes | wallet, vip, match, an https link, or "" (nothing); e.g. `wallet` |
| `isActive` | boolean | yes | e.g. `true` |
| `sortOrder` | integer | yes | Lower first; e.g. `1` |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |

### AdminRoomMessage

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `rmsg_51` |
| `roomId` | string | yes | e.g. `room_3` |
| `type` | "text" \| "gift" \| "join" \| "system" | yes |  |
| `sender` | object \| null | yes |  |
| `text` | string | yes | e.g. `Hello everyone` |
| `gift` | [AdminGift](#admingift) \| null | yes | gift entries (app gift fields) |
| `count` | integer | yes | e.g. `1` |
| `recipient` | object \| null | yes |  |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `deletedAt` | string \| null | yes | When an admin deleted it; the app no longer shows it |

### DaySummary

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `date` | string | yes | Local day (REPORTING_UTC_OFFSET_MINUTES, IST by default); e.g. `2026-12-11` |
| `newUsers` | integer | yes | e.g. `12` |
| `revenueInr` | integer | yes | Paid orders (coins and VIP), by payment time; e.g. `1490` |
| `paidOrders` | integer | yes | e.g. `9` |
| `coinsPurchased` | integer | yes | e.g. `2250` |
| `coinsSpent` | integer | yes | Calls, room entries and gifts; e.g. `1880` |
| `hostEarnings` | integer | yes | e.g. `752` |
| `platformCoins` | integer | yes | coinsSpent minus hostEarnings; e.g. `1128` |
| `calls` | integer | yes | e.g. `40` |
| `callsConnected` | integer | yes | e.g. `26` |
| `callMinutes` | integer | yes | Billed minutes; e.g. `118` |

### PeriodTotals

DaySummary figures added up over the period

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `newUsers` | integer | yes | e.g. `12` |
| `revenueInr` | integer | yes | Paid orders (coins and VIP), by payment time; e.g. `1490` |
| `paidOrders` | integer | yes | e.g. `9` |
| `coinsPurchased` | integer | yes | e.g. `2250` |
| `coinsSpent` | integer | yes | Calls, room entries and gifts; e.g. `1880` |
| `hostEarnings` | integer | yes | e.g. `752` |
| `platformCoins` | integer | yes | coinsSpent minus hostEarnings; e.g. `1128` |
| `calls` | integer | yes | e.g. `40` |
| `callsConnected` | integer | yes | e.g. `26` |
| `callMinutes` | integer | yes | Billed minutes; e.g. `118` |

### Dashboard

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `generatedAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `days` | integer | yes | e.g. `7` |
| `utcOffsetMinutes` | integer | yes | e.g. `330` |
| `totals` | object | yes |  |
| `totals.users` | integer | yes | e.g. `1204` |
| `totals.hosts` | integer | yes | e.g. `45` |
| `totals.vipActive` | integer | yes | e.g. `31` |
| `totals.suspended` | integer | yes | e.g. `3` |
| `totals.blocked` | integer | yes | e.g. `1` |
| `live` | object | yes |  |
| `live.hostsOnline` | integer | yes | e.g. `12` |
| `live.hostsBusy` | integer | yes | e.g. `4` |
| `live.activeCalls` | integer | yes | e.g. `3` |
| `live.ringingCalls` | integer | yes | e.g. `1` |
| `live.liveRooms` | integer | yes | e.g. `2` |
| `live.roomListeners` | integer | yes | e.g. `25` |
| `live.matchSearching` | integer | yes | e.g. `2` |
| `pending` | object | yes |  |
| `pending.kyc` | integer | yes | e.g. `5` |
| `pending.payouts` | integer | yes | e.g. `2` |
| `pending.payoutCoins` | integer | yes | e.g. `900` |
| `pending.reports` | integer | yes | e.g. `7` |
| `today` | [DaySummary](#daysummary) | yes |  |
| `period` | [PeriodTotals](#periodtotals) | yes |  |
| `series` | [DaySummary](#daysummary)[] | yes | One row per day, oldest first, `days` rows |

### AuditEntry

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `aud_51` |
| `action` | "auth.login" \| "auth.logout" \| "auth.password_change" \| "user.status" \| "user.vip" \| "user.frame" \| "host.approve" \| "host.reject" \| "host.boost" \| "media.approve" \| "media.reject" \| "kyc.document_view" \| "admin.create" \| "admin.update" \| "admin.password_reset" \| "admin.status" \| "payout.paid" \| "payout.reject" \| "payout.details_view" \| "settings.update" \| "package.create" \| "package.update" \| "gift.create" \| "gift.update" \| "banner.create" \| "banner.update" \| "banner.delete" \| "report.review" \| "report.chat_view" \| "call.end" \| "room.end" \| "room.entry" \| "room.message_delete" \| "room.chat_mute" \| "room.chat_unmute" \| "coins.adjust" \| "page.update" \| "support.close" \| "support.reopen" \| "notification.send" | yes |  |
| `admin` | [AdminRef](#adminref) \| null | yes |  |
| `targetType` | "user" \| "admin" \| "verification" \| "payout" \| "package" \| "gift" \| "report" \| "call" \| "room" \| "ticket" \| "page" \| "broadcast" \| null | yes |  |
| `targetId` | string \| null | yes | null for page (the slug is in details.page); e.g. `usr_12` |
| `details` | object \| null | yes | Depends on the action, e.g. { before, after, reason } |
| `ip` | string | yes | e.g. `203.0.113.7` |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |

### AdminPayout

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `pay_9` |
| `coins` | integer | yes | e.g. `500` |
| `method` | "upi" \| "bank" | yes |  |
| `status` | "pending" \| "paid" \| "rejected" | yes |  |
| `rejectReason` | string \| null | yes | Shown to the host in the app |
| `reference` | string \| null | yes | Bank / UPI reference of the transfer, when paid from the panel; e.g. `UTR 4455 6677` |
| `paidAmountInr` | integer \| null | yes | Rupees sent, when paid from the panel; e.g. `250` |
| `processedBy` | [AdminRef](#adminref) \| null | yes |  |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `processedAt` | string \| null | yes | e.g. `2026-12-11T09:15:00.000Z` |

### AdminPayoutItem

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `pay_9` |
| `coins` | integer | yes | e.g. `500` |
| `method` | "upi" \| "bank" | yes |  |
| `status` | "pending" \| "paid" \| "rejected" | yes |  |
| `rejectReason` | string \| null | yes | Shown to the host in the app |
| `reference` | string \| null | yes | Bank / UPI reference of the transfer, when paid from the panel; e.g. `UTR 4455 6677` |
| `paidAmountInr` | integer \| null | yes | Rupees sent, when paid from the panel; e.g. `250` |
| `processedBy` | [AdminRef](#adminref) \| null | yes |  |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `processedAt` | string \| null | yes | e.g. `2026-12-11T09:15:00.000Z` |
| `host` | [AdminUser](#adminuser) | yes |  |

### AdminPayoutDetail

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `payout` | [AdminPayout](#adminpayout) | yes |  |
| `host` | [AdminUser](#adminuser) | yes |  |
| `details` | object \| null | yes | Where to send the money: { vpa } for UPI, { accountName, accountNumber, ifsc } for bank. null when your role may not see it (detailsHidden), it was erased (detailsErased) or it cannot be decrypted on this server. |
| `detailsHidden` | boolean | yes | true when your role may not see the details; e.g. `false` |
| `detailsErased` | boolean | yes | true when they were erased, 180 days after the host deleted the account; e.g. `false` |
| `history` | [AdminPayout](#adminpayout)[] | yes | The host's other payout requests, newest first (up to 10) |

### AdminPayment

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `ord_15` |
| `purpose` | "coins" \| "vip" | yes |  |
| `packageId` | string \| null | yes | e.g. `pkg_2` |
| `amountInr` | integer | yes | e.g. `99` |
| `coins` | integer \| null | yes | e.g. `250` |
| `vipDays` | integer \| null | yes |  |
| `status` | "pending" \| "paid" \| "failed" | yes |  |
| `provider` | string | yes | e.g. `razorpay` |
| `providerOrderId` | string \| null | yes | e.g. `order_Nk2...` |
| `providerPaymentId` | string \| null | yes | e.g. `pay_Nk3...` |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `paidAt` | string \| null | yes | e.g. `2026-12-11T06:31:00.000Z` |
| `user` | object | yes |  |
| `user.id` | string | yes | e.g. `usr_12` |
| `user.displayName` | string | yes | e.g. `Asha` |
| `user.avatarUrl` | string | yes |  |
| `user.dialCode` | string | yes | e.g. `91` |
| `user.phone` | string \| null | yes | Same rule as AdminUser.phone; e.g. `9876543210` |

### AdminSettings

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `settings` | object | yes |  |
| `settings.voiceCoinsPerMinute` | integer | yes | e.g. `4` |
| `settings.videoCoinsPerMinute` | integer | yes | e.g. `6` |
| `settings.hostSharePercent` | integer | yes | Host part of every call minute, room entry and gift; SJoy keeps the rest; e.g. `40` |
| `settings.vipName` | string | yes | e.g. `VIP` |
| `settings.vipPriceInr` | integer | yes | e.g. `299` |
| `settings.vipValidityDays` | integer | yes | e.g. `30` |
| `settings.vipBenefits` | string[] | yes |  |
| `settings.roomEntryFeeCoins` | integer \| null | yes | Fee to enter a paid room; null = paid rooms are free to enter; e.g. `20` |
| `settings.roomListenerLimit` | integer \| null | yes | Most listeners one room can hold; null = no limit; e.g. `50` |
| `settings.roomVipSeats` | integer | yes | Of those, the last seats only VIP members can take (VIP priority access); used only with a limit; e.g. `5` |
| `settings.supportEmail` | string \| null | yes | Shown on the legal pages (delete account, privacy) and in GET /config. Set it before launch; e.g. `support@example.com` |
| `settings.newHostDays` | integer | yes | The New tab: hosts approved in the last this many days; e.g. `5` |
| `settings.ratingMinCallSeconds` | integer | yes | Shorter calls cannot be rated; e.g. `60` |
| `settings.hostMaxPhotos` | integer | yes | e.g. `10` |
| `settings.coverVideoMaxSeconds` | integer | yes | e.g. `15` |
| `settings.roomStageSeats` | integer | yes | Stage seats in every voice room; e.g. `15` |
| `settings.chatBlockedWords` | string[] | yes | Hidden as *** in room chat and room notices (whole words, any case) |
| `updatedAt` | string \| null | yes | Last change to any setting; null = all defaults; e.g. `2026-12-11T09:15:00.000Z` |

### AdminCoinPackage

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `pkg_2` |
| `coins` | integer | yes | e.g. `250` |
| `priceInr` | integer | yes | e.g. `99` |
| `isPopular` | boolean | yes | e.g. `true` |
| `isActive` | boolean | yes | false = hidden from the app; e.g. `true` |
| `sortOrder` | integer | yes | Lower first; e.g. `2` |
| `sold` | integer | yes | Paid orders of this package; e.g. `41` |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |

### AdminGift

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `gft_1` |
| `name` | string | yes | e.g. `Rose` |
| `icon` | string | yes | An emoji or an image URL; e.g. `🌹` |
| `animationUrl` | string \| null | yes | Lottie JSON played when the gift is sent |
| `priceCoins` | integer | yes | e.g. `10` |
| `isActive` | boolean | yes | false = hidden from the app; e.g. `true` |
| `sortOrder` | integer | yes | Lower first; e.g. `1` |
| `sent` | integer | yes | Times sent; e.g. `130` |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |

### AdminAccount

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `adm_1` |
| `email` | string | yes | e.g. `owner@example.com` |
| `name` | string | yes | e.g. `Riya` |
| `role` | "super_admin" \| "finance" \| "moderator" \| "support" | yes |  |
| `roleLabel` | string | yes | e.g. `Super Admin` |
| `status` | "active" \| "disabled" | yes |  |
| `lastLoginAt` | string \| null | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `lockedUntil` | string \| null | yes | Locked after 5 wrong passwords until then; a password reset unlocks |

### AdminLegalPage

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `slug` | "terms" \| "privacy" \| "guidelines" \| "host-agreement" \| "delete-account" | yes |  |
| `title` | string | yes | e.g. `Terms & Conditions` |
| `url` | string | yes | The public web page the app opens; e.g. `https://sjoybackend.cyberimpulses.com/pages/terms` |
| `version` | integer | yes | e.g. `1` |
| `updatedAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `acceptance` | boolean | yes | true for terms and host-agreement: users accept them, and a new version asks them again; e.g. `true` |

### AdminLegalPageDetail

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `slug` | "terms" \| "privacy" \| "guidelines" \| "host-agreement" \| "delete-account" | yes |  |
| `title` | string | yes | e.g. `Terms & Conditions` |
| `url` | string | yes | The public web page the app opens; e.g. `https://sjoybackend.cyberimpulses.com/pages/terms` |
| `version` | integer | yes | e.g. `1` |
| `updatedAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `acceptance` | boolean | yes | true for terms and host-agreement: users accept them, and a new version asks them again; e.g. `true` |
| `content` | string | yes | The text in Markdown (the editor shows this); e.g. `## 1. Who can use SJoy You must be **18 or older**.` |
| `html` | string | yes | The page body as the app shows it; e.g. `<h2>1. Who can use SJoy</h2><p>You must be <strong>18 or older</strong>.</p>` |
| `document` | string | yes | The whole web page, for a preview (iframe srcdoc); e.g. `<!DOCTYPE html><html lang="en">...` |
| `updatedBy` | [AdminRef](#adminref) \| null | yes | Who saved it last; null = the starting text |

### AdminTicket

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `tkt_8` |
| `subject` | string | yes | e.g. `Coins not added` |
| `category` | "account" \| "payment" \| "calls" \| "host" \| "safety" \| "other" | yes |  |
| `status` | "open" \| "closed" | yes |  |
| `lastMessage` | object \| null | yes |  |
| `unreadCount` | integer | yes | Messages from the user the team has not opened yet; e.g. `1` |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `lastMessageAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `closedAt` | string \| null | yes |  |
| `closedBy` | "user" \| "admin" \| null | yes |  |
| `user` | object | yes |  |
| `user.id` | string | yes | e.g. `usr_12` |
| `user.displayName` | string | yes | e.g. `Asha` |
| `user.status` | "active" \| "suspended" \| "blocked" \| "deleted" \| null | yes |  |
| `user.isHost` | boolean | yes | e.g. `false` |
| `waitingForReply` | boolean | yes | Open, and the user wrote last: the team owes a reply; e.g. `true` |
| `closedByAdmin` | [AdminRef](#adminref) \| null | yes | When an admin closed it |

### AdminTicketMessage

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `tmsg_31` |
| `sender` | "user" \| "admin" | yes |  |
| `senderName` | string \| null | yes | "SJoy Support" for team replies (what the user sees) |
| `text` | string | yes | e.g. `My coins did not arrive` |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `admin` | [AdminRef](#adminref) \| null | yes | Which admin wrote a team reply; null for the user |

### AdminTicketView

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `ticket` | [AdminTicket](#adminticket) | yes |  |
| `user` | [AdminUser](#adminuser) \| null | yes | The user, with phone and balances |
| `messages` | [AdminTicketMessage](#adminticketmessage)[] | yes | The last 200 messages, oldest first |
| `hasOlder` | boolean | yes | true when the ticket has more than 200 messages; e.g. `false` |

### AdminTicketReply

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `ticket` | [AdminTicket](#adminticket) | yes |  |
| `user` | [AdminUser](#adminuser) \| null | yes | The user, with phone and balances |
| `messages` | [AdminTicketMessage](#adminticketmessage)[] | yes | The last 200 messages, oldest first |
| `hasOlder` | boolean | yes | true when the ticket has more than 200 messages; e.g. `false` |
| `push` | object | yes |  |
| `push.status` | "sent" \| "no_device" \| "push_off" \| "not_configured" \| "failed" \| "pending" | yes | sent: Firebase took it for the user's phone. no_device: no logged-in phone has saved its token (PUT /me/device). push_off: the user turned notifications off. not_configured: the server has no Firebase key. failed: Firebase refused the token. pending: no answer from Firebase within 5 s. The reply is saved and in the notification list in every case. |
| `push.devices` | integer | yes | Phones it was sent to (sent), or tried (failed, not_configured); otherwise 0; e.g. `1` |

### AdminBroadcast

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | e.g. `bc_3` |
| `audience` | "chosen" \| "hosts" \| "users" \| "everyone" | yes | chosen: the accounts the admin picked. hosts: approved hosts. users: accounts that are not hosts. everyone: both. Groups are active accounts only |
| `title` | string | yes | e.g. `New gifts are here` |
| `message` | string | yes | e.g. `Send the new Diwali gifts in voice rooms this week.` |
| `status` | "sending" \| "sent" | yes | A group is sent in batches in the background: sending until every account has it |
| `recipients` | integer | yes | Accounts it is for; e.g. `2` |
| `done` | integer | yes | Accounts that have it in their notification list so far; e.g. `2` |
| `push` | object | yes | Counts accounts, not phones. Every account still has it in the notification list |
| `push.sent` | integer | yes | At least one of their phones got the push; e.g. `1` |
| `push.off` | integer | yes | Turned notifications off in the app; e.g. `0` |
| `push.noPhone` | integer | yes | No logged-in phone has saved its push token; e.g. `1` |
| `push.failed` | integer | yes | Firebase refused their phones, or the server has no Firebase key; e.g. `0` |
| `admin` | [AdminRef](#adminref) \| null | yes | Who sent it |
| `createdAt` | string | yes | e.g. `2026-12-11T06:30:00.000Z` |
| `finishedAt` | string \| null | yes | null while sending; e.g. `2026-12-19T10:00:02.000Z` |

### AdminBroadcastView

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `notification` | [AdminBroadcast](#adminbroadcast) | yes |  |
| `users` | [AdminUser](#adminuser)[] | yes | The chosen accounts (audience chosen); [] for a group |

### AdminAccountWithPassword

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `admin` | [AdminAccount](#adminaccount) | yes |  |
| `password` | string | yes | Shown only in this response. Give it to the admin privately; e.g. `xY3kP9qLm2Rt8vWz` |
