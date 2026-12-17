# SJoy Batch 4: Razorpay payments (coins + VIP)

**Date:** 17 Dec 2026
**Applies to:** sjoy-backend, plus a small admin panel change (Payments page). No database migration.
**Depends on:** Batch 3 (orders, wallet, VIP).

Coin packages and VIP are now paid through **Razorpay Checkout**. The server creates the Razorpay order, sends the app what Checkout needs, and adds coins or VIP only when Razorpay itself confirms the payment. Play Store / App Store billing is not part of this batch.

---

## 1. Razorpay keys: where they go (server only)

All three values go **only** in the backend's `.env` on the server: `~/htdocs/sjoy-backend/.env`. Never put them in git, the Flutter app, docs or chat groups. The app does not need any key: the server sends it the public key id with each order.

| `.env` line | Where to get it |
| --- | --- |
| `RAZORPAY_KEY_ID=rzp_test_...` | Razorpay Dashboard → **Account & Settings → API Keys → Generate Key** |
| `RAZORPAY_KEY_SECRET=...` | Shown once, next to the key id, when you generate it. Download and keep it safe |
| `RAZORPAY_WEBHOOK_SECRET=...` | A random value **you choose** when adding the webhook (step 2). Make one with `openssl rand -hex 32` |

### Steps (test mode first)

1. In the Razorpay Dashboard switch to **Test mode** and generate the API key.
2. **Account & Settings → Webhooks → Add New Webhook**:
   - URL: `https://sjoybackend.cyberimpulses.com/v1/webhooks/razorpay`
   - Secret: the random value from the table above
   - Active events: `payment.captured`, `payment.authorized`, `order.paid`
3. Add the three lines to the server `.env`, then:
   ```bash
   git pull
   pm2 restart sjoy-backend --update-env
   pm2 logs sjoy-backend --lines 20 --nostream
   ```
   The log must show `[payments] Razorpay ready (TEST mode)`. If it says `RAZORPAY_WEBHOOK_SECRET not set`, the webhook answers 503; payments still complete through the app's confirm call and the 5-minute check, but add the secret.
4. **Going live later:** after Razorpay activates the account (KYC), switch the dashboard to **Live mode**. Generate live keys and add the same webhook again (live mode has its own webhooks). Replace the three values in `.env` and restart. The log then shows `LIVE mode`.

Keep **Payment capture** on automatic in the Razorpay settings (the default). If it is manual, the server captures payments itself anyway.

If the key secret ever leaks, regenerate the key in the dashboard and update `.env`.

---

## 2. Flow

### Buy coins / VIP

```
App: POST /payments/orders { "purpose": "coins", "packageId": "pkg_2" }
     (VIP: { "purpose": "vip" } or POST /vip/orders, same answer)
Server: makes the order + Razorpay order, price from the server
     ← Order with provider "razorpay" + providerPayload
App: opens Razorpay Checkout with providerPayload
User pays
App (onSuccess): POST /payments/orders/{id}/confirm with the 3 values Checkout returned
Server: checks the signature, asks Razorpay "is this payment captured?" → order paid → coins / VIP added
     (also by the webhook, and by the server's own check every 5 minutes)
App: if confirm says paid → done; else poll GET /payments/orders/{id} until paid
     then refresh GET /wallet, GET /me, GET /vip. The user also gets a push (wallet.credit / vip).
```

### Closed or failed

```
User closes Checkout / payment fails (onError) → App: POST /payments/orders/{id}/cancel → order failed
If the money still arrives later → the server pays the order anyway (coins are never lost)
Unpaid orders fail by themselves after 24 hours (the server asks Razorpay once more first)
```

The app's "success" is never trusted on its own. Coins are added only when Razorpay reports a **captured** payment of the **exact amount** for that order.

---

## 3. APIs

| Method | Path | What it does |
| --- | --- | --- |
| POST | `/payments/orders` | Coins or VIP order + Razorpay order. Returns `providerPayload` |
| POST | `/vip/orders` | Same as `purpose: "vip"` above, same Order shape |
| GET | `/payments/orders/{id}` | Poll; while pending, `providerPayload` can reopen Checkout |
| POST | `/payments/orders/{id}/confirm` | **New.** Send the Checkout success result |
| POST | `/payments/orders/{id}/cancel` | User left Checkout without paying |
| POST | `/webhooks/razorpay` | **New.** Razorpay → server only (signature checked) |
| POST | `/dev/payments/orders/{id}/mark-paid` | QA without Checkout (dev server). Still works |
| POST | `/dev/payments/orders/{id}/mark-failed` | QA fail path (dev server) |
| POST | `/dev/jobs/sync-razorpay-orders` | QA: run the 5-minute Razorpay check now (`asOf` optional) |

### Order (coins)

```json
{
  "id": "ord_42",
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
    "prefill": { "contact": "+919876543210", "email": "" },
    "notes": { "sjoyOrderId": "ord_42", "purpose": "coins", "userId": "usr_12" }
  },
  "createdAt": "2026-12-17T09:00:00.000Z",
  "paidAt": null
}
```

### Order (VIP)

Same shape, with `"purpose": "vip"`, `"packageId": null`, `"coins": null`, `"vipDays": 30`, `"amountInr": 299`, and the description `"VIP 30 days"`.

### After it is paid

```json
{ "id": "ord_42", "status": "paid", "provider": "razorpay", "providerPayload": {}, "paidAt": "2026-12-17T09:01:10.000Z", "...": "rest unchanged" }
```

### Confirm body

```json
{
  "razorpay_order_id": "order_NRx1y2z3",
  "razorpay_payment_id": "pay_NRa1b2c3",
  "razorpay_signature": "9f8e7d..."
}
```

Errors: `VALIDATION` (bad signature, missing value, or a Razorpay order id from another order), `NOT_FOUND`, `INVALID_STATE` (not a Razorpay order).

### Field rules

| Field | Rule |
| --- | --- |
| `provider` | `razorpay` when Checkout can open. `pending` only when the server has no Razorpay keys (dev): use mark-paid |
| `providerPayload` | Filled while the order is pending; `{}` once it is paid or failed, or when provider is `pending` |
| `amountPaise` | `amountInr × 100`, from the server's package / VIP price |
| `razorpayKeyId` | Test key on the test setup, live key in production; the server decides |
| Key secret / webhook secret | Never in any response |

**New error:** `PAYMENT_PROVIDER_ERROR` (502). Razorpay could not be reached when the order was created. The order is marked failed at once and nothing was charged. Show the message and let the user try again.

---

## 4. Reply to the Flutter checklist

| # | Item | Answer |
| --- | --- | --- |
| 1 | Test key + webhook URL live | Code is ready. Live once the client adds the test keys and webhook (section 1) |
| 2 | `providerPayload` as asked | **OK**: all fields as in your doc |
| 3 | VIP on the same endpoint | **OK**: `purpose: "vip"` and `POST /vip/orders` return the same Order + payload |
| 4 | Signature checked, no double credit | **OK**: webhook and confirm both check signatures; paying twice is impossible |
| 5 | `/wallet`, `/me`, `/vip` updated after paid | **OK** |
| 6 | Ledger row | **OK**: the pending row turns `success` (or `failed`) |
| 7 | Push `wallet.credit` / `vip` | **OK**, unchanged |
| 8 | Abandoned orders | Cancel works. Not cancelled: fails after **24 h** (not 30–60 min). The server asks Razorpay once more before failing it, so a late payment is never lost |
| 9 | Dev mark-paid | **OK**, works for Razorpay orders too |
| 10 | Amount from the server only | **OK**: the app sends only `purpose` + `packageId` |

**Where we differ from your doc:**
- **Razorpay down:** the server returns `502 PAYMENT_PROVIDER_ERROR`, not `provider: "pending"`. `pending` now only means "no keys on this server".
- **`payment.failed` does not fail the order.** Razorpay lets the user retry inside the same Checkout, so the order stays pending. It fails when the app cancels it or after 24 h.
- **Confirm endpoint is added** (your "nice-to-have"). Please call it on success. Usually the order is already paid in its response, so you can skip polling.
- VIP orders have `coins: null` (as in Batch 3), not `0`.

---

## 5. Flutter checklist (razorpay_flutter)

```dart
final p = order['providerPayload'];
_razorpay.open({
  'key': p['razorpayKeyId'],
  'order_id': p['razorpayOrderId'],
  'amount': p['amountPaise'],
  'currency': p['currency'],
  'name': p['name'],
  'description': p['description'],
  'prefill': p['prefill'],
  'notes': p['notes'],
});
```

1. Open Checkout only when `provider == "razorpay"`. If it is `pending` (dev server without keys), show "Payments not set up" or use mark-paid in QA.
2. `EVENT_PAYMENT_SUCCESS` → `POST /payments/orders/{id}/confirm` with `orderId`, `paymentId`, `signature` from `PaymentSuccessResponse`. If `status == "paid"`, refresh wallet / VIP. Otherwise poll `GET /payments/orders/{id}` every 2–3 s for up to ~1 minute, then show "Payment is being confirmed" (the push arrives when it is done).
3. `EVENT_PAYMENT_ERROR` (closed or failed) → `POST /payments/orders/{id}/cancel`.
4. Use the key from the server; no `--dart-define` key is needed.
5. Checkout may ask for an email because SJoy sends an empty one. If you don't want that field, check the Checkout settings in the Razorpay dashboard.

---

## 6. Admin panel

- **Payments page:** each order shows its Razorpay order id (under the SJoy order id) and payment id (under "Paid at").
- **Search** accepts a Razorpay `order_...` or `pay_...` id, so a user's payment screenshot can be matched to its order.
- **Refunds:** refund in the Razorpay dashboard, then take the coins back with Users → Coins (correction). Automatic refunds are not part of this batch.

---

## 7. Checks

- **New `npm run smoke:razorpay`: 40/40.** It runs against a local copy of the Razorpay API. Covered:
  - order + payload, and no secret in any response;
  - confirm: bad or foreign signature, not yet captured, captured, repeated;
  - webhook: bad or missing signature, wrong amount, `payment.failed`, `payment.captured`, repeated, unknown order;
  - VIP via `order.paid`; authorized payment captured by the server;
  - cancelled order paid later; 5-minute check; 24 h expiry with and without a payment;
  - Razorpay down → 502; dev mark-paid.
- App smoke test 297/297 and admin smoke test 321/321, without Razorpay keys (the old flow is unchanged).
- Admin search by Razorpay order id and payment id was checked on the test server.
- `npm run docs`: routes match the spec, 129 endpoints. API.md and API-app.md regenerated.
- **Not tested yet:** the real Razorpay test API. Do one test payment with the client's test keys after setup (section 8).

---

## 8. Test plan (after the keys are on the server)

1. **Coins:** buy the popular package with a Razorpay test card or test UPI id (Razorpay docs: "Test Card Details"). Check that the order is paid, the balance goes up and the wallet row says success.
2. **VIP:** buy VIP. Check that `/me` has `isVip: true`, `vipExpiresAt` is set and the badge shows.
3. **Close Checkout:** the order turns failed and no coins are added.
4. **Webhook:** Razorpay Dashboard → Webhooks → your webhook shows deliveries with response 200.
5. **QA without Checkout:** create an order, then mark-paid with the dev key. The coins are added the same way.

## Files

- New: `src/services/razorpay.js`, `src/routes/webhooks.js`, `scripts/razorpay-smoke.js`, `CHANGES-batch4.md`
- `src/services/payments.js`: Razorpay order, `providerPayload`, confirm, webhook handling, 5-minute check, expiry asks Razorpay first
- `src/app.js`: keeps the raw webhook body for the signature check
- `src/routes/index.js`, `src/routes/user.js`, `src/routes/dev.js`, `src/jobs/index.js`
- `src/config/env.js`, `.env.example`, `src/lib/errors.js`, `app.js` (startup log)
- `src/services/admin/payments.js`, `src/docs/openapi.js`, `src/docs/openapi-admin.js`, `API.md`, `API-app.md`, `package.json`
- sjoy-frontend: `src/app/(panel)/payments/page.tsx`
