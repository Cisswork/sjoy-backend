# SJoy: Batch 2 (hosts browse) + proposal check: changes

**Date:** 16 Dec 2026
**Applies to:** sjoy-backend and sjoy-frontend (admin panel)
**Full API reference:** `API-app.md` (app) and `API.md` (everything). Both were regenerated with this change.

This release does three things:

1. It closes the gaps found in the **Batch 2: Hosts browse** review.
2. It adds what the **proposal PDF** (CISS Social Voice Chat & Video App, revised) promises but the backend did not do yet.
3. It adds **account deletion**, which Apple and Google require before the app can be published.

Nothing that already works has changed shape. Every change for the app is a **new field, a new endpoint or a new error code**, so the current app keeps working until it is updated.

---

## 1. Proposal PDF check

| PDF section | Promise | Before | Now |
|---|---|---|---|
| §5 VIP, §11 | VIP members get priority access to rooms, within the room capacity | No room capacity existed; VIP gave a badge only | Admin sets a **listener limit** per room and a number of **VIP-only seats**. When a room is full for everyone else, VIP members can still take those seats. VIP listeners are listed first. |
| §5, §8 VIP Management | Admin can activate / deactivate VIP | VIP came only from buying a package | Admin can **activate** VIP (adds days, or starts now) or **deactivate** it from the user page. A reason is required, and the change is written to the audit log. |
| §6, §8, §9.3 Room Management | Admin marks a room free or paid, at one standard fee | The standard fee existed, but there was no admin control per room | **Make paid / Make free** on the Live page. Only people who join after the change pay; nobody already inside is charged or refunded. |
| §7 Legal | Privacy Policy, Terms & Conditions, community guidelines in the app | No place to store the links | Admin sets the **Terms, Privacy and Guidelines links and a support email** in Settings. The app reads them from `GET /config`. |
| §11, §16 App-store requirements | Store submission support | No way for a user to delete their account (required by Apple and Google) | **`DELETE /me`**: in-app account deletion (details in §2.5). |
| §4.1 Browse hosts | Browse hosts and see their online status | The online status only refreshed when the list was reloaded | New socket event **`host.availability`**, so the list updates live. |
| Safety (§7) | Blocking works everywhere | A blocked user could still see and join the blocker's voice room | Rooms of a host blocked either way are **hidden**, return 404 when opened, and joining gives **`USER_BLOCKED`**. |

Everything else in the PDF (OTP login, KYC hosts, calls and per-minute billing, coins, gifts, chat, reports, payouts, the admin panel modules) was already in place. The checks run for this release are listed in §6.

---

## 2. Changes for the app (Flutter team)

### 2.1 Host list and host profile

**`HostItem` has three new fields.** The host list, the host profile and favorites all use the same shape.

| Field | Type | Meaning |
|---|---|---|
| `gender` | `male` / `female` / `other` / `null` | `null` when the host did not give one |
| `countryIso` | string, e.g. `IN` | Country of the phone number the host signed up with |
| `isFavorite` | boolean | The viewer saved this host (heart icon) |

**`GET /hosts` has two new query filters.** They can be combined with `availability`, and an empty value means no filter.

| Param | Meaning |
|---|---|
| `gender` | Only hosts of this gender. Hosts who gave no gender are left out. |
| `q` | Search: any part of the display name, not case-sensitive, at most 32 characters |

**`GET /hosts/{id}`** returns the new `HostProfile`: the `HostItem` plus **`totalCalls`**, the number of answered calls of this host (random matches included). A host can open their own profile as a preview.

**Call rates are the same for every host.** Show `voiceCoinsPerMinute` and `videoCoinsPerMinute` from `GET /config`. There is no rate per host.

### 2.2 Favorites (new)

| Endpoint | Returns | Notes |
|---|---|---|
| `GET /hosts/favorites?cursor=&limit=` | Page of `HostItem` | Newest saved first. Default 20, max 50. Hosts hidden right now (blocked, suspended, no longer a host) are left out but stay saved. |
| `POST /hosts/{id}/favorite` | `{ ok: true, isFavorite: true }` | Saving again is fine. Hidden or unknown host → `NOT_FOUND`. Yourself → `VALIDATION`. |
| `DELETE /hosts/{id}/favorite` | `{ ok: true, isFavorite: false }` | Removing one that is not saved is fine |

Both write endpoints share a limit of 60 calls per minute.

### 2.3 Live host status (new socket event)

| Event | Payload | Sent to |
|---|---|---|
| `host.availability` | `{ hostId, availability }` | Every connected user except accounts blocked either way with that host |

Update the matching card in the host list and the favorites list. If the user is filtering by availability, remove the card when it no longer matches.

### 2.4 Voice rooms

**`Room` has two new fields.** The room list, the room detail and the join response all include them.

| Field | Type | Meaning |
|---|---|---|
| `listenerLimit` | int / `null` | Most listeners the room can hold. `null` means no limit. |
| `vipSeats` | int | The last seats of `listenerLimit`, which only VIP members can take |

- **Who can join:** a non-VIP user can join while `listenerCount < listenerLimit - vipSeats`; a VIP member can join while `listenerCount < listenerLimit`. Use this to show "Full" or "VIP seats only" before the user taps Join.
- **`RoomDetail.listeners`** lists VIP members first.
- **`POST /rooms/{id}/join` has two new errors:**
  - `ROOM_FULL` (409). If VIP seats are still free, the message says so and can be shown as it is.
  - `USER_BLOCKED` (403), when the host and the user have blocked each other.
- **Blocked hosts:** `GET /rooms` hides rooms of a host blocked either way, and `GET /rooms/{id}` returns `NOT_FOUND` for them.
- **New socket event `room.updated` `{ roomId, isPaid, entryFee }`** goes to people inside the room when an admin makes it free or paid. Update the room header. Nobody inside is charged.

### 2.5 Account deletion (new): `DELETE /me`

The app needs a **Delete account** option, usually under Settings → Account. Apple and Google both require it.

- **Confirm first.** Warn that the deletion is permanent and that remaining coins and unpaid earnings are lost.
- **Response `{ ok: true }`.** Then clear the local tokens and go to the login screen. All sessions are logged out at once and the socket is disconnected.
- **`PAYOUT_PENDING` (409)** means the host has a payout request still waiting. Show the message and ask them to try again after it is paid or rejected.
- Rate limit: 5 per hour.
- Suspended and blocked accounts can also delete. Show the option on the suspended/blocked screen too.

What happens on the server:

| | |
|---|---|
| Profile | Name becomes "Deleted user". Bio, photo and gender are cleared. VIP ends. |
| Activity | Calls, the room (as host or listener) and a match search end like a hang-up. The host leaves the host list and every favorites list. |
| Phone number | **Active account:** the number is freed and can sign up again as a brand-new account. **Suspended or blocked account:** the number stays taken, and logging in with it gives `ACCOUNT_DELETED`. This stops banned users from deleting and coming back. |
| Records kept | Coin ledger, payments, payouts, call and report history, and KYC records stay, as the law requires. Other users see the person as "Deleted user" in old chats and cannot message them. |

**New error `ACCOUNT_DELETED` (403):** returned by `POST /auth/otp/verify` for a number reserved by a deleted suspended/blocked account. The socket handshake also returns it. Show "This account was deleted" and a link to the support email.

### 2.6 `GET /config`: new keys

| Key | Use in the app |
|---|---|
| `roomListenerLimit` | Same as `listenerLimit` on rooms; `null` means no limit |
| `roomVipSeats` | Same as `vipSeats` on rooms; can be used on the VIP purchase screen |
| `termsUrl` | Terms & Conditions link (login screen, settings) |
| `privacyUrl` | Privacy Policy link (login screen, settings) |
| `guidelinesUrl` | Community guidelines link (settings, report screen) |
| `supportEmail` | "Contact support" (suspended screen, payouts, deleted-account message) |

The four link and email keys are `null` until the admin fills them in. Hide the matching link while it is `null`.

### 2.7 New error codes

| Code | HTTP | Where |
|---|---|---|
| `ROOM_FULL` | 409 | Join room |
| `PAYOUT_PENDING` | 409 | Delete account |
| `ACCOUNT_DELETED` | 403 | OTP verify, socket handshake |

`USER_BLOCKED` already existed; it is now also returned by join room.

---

## 3. Admin panel changes

| Page | Change | Who can use it |
|---|---|---|
| Settings → Rooms | **Listener limit** and **VIP seats**, with a preview such as "Up to 50 listeners per room. Everyone can join while fewer than 45 are inside; the last 5 seats are only for VIP members". VIP seats must be fewer than the limit. | Super admin |
| Settings → App links and support (new card) | Terms, Privacy and Guidelines links (must be `https://`) and the support email | Super admin |
| Live | **Make paid / Make free** button on each live room. It asks for confirmation and shows the fee. If no standard entry fee is set in Settings, it explains that first. | Super admin, Moderator |
| User page | **VIP** card (Active / Expired / Never). **Activate** (number of days, default from Settings) or **Deactivate**, with a required reason. The user gets a push notification. | Super admin, Finance |
| Users list | New filter **"Deleted by the owner"**. A deleted user's page shows when they deleted the account and their original phone number. Status, coin and VIP controls are hidden. | Anyone who can view users |
| Audit log | New entries: VIP changes (with reason and before/after dates) and room free/paid changes | Super admin, as before |
| Dashboard | User and host totals no longer count deleted accounts | No change |
| All tables | On phones, wide tables now scroll inside their card; the page itself no longer scrolls sideways | No change |

Admins cannot delete or restore a user's account. Only the owner can delete it, from the app.

---

## 4. Not built: outside the signed-off PDF

The Batch 2 review listed these fields from the app design. They are **not in the proposal PDF**. Under §17, features added after sign-off go through change control, so each needs the client's approval (and an estimate) first:

- Host languages, interests or tags, and filters by them (§17 also excludes "advanced matching filters")
- Photo gallery on the host profile (more than one photo)
- Ratings and reviews of hosts
- A different call rate per host (the PDF has one standard rate)
- Host category or tagline
- Followers and follower counts

The app should hide these parts of the design for now.

---

## 5. Decisions needed from the client

1. **Age on the host card.** The PDF does not ask for it. If wanted, should it be the age from the verified KYC ID, or an age the host types in? Not shown for now.
2. **Total calls on the host profile.** The API sends `totalCalls`. Should the app show it? A new host shows 0.
3. **Room listener limit.** The default is **no limit**, which means VIP priority seats do nothing until the admin sets a limit in Settings. Please choose a limit and the number of VIP seats, for example 50 and 5.
4. **VIP benefits text.** Once a limit is set, add a line such as "Priority seats in full voice rooms" to *VIP benefits* in Settings. The app shows that text on the VIP screen.
5. **Legal pages.** Please provide the Terms, Privacy Policy and Community Guidelines pages, and a support email address. Both stores require a privacy policy link before review.
6. **Account deletion policy.** Please confirm, ideally with a legal advisor:
   - **Phone number of a deleted account.** It is kept with the deleted account. The IT Rules 2021 ask platforms to keep registration details for 180 days after an account is closed. A clean-up job to remove it after the chosen period can be added later.
   - **KYC records.** Kept.
   - **Leftover coins and unpaid earnings.** Lost on deletion.
   - **Suspended or blocked numbers.** They stay blocked after deletion.

---

## 6. Checks run

All checks ran on a local test database, not the live one.

| Check | Result |
|---|---|
| App API test script (`scripts/smoke-test.js`) | 241 / 241 passed |
| Admin API test script (`scripts/admin-smoke-test.js`) | 304 / 304 passed |
| Admin panel browser tests (5 suites) | 167 / 167 passed |
| API docs vs routes (`npm run docs`) | Match, 119 endpoints (73 for the app) |
| Database migration | Ran forward, rolled back and ran forward again |

The new tests cover:

- favorites, search, the gender filter and live host status;
- room seats with VIP priority, and blocked users and rooms;
- account deletion: tokens and sockets stop working, the profile is cleared, the number is freed or kept, and a pending payout stops the deletion;
- admin VIP and free/paid controls, with their permissions and audit entries.

---

## 7. Deploy

**Backend** (no new packages, no new `.env` keys):

```bash
git pull
npm run db:migrate        # must run before the restart: adds host_favorites, users.deleted_at / deleted_phone, the 'deleted' status
pm2 restart <backend-app> --update-env
```

**Admin panel:**

```bash
git pull
rm -rf .next
npm run build
pm2 restart <panel-app>
```

**After deploy:**

1. In the panel's Settings, fill in the legal links and the support email.
2. Set the room limit and VIP seats (see §5.3), and update the VIP benefits text (§5.4).
3. Send the new `API-app.md` and this file to the Flutter team.
