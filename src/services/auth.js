import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { isSupportedCountry, getCountryCallingCode } from 'libphonenumber-js';
import { db } from '../db/knex.js';
import { env } from '../config/env.js';
import { AppError, validation, unauthorized, tooManyRequests, accountDeleted, termsNotAccepted } from '../lib/errors.js';
import { z, parse, digitString } from '../lib/validate.js';
import { addSeconds } from '../lib/time.js';
import { withTx } from '../lib/tx.js';
import { phoneFingerprint } from '../lib/secretBox.js';
import { account } from './serializers.js';
import { termsVersion } from './legal.js';
import { sendOtpSms } from './sms.js';

const OTP_TTL_SECONDS = 300;

// TESTING ONLY (SIGNUP_BONUS_COINS, development server): the new account starts with free coins,
// with a wallet row so the balance adds up.
async function giveSignupBonus(trx, userId, now) {
  const coins = env.signupBonusCoins;
  await trx('users').where({ id: userId }).update({ coin_balance: coins });
  await trx('wallet_ledger').insert({
    user_id: userId,
    type: 'correction',
    direction: 'credit',
    coins,
    title: 'Welcome bonus (test)',
    status: 'success',
    ref_type: 'signup_bonus',
    ref_id: userId,
    idempotency_key: `signup_bonus:${userId}`,
    created_at: now,
    updated_at: now,
  });
}
const OTP_MAX_SENDS_PER_HOUR = 5;
const OTP_MAX_ATTEMPTS = 5;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const otpHash = (dialCode, phone, code) =>
  crypto.createHmac('sha256', env.otpSecret).update(`${dialCode}:${phone}:${code}`).digest('hex');

const phoneSchema = z.object({
  countryIso: z.string({ message: 'countryIso is required' }),
  dialCode: digitString('dialCode'),
  phone: digitString('phone'),
});

// Account key is dialCode + phone. Rules from the API contract.
export function parsePhone(body) {
  const { countryIso, dialCode, phone } = parse(phoneSchema, body);
  const iso = countryIso.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(iso) || !isSupportedCountry(iso)) throw validation('Select a valid country');
  if (!/^\d{1,4}$/.test(dialCode) || getCountryCallingCode(iso) !== dialCode) {
    throw validation('Country code does not match the selected country');
  }
  if (!/^\d+$/.test(phone) || phone.startsWith('0')) throw validation('Enter a valid mobile number');
  if (iso === 'IN') {
    if (!/^[6-9]\d{9}$/.test(phone)) throw validation('Enter a valid mobile number');
  } else if (phone.length < 6 || phone.length > 15 || dialCode.length + phone.length > 15) {
    throw validation('Enter a valid mobile number');
  }
  return { countryIso: iso, dialCode, phone };
}

// Codes have a purpose: 'login' (POST /auth/otp/*) or 'delete' (account deletion without the app).
// A code only works for its own purpose. The hourly limit per number counts both.
export async function checkSendLimit(dialCode, phone) {
  const { n } = await db('otp_codes')
    .where({ dial_code: dialCode, phone })
    .andWhere('created_at', '>', addSeconds(new Date(), -3600))
    .count({ n: '*' })
    .first();
  if (n >= OTP_MAX_SENDS_PER_HOUR) throw tooManyRequests('Too many codes requested. Try again in an hour.');
}

export async function issueCode(dialCode, phone, purpose) {
  const now = new Date();
  const code = env.otpDevCode ?? String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  await db('otp_codes').insert({
    dial_code: dialCode,
    phone,
    purpose,
    code_hash: otpHash(dialCode, phone, code),
    expires_at: addSeconds(now, OTP_TTL_SECONDS),
    created_at: now,
  });
  await sendOtpSms({ dialCode, phone, code, purpose });
  return { sent: true, expiresInSeconds: OTP_TTL_SECONDS };
}

export async function sendOtp(body) {
  const { dialCode, phone } = parsePhone(body);
  await checkSendLimit(dialCode, phone);
  return issueCode(dialCode, phone, 'login');
}

// Checks a code against the newest one of that purpose for the number, counting the attempt.
// Returns the code row (not used up yet: call burnCode once everything else is checked).
export async function matchCode(dialCode, phone, code, purpose) {
  if (!/^\d{6}$/.test(code)) throw validation('Enter the 6-digit code');
  const otp = await db('otp_codes').where({ dial_code: dialCode, phone, purpose }).orderBy('id', 'desc').first();
  const now = new Date();
  if (!otp || otp.consumed_at) throw new AppError(401, 'OTP_INVALID', 'Incorrect code');
  if (new Date(otp.expires_at) <= now) throw new AppError(401, 'OTP_EXPIRED', 'Code expired. Request a new one.');

  // Count the attempt before comparing, in one statement. Parallel guesses each need their own
  // row update, so they cannot all slip past the limit by reading the same old count.
  const counted = await db('otp_codes')
    .where({ id: otp.id })
    .andWhere('attempts', '<', OTP_MAX_ATTEMPTS)
    .increment('attempts', 1);
  if (!counted) throw tooManyRequests('Too many wrong attempts. Request a new code.');

  const expected = Buffer.from(otp.code_hash, 'hex');
  const actual = Buffer.from(otpHash(dialCode, phone, code), 'hex');
  if (!crypto.timingSafeEqual(expected, actual)) throw new AppError(401, 'OTP_INVALID', 'Incorrect code');
  return otp;
}

// Uses the code up. The WHERE makes a second concurrent request fail.
export async function burnCode(otp) {
  const burned = await db('otp_codes').where({ id: otp.id }).whereNull('consumed_at').update({ consumed_at: new Date() });
  if (!burned) throw new AppError(401, 'OTP_INVALID', 'Incorrect code');
}

export function signAccessToken(userId, sessionId) {
  return jwt.sign({ sid: sessionId }, env.jwtAccessSecret, {
    subject: String(userId),
    expiresIn: env.accessTokenTtlSeconds,
    algorithm: 'HS256',
  });
}

async function createSession(userId) {
  const refreshToken = crypto.randomBytes(48).toString('base64url');
  const now = new Date();
  const [sessionId] = await db('sessions').insert({
    user_id: userId,
    refresh_hash: sha256(refreshToken),
    expires_at: addSeconds(now, env.refreshTokenTtlDays * 86400),
    last_used_at: now,
    created_at: now,
  });
  return { sessionId, refreshToken };
}

export async function verifyOtp(body) {
  const { countryIso, dialCode, phone } = parsePhone(body);
  const { code, acceptTerms = false } = parse(
    z.object({ code: digitString('code'), acceptTerms: z.boolean('acceptTerms must be true or false').optional() }),
    body,
  );
  const otp = await matchCode(dialCode, phone, code, 'login');
  const now = new Date();
  // A new account needs the Terms accepted. Asked before the code is burned, so the app can show
  // the checkbox and send the same code again (only after a right code, so no one learns from it
  // whether a number has an account).
  if (!acceptTerms && !(await db('users').where({ dial_code: dialCode, phone }).first('id'))) throw termsNotAccepted();
  await burnCode(otp);

  let user = await db('users').where({ dial_code: dialCode, phone }).first();
  // true only when this login created the account (sign-up).
  let isNewUser = false;
  if (!user) {
    // A suspended or blocked account that was deleted keeps its number blocked, also after the
    // number itself was removed (eraseDeletedAccounts keeps only this fingerprint).
    if (await db('users').where({ reserved_phone_hash: phoneFingerprint(dialCode, phone) }).first('id')) throw accountDeleted();
    try {
      await withTx(async (trx) => {
        const [id] = await trx('users').insert({
          country_iso: countryIso,
          dial_code: dialCode,
          phone,
          terms_version: termsVersion(),
          terms_accepted_at: now,
          created_at: now,
          updated_at: now,
        });
        if (env.signupBonusCoins > 0) await giveSignupBonus(trx, id, now);
      });
      isNewUser = true;
    } catch (err) {
      if (err.code !== 'ER_DUP_ENTRY') throw err;
    }
    user = await db('users').where({ dial_code: dialCode, phone }).first();
  }

  // Only a suspended or blocked account that was deleted keeps its number (see deleteAccount).
  if (user.status === 'deleted') throw accountDeleted();
  // An existing account that ticked the box accepts the current Terms (if it had not yet).
  if (!isNewUser && acceptTerms && (user.terms_version ?? 0) < termsVersion()) {
    await db('users').where({ id: user.id }).update({ terms_version: termsVersion(), terms_accepted_at: now });
    user = await db('users').where({ id: user.id }).first();
  }

  const { sessionId, refreshToken } = await createSession(user.id);
  return { accessToken: signAccessToken(user.id, sessionId), refreshToken, isNewUser, account: account(user) };
}

export async function refresh(body) {
  const { refreshToken } = parse(z.object({ refreshToken: z.string().min(1, 'refreshToken is required') }), body);
  const oldHash = sha256(refreshToken);
  const session = await db('sessions').where({ refresh_hash: oldHash }).first();
  const now = new Date();
  if (!session || session.revoked_at || new Date(session.expires_at) <= now) throw unauthorized();

  // Rotate: the old refresh token stops working.
  const next = crypto.randomBytes(48).toString('base64url');
  const updated = await db('sessions')
    .where({ id: session.id, refresh_hash: oldHash })
    .whereNull('revoked_at')
    .update({
      refresh_hash: sha256(next),
      last_used_at: now,
      expires_at: addSeconds(now, env.refreshTokenTtlDays * 86400),
    });
  if (!updated) throw unauthorized();
  return { accessToken: signAccessToken(session.user_id, session.id), refreshToken: next };
}

export async function logout(sessionId) {
  await db('sessions').where({ id: sessionId }).whereNull('revoked_at').update({ revoked_at: new Date() });
  await db('devices').where({ session_id: sessionId }).del();
  return { ok: true };
}

// Hourly housekeeping. OTP rows are only needed for the 1-hour send limit; sessions are kept
// a week after they expire or are revoked.
export async function cleanupTick() {
  const now = new Date();
  await db('otp_codes').where('created_at', '<', addSeconds(now, -86400)).del();
  const weekAgo = addSeconds(now, -7 * 86400);
  await db('sessions')
    .where((w) => w.where('expires_at', '<', weekAgo).orWhere('revoked_at', '<', weekAgo))
    .del();
}

// Used by HTTP middleware and the socket handshake.
export async function verifyAccessToken(token) {
  if (!token) throw unauthorized();
  let payload;
  try {
    payload = jwt.verify(token, env.jwtAccessSecret, { algorithms: ['HS256'] });
  } catch {
    throw unauthorized();
  }
  const userId = Number(payload.sub);
  const sessionId = Number(payload.sid);
  if (!Number.isSafeInteger(userId) || !Number.isSafeInteger(sessionId)) throw unauthorized();
  const session = await db('sessions').where({ id: sessionId }).first('user_id', 'revoked_at');
  if (!session || session.revoked_at || session.user_id !== userId) throw unauthorized();
  const user = await db('users').where({ id: userId }).first();
  if (!user) throw unauthorized();
  return { user, sessionId };
}
