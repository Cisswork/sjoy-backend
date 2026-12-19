# SJoy: legal pages, Terms / Host Agreement acceptance, Help & Support, account deletion

**For:** the Flutter team (sections 1–6), admins and the person deploying (sections 7–9)
**Date:** 18 Dec 2026
**Applies to:** sjoy-backend (two database migrations), admin panel (new pages: Legal pages, Help & support)

Everything below is built and tested (app smoke test 426/426, admin smoke test 399/399). Field details are also in `API-app.md` and in Swagger at `/docs`.

---

## 1. What changes for the current app build (read first)

Two requests now need a new field. A build without them stops working at these two points as soon as the backend is deployed:

| Request | New field | Without it |
| --- | --- | --- |
| `POST /auth/otp/verify` for a **new** number | `"acceptTerms": true` | `400 TERMS_NOT_ACCEPTED`: new users cannot sign up. Existing users still log in. |
| `POST /host/verification` (host application form) | `agreementAccepted=true` (form field) | `400 VALIDATION` "Please accept the Host Agreement to apply" |

Ship the app update together with the backend, or deploy the backend first and accept that sign-up and host applications fail until the app update is out.

---

## 2. Legal pages (WebView)

SJoy writes five pages in the admin panel. The app opens them in a WebView. They are plain HTML pages (light and dark mode, no login, no scripts), so they open in any WebView or browser.

`GET /v1/config` now has the links and the versions to accept:

```json
{
  "termsUrl": "https://sjoybackend.cyberimpulses.com/pages/terms",
  "privacyUrl": "https://sjoybackend.cyberimpulses.com/pages/privacy",
  "guidelinesUrl": "https://sjoybackend.cyberimpulses.com/pages/guidelines",
  "hostAgreementUrl": "https://sjoybackend.cyberimpulses.com/pages/host-agreement",
  "deleteAccountUrl": "https://sjoybackend.cyberimpulses.com/pages/delete-account",
  "termsVersion": 1,
  "hostAgreementVersion": 1,
  "supportEmail": "support@example.com"
}
```

Changes to existing keys: `termsUrl`, `privacyUrl` and `guidelinesUrl` used to be `null` until an admin set them. Now they are **never null**: they always point at the hosted pages. `supportEmail` can still be `null`.

| Screen | Show |
| --- | --- |
| Login | Checkbox "I agree to the [Terms & Conditions] and [Privacy Policy]" (links: `termsUrl`, `privacyUrl`) |
| Settings → Legal / About | Terms, Privacy Policy, Community Guidelines (`guidelinesUrl`) |
| Report screen (optional) | A "Community Guidelines" link |
| Host application form | Checkbox "I agree to the [Host Agreement]" (`hostAgreementUrl`) |
| Settings → Delete account | Link "What happens to my data" (`deleteAccountUrl`), next to the existing `DELETE /me` button |

For a native screen instead of a WebView: `GET /v1/pages` lists the pages, and `GET /v1/pages/{slug}` returns `{ slug, title, url, version, updatedAt, html }`, where `html` is the page body (headings, paragraphs, lists, links). Slugs: `terms`, `privacy`, `guidelines`, `host-agreement`, `delete-account`. A WebView with the `url` is simpler.

---

## 3. Terms at sign-up

### Login screen

1. Show the checkbox (section 2), unticked.
2. Send its value with the code:

```http
POST /v1/auth/otp/verify
{ "countryIso": "IN", "dialCode": "91", "phone": "9876543210", "code": "123456", "acceptTerms": true }
```

| Case | Result |
| --- | --- |
| New number, `acceptTerms: true` | Account created. It stores the Terms version and the time. |
| New number, box not ticked (`false` or left out) | `400 TERMS_NOT_ACCEPTED`. **The code is not used up:** show the message, let the user tick the box, and send the same code again. |
| Existing account, box ticked or not | Logs in as before. With `true`, it also accepts the current version. |

```json
{ "error": { "code": "TERMS_NOT_ACCEPTED", "message": "Please accept the Terms & Conditions and Privacy Policy to sign up" } }
```

You can also keep the Continue button disabled until the box is ticked. Still handle the error.

### New Terms later

The account (`GET /me`, and `account` in the login answer) has three new fields:

```json
{ "termsAcceptedVersion": 1, "termsAcceptedAt": "2026-12-18T12:15:49.506Z", "mustAcceptTerms": false }
```

When SJoy publishes new Terms, `mustAcceptTerms` becomes `true`. Accounts that never accepted any Terms (everyone who signed up before this release) also have `mustAcceptTerms: true`, with `termsAcceptedVersion: null`. Then:

1. After login and on app start, if `mustAcceptTerms` is true, show the Terms (`termsUrl`) with an "I agree" button.
2. On tap:

```http
POST /v1/me/terms-acceptance
{ "accepted": true }
```

The answer is the account with `mustAcceptTerms: false`. Sending `false` gives `VALIDATION`. It works for suspended accounts too.

The server does **not** block an account that has not accepted yet. Whether the app lets the user continue without accepting is your choice (we suggest: no).

---

## 4. Host Agreement

### Application form

Add the checkbox (section 2) and send it with the other fields:

```
POST /v1/host/verification   (multipart/form-data)
fullName=Maya Rao
age=24
gender=female
agreementAccepted=true       ← new; "true", "1" or "on"
identity=<file>
ageProof=<file>
```

Without it: `400 VALIDATION` "Please accept the Host Agreement to apply".

`GET /v1/host/verification` (and the apply answer) has four new fields:

```json
{
  "agreementVersion": 1,
  "agreementAcceptedAt": "2026-12-18T12:15:49.506Z",
  "currentAgreementVersion": 1,
  "mustAcceptAgreement": false
}
```

### New Host Agreement later

`mustAcceptAgreement` becomes `true` for hosts who applied before the new version. Hosts approved before this release also have it `true`, because they never accepted one. Show the Host Agreement (`hostAgreementUrl`) with an "I agree" button and call:

```http
POST /v1/host/agreement-acceptance
{ "accepted": true }
```

The answer is the verification with `mustAcceptAgreement: false`. Without a pending or approved application (never applied, or rejected), `mustAcceptAgreement` is always `false` and this call gives `409 INVALID_STATE`: the next application form accepts the agreement. As with the Terms, the server does not block hosts who have not accepted yet. The app shows the screen.

---

## 5. Help & Support (ticket chat)

A user or host opens a ticket and chats with the SJoy team in it. A ticket is **open** or **closed**. Suspended and blocked accounts can use it too, so they can ask why.

### Screens

1. **Help & Support list:** the user's tickets, newest first, with the status, `lastMessage` and an unread badge (`unreadCount`). A "New ticket" button.
2. **New ticket:** subject, topic (category) and the first message.
3. **Ticket chat:** messages (newest first, like the chat API), a text box, and a "Close ticket" button while it is open.

### APIs (all need the login token)

| Call | What |
| --- | --- |
| `GET /support/tickets?status=open\|closed&cursor=&limit=` | My tickets. Leave out `status` for all of them |
| `POST /support/tickets` `{ subject, category, message }` | Open a ticket with its first message |
| `GET /support/tickets/{id}` | One ticket |
| `GET /support/tickets/{id}/messages?cursor=&limit=` | Messages, newest first (default 30, max 100) |
| `POST /support/tickets/{id}/messages` `{ text }` | Write. Writing in a closed ticket opens it again |
| `POST /support/tickets/{id}/read` | Call when the chat shows the newest message: `unreadCount` becomes 0 |
| `POST /support/tickets/{id}/close` | Close it (the problem is solved) |

**Fields:**
- `subject`: 3–120 characters.
- `category`: `account`, `payment`, `calls`, `host` (host program and payouts), `safety` or `other`.
- `message` / `text`: up to 2000 characters. The first message needs at least 5.

**Ticket:**

```json
{
  "id": "tkt_7",
  "subject": "Coins not added",
  "category": "payment",
  "status": "open",
  "lastMessage": { "sender": "user", "text": "I paid 99 but got no coins. Order ord_15", "createdAt": "2026-12-18T12:15:49.553Z" },
  "unreadCount": 0,
  "createdAt": "2026-12-18T12:15:49.553Z",
  "lastMessageAt": "2026-12-18T12:15:49.553Z",
  "closedAt": null,
  "closedBy": null
}
```

**Message:** `sender` is `user` (you) or `admin` (the team). The team always shows as "SJoy Support", never a personal name.

```json
{ "id": "tmsg_15", "sender": "admin", "senderName": "SJoy Support", "text": "Sorry! We are checking your payment.", "createdAt": "2026-12-18T12:20:00.000Z" }
```

**Rules:**
- At most **3 open tickets** per account. A 4th gives `409 INVALID_STATE` "You already have 3 open tickets. Write in one of them, or close one first."
- Closing a closed ticket gives `409 INVALID_STATE`.
- Someone else's ticket, or an unknown id, gives `404`.
- Limits: 10 new tickets per hour, 30 messages per minute.
- Text only (no photos) in this version.

### Live updates

| Socket event | Payload | When |
| --- | --- | --- |
| `support.message` | `{ ticketId, message }` | A reply from SJoy Support, or your own message from another device. Add it to the open chat, or raise the badge |
| `support.ticket` | `{ ticket }` | SJoy Support closed or reopened a ticket. Update its status |

| Push `data.type` | Data | Tap opens | Android channel |
| --- | --- | --- | --- |
| `support.reply` | `ticketId` | That ticket | `general` |
| `support.closed` | `ticketId` | That ticket | `general` |

Both push types are also saved in the notification list (`GET /notifications`), like the other types.

Every admin reply sends `support.reply`. To make it show on the phone:
- Call `PUT /me/device` after login, on app start and in `onTokenRefresh`. Without a saved token the server has no phone to push to.
- While the app is open, Firebase does not show the banner itself (`onMessage`). Show it with a local notification, unless that ticket's chat is already on screen.
- A tap on the notification (app closed or in the background) opens the ticket from `data.ticketId`.

---

## 6. Account deletion without the app, and the 180-day erase

**In the app nothing changes:** `DELETE /me` is still the button behind Settings → Delete account.

**Without the app** (the Play Store asks for a way to delete an account on the web):
- The Delete account page (`deleteAccountUrl`) now starts with a **Delete my account** button.
- The button opens `https://sjoybackend.cyberimpulses.com/account/delete`: mobile number → SMS code → tick "I understand" → deleted. Plain HTML that works in any browser or WebView.
- The same flow as an API, if you want your own screen (optional):

```http
POST /v1/account-deletion/code
{ "countryIso": "IN", "dialCode": "91", "phone": "9876543210" }
→ { "sent": true, "expiresInSeconds": 300 }

POST /v1/account-deletion/confirm
{ "countryIso": "IN", "dialCode": "91", "phone": "9876543210", "code": "123456", "confirm": true }
→ { "ok": true, "deletedAt": "2026-12-18T12:30:00.000Z" }
```

**Rules:**
- No login needed. The account is deleted exactly like `DELETE /me`. Suspended and blocked accounts can delete too.
- The code answer is the same for every number, so nobody can test who uses SJoy. A code is sent only to a number that has an account.
- A deletion code cannot log in, and a login code cannot delete.
- Errors:
  - `OTP_INVALID` / `OTP_EXPIRED`: wrong or old code.
  - `PAYOUT_PENDING`: a payout request is still waiting. The code is not used up, so the same code works once the payout is settled.
  - `VALIDATION`: `confirm` is missing.
  - `TOO_MANY_REQUESTS`: too many tries.

**What happens after a deletion** (in the app or on the web):

| When | What |
| --- | --- |
| At once | Logged out everywhere. Profile cleared (the name shows as "Deleted user"). Favourites and notifications deleted. Calls and rooms end. Coins and unpaid earnings are lost |
| Days 1–180 | Kept, because the IT Rules 2021 require it: phone number, chats and voice notes (the other person still sees them, from "Deleted user"), KYC documents, payout UPI/bank details, support tickets |
| After 180 days | The hourly job erases all of that. Chats with the account also leave the other person's chat list. For a suspended or blocked account only a keyed fingerprint of the number stays, so the number still cannot sign up |
| Kept longer | Coin and earnings ledgers, payments, payout amounts, calls, rooms, gifts and reports, without a name or number |

**Admin panel** after the erase:
- the user page shows when the data was erased;
- the host page says the ID documents were erased;
- the payout page says the UPI/bank details were erased;
- a report whose chat was erased says so.

The draft Privacy Policy, Delete account and Terms texts describe all this. The new migration updates those three pages only where no admin has saved them yet.

---

## 7. Admin panel

**Legal pages** (System → Legal pages):
- The five pages, each with an editor (Markdown with a help box), a preview, and a link to the live page.
- Only a **Super Admin** can edit. The other roles can read.
- Saving shows the new text in the app at once. A small fix keeps the version.
- **"Publish as version N"** (Terms and Host Agreement only) asks every user (or host) to accept the page again.
- `{{supportEmail}}` in the text becomes the support email from Settings. The list page warns while no support email is set.
- Every save is written to the audit log (`page.update`).

**Help & support** (Manage → Help & support):
- The sidebar badge counts tickets waiting for a reply.
- Tabs: Open, Closed, All. Filters: topic, "Waiting for a reply" only, and search (ticket id, subject, user name, phone or `usr_` id).
- Open tickets are sorted waiting first, with the longest wait at the top.
- The ticket page shows the chat, a reply box, Close / Reopen, and the user card with a link to all of that user's tickets. It refreshes every 15 seconds.
- Opening a ticket marks the user's messages read for the team.
- Every admin role can reply, close and reopen (Support, Moderator, Finance, Super Admin). Close and reopen go to the audit log (`support.close`, `support.reopen`).
- After a reply, the panel says whether the user's phone got the push. If it did not, an amber note says why: no phone registered, notifications off in the app, Firebase not set up, or Firebase refused the token. The reply is still saved and in the user's notification list.

**Other panel changes:**
- **Prices & settings:** the three link fields (Terms, Privacy, Guidelines) are gone, because the pages are hosted now. Only **Support email** is left. The settings API now refuses the old keys (`termsUrl`, `privacyUrl`, `guidelinesUrl`).
- **User detail:** "Terms accepted: Version N, date" and, for hosts, "Host Agreement accepted".
- **Host application:** the Host Agreement version and date.
- **Reports list:** a report about the app now says "The app" instead of "Unknown".

---

## 8. Deploy

**Backend** (`~/htdocs/sjoy-backend`):

```bash
git pull
npm ci                 # no new packages; safe to run anyway
npm run db:migrate     # 20261218100000_legal_support.js, 20261218120000_account_deletion.js
pm2 restart sjoy-backend
```

The server refuses to start without the migration ("Run: npm run db:migrate").

The migrations:
- create the `legal_pages` table with the starting texts;
- create `support_tickets` and `support_messages`;
- add the Terms and Host Agreement acceptance columns to `users` and `host_verifications`;
- add `otp_codes.purpose` (login or delete codes) and `users.erased_at`.

Existing users get `terms_version = NULL` (never accepted).

**Admin panel** (`sjoy-frontend`):

```bash
git pull
npm ci
npm run build
pm2 restart sjoy-admin
```

**After the deploy:**
1. **Prices & settings → Support email:** set it. The Delete account and Privacy pages show it.
2. **Legal pages:** read all five pages and correct them. The starting texts are drafts written for SJoy, covering 18+, coins and no refunds, Razorpay, Agora (calls not recorded), the IT Rules 2021 (180-day retention) and the deletion steps. They are not legal advice: the client or a lawyer must check them before launch. Fix typos without "Publish as version", so nobody is asked again.
3. Open `https://sjoybackend.cyberimpulses.com/pages/delete-account` in a browser. Put this link in the Play Console "Delete account URL" field: it explains the deletion and has the **Delete my account** button.
4. The SMS provider is not connected yet. Until it is, the production server cannot send the deletion code either (`SMS_NOT_CONFIGURED`). The page shows that message.

---

## 9. Open decisions

1. **Existing users and hosts:** after this release they all have `mustAcceptTerms: true` (hosts also `mustAcceptAgreement: true`). Once the app update ships, they see the accept screen once. Is that wanted? The other option is to mark them as accepted in the migration.
2. **Accept screen:** should the app force it (no way past without "I agree"), or allow "later"? The server does not enforce either.
3. **Support photos:** text only now. Screenshots (for example of a payment) can be added later.
4. **Max 3 open tickets** and the **six topics:** change them if the client wants something else.
5. **Chats after 180 days:** they are erased for both people (the other person loses that chat too). The other option is to erase only the deleted person's own messages.
