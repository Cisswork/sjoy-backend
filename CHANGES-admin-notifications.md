# Admin notifications: send a subject and a message from the panel

**For:** the Flutter team (one new notification type) and the admins (a new panel page).

Admins can now send a notification, a subject and a message, to chosen users and hosts or to a whole group. It arrives as a push and is saved in the app's notification list.

Built and tested on the local test database: app smoke test 426/426, admin smoke test 429/429 (30 new checks). Field details are in `API.md` and in Swagger at `/docs` (tag "Admin: send notifications").

---

## 1. For the Flutter team

Only one thing is new: the type **`announcement`**.

| Where | What arrives |
| --- | --- |
| Push | `notification.title` = the subject, `notification.body` = the message, `data.type` = `announcement`. Android channel `general` |
| `GET /notifications` | A row with `type: "announcement"`, the same title and body, `data: {}` |
| Socket `notification.new` | `{ notification, unreadCount }`, like the other types |

What the app should do:
- A tap on the push opens the notification list.
- In the list, show the whole body. It can be up to 500 characters and can have line breaks.
- The app shows it as coming from SJoy. The admin's name is never sent.

No other API changed.

---

## 2. Admin panel: Manage → Notifications

**Who can use it:** Super Admin and Support. Finance and Moderator do not see the page.

**New notification**
1. **Send to:**
   - **Chosen people:** search by name, phone or `usr_` id and add 1 to 100 users or hosts. Suspended and blocked accounts can be chosen; deleted ones cannot.
   - **All hosts**, **All users** (accounts that are not hosts) or **Everyone:** active accounts only. The card shows how many accounts that is right now.
2. **Subject** (up to 100 characters) and **Message** (up to 500). A preview shows how the push looks on a phone.
3. For a group, tick the confirm box. The button says how many accounts it goes to.

**After sending**
- **Chosen people:** sent before the page opens. The page shows how many got a push.
- **A group:** goes out in the background in batches of 500. The page updates by itself until it says Sent. Only one group notification is sent at a time. If the server restarts while one is going out, sending carries on within a minute and nobody gets it twice.

**What the page shows**
- **The list:** every sent notification, with who sent it, when, to whom, and how many got a push.
- **The detail page:** per notification, these numbers:
  - **Got a push:** at least one of their phones got it.
  - **Notifications off:** they turned notifications off in the app. It is still in their list.
  - **No phone registered:** not logged in on a phone, or the app has not saved its push token.
  - **Push failed:** Firebase refused their phone, or push is not set up on the server.
- **The user page:** a new **Send notification** button opens the form with that person already chosen.
- **The audit log:** every send is written there (`notification.send`).

---

## 3. API (admin)

| Method and path | What it does |
| --- | --- |
| `GET /v1/admin/notifications/audiences` | `{ everyone, hosts, users, pushReady }`: group sizes now, and whether the server can push |
| `POST /v1/admin/notifications` | `{ audience, userIds?, title, message, confirm? }`. `audience`: `chosen` (with 1–100 `userIds`), `hosts`, `users` or `everyone` (with `confirm: true`) |
| `GET /v1/admin/notifications?page=&limit=` | Sent notifications, newest first |
| `GET /v1/admin/notifications/{id}` | One notification (`bc_3`) with the chosen accounts |

Errors:
- `VALIDATION`: missing subject or message, too long, nobody chosen, an unknown or deleted account, more than 100 accounts, a group without `confirm`.
- `INVALID_STATE`: another group notification is still being sent.
- Limit: 30 sends per hour per admin.

---

## 4. Deploy

**Backend**
1. Pull the code.
2. Run `npm run db:migrate`, which applies `20261219100000_broadcasts.js`. It adds the new table `broadcasts` and the column `notifications.broadcast_id`.
3. Run `pm2 restart sjoy-backend`.

The server will not start until the migration has run. It tells you to run `npm run db:migrate`.

**Admin panel:** `npm ci && npm run build && pm2 restart sjoy-admin`.

**Push needs the Firebase key on the server.** Without it, people get the notification only in the app's list, and the panel says so.
