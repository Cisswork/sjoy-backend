// /account/delete: delete an account in a browser or WebView, without the app (Play Store asks for
// this). Plain HTML forms, no scripts: number -> SMS code -> confirm. The same service as
// POST /v1/account-deletion/*, so the same rules: the account is deleted like DELETE /me.
import express, { Router } from 'express';
import { getCountries, getCountryCallingCode } from 'libphonenumber-js';
import { AppError } from '../lib/errors.js';
import { perIp, MINUTE, HOUR } from '../middleware/rateLimit.js';
import { sendDeletionCode, confirmDeletion } from '../services/accountDeletion.js';
import { escapeHtml as esc, htmlPage } from '../services/legal.js';

const CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const TITLE = 'Delete your SJoy account';

function send(res, inner, status = 200) {
  res.status(status).set({ 'Content-Security-Policy': CSP, 'Cache-Control': 'no-store' }).type('html').send(htmlPage(TITLE, inner));
}

const errorBox = (message) => (message ? `<p class="error" role="alert">${esc(message)}</p>` : '');
const digits = (v, max) => String(v ?? '').replace(/[\s+\-()]/g, '').slice(0, max);
const phoneFields = (f) => `<input type="hidden" name="dialCode" value="${esc(f.dialCode)}"><input type="hidden" name="phone" value="${esc(f.phone)}">`;
const MORE = '<p class="note">Read <a href="/pages/delete-account">what is deleted and what we keep</a>.</p>';

function numberStep(res, { dialCode = '91', phone = '', error = '' } = {}, status = 200) {
  send(
    res,
    `<h1>${TITLE}</h1>
<p>Enter the mobile number of your SJoy account. We send a 6-digit code to it by SMS.</p>
${errorBox(error)}<form method="post" action="/account/delete/code">
<div class="field row">
<div class="cc"><label for="dialCode">Code</label><input type="tel" id="dialCode" name="dialCode" value="${esc(dialCode)}" inputmode="numeric" maxlength="5" required></div>
<div class="num"><label for="phone">Mobile number</label><input type="tel" id="phone" name="phone" value="${esc(phone)}" inputmode="numeric" maxlength="16" autocomplete="tel-national" required></div>
</div>
<button class="btn" type="submit">Send code</button>
</form>
${MORE}`,
    status,
  );
}

function codeStep(res, f, { error = '', status = 200 } = {}) {
  send(
    res,
    `<h1>${TITLE}</h1>
<p>If an SJoy account uses <strong>+${esc(f.dialCode)} ${esc(f.phone)}</strong>, we sent it a 6-digit code. It works for 5 minutes.</p>
${errorBox(error)}<form method="post" action="/account/delete/confirm">
${phoneFields(f)}
<div class="field"><label for="code">Code</label><input type="text" id="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required></div>
<div class="field"><label class="check"><input type="checkbox" name="confirm" value="yes" required><span>I understand that my account is deleted now and cannot be restored. Coins and unpaid earnings are lost.</span></label></div>
<button class="btn danger" type="submit">Delete my account</button>
</form>
<div class="actions" style="margin-top:12px">
<form method="post" action="/account/delete/code">${phoneFields(f)}<button class="btn plain" type="submit">Send a new code</button></form>
<a href="/account/delete">Use another number</a>
</div>
${MORE}`,
    status,
  );
}

function doneStep(res) {
  send(
    res,
    `<h1>Your account is deleted</h1>
<div class="done"><p style="margin:0">Your SJoy account was deleted. You are logged out on every phone and your profile was removed.</p></div>
<p>As the IT Rules, 2021 require, your number, chats, ID documents and payout details are kept for 180 days, then deleted. Payment records are kept as tax law requires, without your name.</p>
<p class="note">You can close this page.</p>`,
  );
}

// The form has a dial code; the API also wants the country. The number is what counts.
function phoneBody(form) {
  const dialCode = digits(form.dialCode, 4);
  const phone = digits(form.phone, 15);
  const countryIso = getCountries().find((c) => getCountryCallingCode(c) === dialCode) ?? '';
  return { countryIso, dialCode, phone };
}

const tooManyPage = (req, res) => numberStep(res, { error: 'Too many tries. Please try again later.' }, 429);

export function deleteAccountWeb() {
  const router = Router();
  router.use(express.urlencoded({ extended: false, limit: '10kb' }));

  router.get('/', (req, res) => numberStep(res));

  router.post('/code', perIp(20, HOUR, tooManyPage), async (req, res, next) => {
    const f = phoneBody(req.body ?? {});
    if (!f.countryIso) return numberStep(res, { ...f, error: 'Enter a valid country code, like 91 for India.' }, 400);
    try {
      await sendDeletionCode(f);
      return codeStep(res, f);
    } catch (err) {
      if (err instanceof AppError) return numberStep(res, { ...f, error: err.message }, err.status);
      return next(err);
    }
  });

  router.post('/confirm', perIp(60, 15 * MINUTE, tooManyPage), async (req, res, next) => {
    const f = phoneBody(req.body ?? {});
    if (!f.countryIso || !f.phone) return numberStep(res, { ...f, error: 'Enter your number again.' }, 400);
    if (req.body?.confirm !== 'yes') return codeStep(res, f, { error: 'Tick the box to confirm.', status: 400 });
    try {
      await confirmDeletion({ ...f, code: digits(req.body?.code, 6), confirm: true });
      return doneStep(res);
    } catch (err) {
      if (err instanceof AppError) return codeStep(res, f, { error: err.message, status: err.status });
      return next(err);
    }
  });

  return router;
}
