# SJoy: Batch 3 (wallet / coins): backend review + changes

**Date:** 17 Dec 2026
**Applies to:** sjoy-backend only (no admin panel change, no database migration)
**Full API reference:** `API-app.md`, regenerated with this change

## Verdict: go

All six Batch 3 APIs and the QA route already existed, and their shapes match the Batch 3 document. This review added only **new fields and one new endpoint**, so nothing the app already uses has changed.

| # | Method | Path | Status |
|---|---|---|---|
| 1 | GET | `/wallet` | Ready. Each row now also has `orderId` and `amountInr` (§3). |
| 2 | GET | `/wallet/ledger` | Ready (`?cursor=&limit=`, default 20, max 50) |
| 3 | GET | `/coin-packages` | Ready |
| 4 | POST | `/payments/orders` | Ready. The order now also has `packageId`, `vipDays`, `createdAt` and `paidAt`. |
| 5 | GET | `/payments/orders/{id}` | Ready |
| 6 | GET | `/config` | Ready |
| 7 | POST | `/payments/orders/{id}/cancel` | **New.** Called when the user closes the payment screen without paying. |
| QA | POST | `/dev/payments/orders/{id}/mark-paid` and `/mark-failed` | Ready (header `x-dev-key`). Both are safe to repeat. |

---

## 1. Answers to the Batch 3 questions

| # | Question | Answer |
|---|---|---|
| 1 | Is the provider still `pending`, with an empty `providerPayload`? | **Yes.** In QA you create an order and then call mark-paid. No payment SDK is used in Batch 3. |
| 2 | After mark-paid, do `GET /wallet` and `GET /me` both show the new `coinBalance`? | **Yes.** Both read the same balance, and the tests check this. |
| 3 | Does creating an order add a `pending` purchase row to the ledger? | **Yes.** The row turns `success` when the order is paid, or `failed` when it is cancelled, expires or is marked failed. |
| 4 | Is it OK to skip `purpose: "vip"` in this batch? | **Yes.** VIP orders already work (`POST /vip/orders`) and can wait for the VIP batch. If a VIP row shows up in the ledger, map type `vip` (§3). |
| 5 | Are bonus coins or `isBestValue` planned? | **No.** They are not in the signed-off proposal. Hide them in the app. `isPopular` already exists and the admin sets it. A "best value" tag, if wanted, can be worked out in the app from `coins / priceInr`, with no new field. |
| 6 | Should the minimum-balance hint use only the `/config` rates? | **Yes.** Minutes left = `coinBalance / voiceCoinsPerMinute` (or `videoCoinsPerMinute`), rounded down. The server still refuses a call with `INSUFFICIENT_COINS` (402) when the balance is below one minute. |
| 7 | Is there a socket event for balance changes? | **No, and none is needed.** Refresh `/wallet` and `/me` after an order turns `paid`. A push (`wallet.credit`) also arrives when the payment is confirmed (§3). During calls, `call.low_balance` already carries `coinBalance` (Batch 4). |

---

## 2. User flow (final)

```
Wallet screen
  → GET /wallet                     balance + first ledger page
  → GET /coin-packages              packages
  → user picks a package
  → POST /payments/orders { purpose: "coins", packageId }      → order (pending)
  → (later: payment SDK opens here)
       user closes it without paying → POST /payments/orders/{id}/cancel  → failed
  → GET /payments/orders/{id}        poll until paid | failed
  → (QA) POST /dev/payments/orders/{id}/mark-paid
  → refresh GET /wallet and GET /me (coin badge)
```

- **Polling.** Poll every 2–3 seconds while the screen is open, and stop after about 2 minutes. When the user comes back, refresh `/wallet`. A pending row there carries its `orderId`, so polling can start again, for example after the app was restarted.
- **Abandoned orders.** An order nobody pays for turns `failed` after **24 hours**, so the wallet does not show it as pending forever.
- **Late payments.** If a payment is confirmed after the order was cancelled or expired, the coins are still added and the order turns `paid`. Money that really arrived is never lost.

---

## 3. What changed (all additive)

### Order

```json
{
  "id": "ord_15",
  "purpose": "coins",
  "packageId": "pkg_2",
  "amountInr": 99,
  "coins": 250,
  "vipDays": null,
  "status": "pending",
  "provider": "pending",
  "providerPayload": {},
  "createdAt": "2026-12-17T06:30:00.000Z",
  "paidAt": null
}
```

| New field | Meaning |
|---|---|
| `packageId` | The coin package; `null` for VIP orders |
| `vipDays` | Days of VIP the order adds; `null` for coin orders |
| `createdAt` | When the order was created |
| `paidAt` | When the payment was confirmed; `null` until then |

`status: "failed"` also covers an order the user cancelled, or one nobody paid for within 24 hours.

### LedgerItem

```json
{
  "id": "led_30",
  "type": "purchase",
  "direction": "credit",
  "coins": 250,
  "title": "250 coins",
  "status": "pending",
  "orderId": "ord_15",
  "amountInr": 99,
  "createdAt": "2026-12-17T06:30:00.000Z"
}
```

| New field | Meaning |
|---|---|
| `orderId` | `purchase` and `vip` rows: the order, so it can be polled again. `null` for other rows. |
| `amountInr` | `purchase` and `vip` rows: rupees paid. Show it on VIP rows, which move 0 coins. `null` for other rows. |

Unchanged:

- `type`: `purchase` · `call_charge` · `room_entry` · `gift` · `vip` · `refund` · `correction`
- `direction`: `credit` · `debit`
- `status`: `pending` · `success` · `failed`. Only purchase and VIP rows are ever pending or failed; debits are always `success`.
- A call has **one** `call_charge` row that grows each billed minute (Batch 4).

### New endpoint: `POST /payments/orders/{id}/cancel`

| Case | Result |
|---|---|
| Your pending order | 200, order `failed`, wallet row `failed` |
| Already failed | 200, nothing changes (safe to repeat) |
| Already paid | 409 `INVALID_STATE` |
| Someone else's order, or an unknown id | 404 `NOT_FOUND` |

Limit: 60 per hour. Call it when the payment screen is closed without paying. In QA, either this or `/dev/.../mark-failed` gives the failed path.

### Push when a payment is confirmed

| Push `data.type` | When | Other data |
|---|---|---|
| `wallet.credit` | A coin order turned paid. Admin coin credits use the same type. | `coins`, `orderId` |
| `vip` | A VIP order turned paid | `vipExpiresAt`, `orderId` |

On either push, refresh `/wallet` and `/me`. The push is sent once per order, even if the payment is confirmed twice.

### Server side

- An **hourly job** fails orders still pending after 24 hours. For QA there is `POST /dev/jobs/expire-pending-orders { "asOf": "<ISO time>" }`, which runs the job as if it were that time.

---

## 4. Proposal PDF check (coins and wallet)

| PDF | Promise | Status |
|---|---|---|
| §6 | Coin packages managed by the admin | Done. Panel → Coin packages and gifts (add, edit, price, popular, on/off). |
| §6 | Packages bought through the selected payment gateway | **Waiting for the client.** The gateway is not chosen yet (§15), so the provider stays `pending` and QA uses mark-paid. The order model is ready for a provider to be added. See §6 below. |
| §6 | Server-side coin ledger for purchases, deductions, refunds and corrections | Done. Every coin movement has a ledger row. Admin refunds and corrections are on the user page. |
| §6 | Wallet balance and transaction history | Done: `GET /wallet` and `GET /wallet/ledger` |
| §6, §11 | The backend is the source of truth; no duplicate deductions | Done. Coins are added only by the server when it confirms an order. Confirming twice adds coins once, and every ledger row has a unique key. |
| §8 | Admin: view payments and the ledger, record manual refunds or corrections | Done. The panel has a Payments page, plus the coin ledger and corrections on each user page. |
| §9.1 | "User registers, completes profile and purchases coins" before a paid call | Done. A call without enough coins gives `INSUFFICIENT_COINS`. |
| §11 | Audit records for financial transactions | Done: the ledger, plus the admin audit log for corrections |
| §4.1 | Push for essential account updates | **Added:** push when a payment is confirmed (§3) |

---

## 5. Not in Batch 3

| Item | Why |
|---|---|
| Real payment SDK (Razorpay, Play Billing, Apple) | Needs the payment-method decision (§6) and the client's merchant account (PDF §14). Planned for a later batch. |
| VIP purchase screen | VIP batch. The API already works. |
| Bonus coins, best-value tag, coupons, gift cards, invoice PDF | Not in the signed-off PDF. Each needs the client's approval first (PDF §17 change control). |

---

## 6. Decision needed from the client: payment method

PDF §15 asks the client to confirm **one payment method for coins and VIP, subject to store rules**. The store rules matter here:

- **Apple (iOS):** coins and VIP are digital goods, and Apple requires its own In-App Purchase for them. A web gateway such as Razorpay inside the iOS app would be rejected.
- **Google Play (Android):** Google requires Google Play Billing for digital goods. In India it also allows an alternative billing option, but only alongside Play Billing and on Google's terms.

So Razorpay alone is unlikely to pass store review. The client should confirm the method, ideally after checking the current store policies, before the payment batch starts. The backend side is ready for any of these: each order has a `provider` field, and a provider webhook or receipt check can confirm the order the same way mark-paid does today.

The client also owes the **refund policy** (PDF §14). The admin can already refund coins by hand.

---

## 7. Flutter scope (go)

1. Wallet screen: balance from the session plus the `/wallet` ledger, paged with `nextCursor`.
2. Add coins: packages → select → create order → poll the order.
3. When the payment screen is closed without paying: `POST /payments/orders/{id}/cancel`. In QA there is no payment screen yet; use a hidden "cancel" or "mark failed" action.
4. QA build: hidden mark-paid button (needs `x-dev-key`; never in a store build).
5. Map ledger types. Style pending and failed rows. Show `amountInr` on purchase and VIP rows.
6. A pending row with `orderId`: tapping it (or opening the wallet) polls that order again.
7. Push `wallet.credit` / `vip`: refresh `/wallet` and `SessionController.coinBalance`.
8. Hide `bonusCoins` / `isBestValue`. `isPopular` can show the "Popular" tag.

## 8. Exit criteria (Batch 3 green)

| Check | Backend |
|---|---|
| Packages list loads | ✅ tested |
| Create order → `pending`, with a pending ledger row | ✅ tested |
| Dev mark-paid → balance goes up once (repeat is safe) | ✅ tested |
| Ledger shows the purchase credit as `success`, with `orderId` and `amountInr` | ✅ tested |
| Order poll → `paid`, with `paidAt` | ✅ tested |
| Failed path (cancel, mark-failed, 24-hour expiry) | ✅ tested |
| `/me` balance = `/wallet` balance | ✅ tested |

---

## 9. Checks run (local test database)

| Check | Result |
|---|---|
| App API tests (`scripts/smoke-test.js`) | 257 / 257 passed (16 new wallet checks) |
| Admin API tests (`scripts/admin-smoke-test.js`) | 318 / 318 passed |
| API docs vs routes (`npm run docs`) | Match, 122 endpoints (76 in `API-app.md`, dev test routes included) |

## 10. Deploy

Batch 3 has no migration and no new `.env` key. Running `db:migrate` anyway is harmless: it catches the earlier change's migration (host age + 180-day phone clean-up, commit `b625c9c`) if that has not run on the server yet.

```bash
git pull
npm run db:migrate              # prints "Database is up to date" if nothing is pending
pm2 restart sjoy-backend --update-env
```

After deploy, send the new `API-app.md` and this file to the Flutter team.
