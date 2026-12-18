// Account deletion without the app: the owner proves the number with an SMS code, then the account
// is deleted exactly like DELETE /me (profile cleared at once, the rest erased after 180 days).
// Used by POST /v1/account-deletion/* and the web page /account/delete (Play Store asks for a way
// to delete an account on the web). Suspended and blocked accounts can delete too.
import { db } from '../db/knex.js';
import { AppError, notFound, payoutPending } from '../lib/errors.js';
import { z, parse, digitString } from '../lib/validate.js';
import { iso } from './serializers.js';
import { parsePhone, checkSendLimit, issueCode, matchCode, burnCode } from './auth.js';
import { deleteAccount } from './profile.js';

const OTP_TTL_SECONDS = 300;

const liveAccount = (dialCode, phone) => db('users').where({ dial_code: dialCode, phone }).whereNot({ status: 'deleted' }).first();

// POST /account-deletion/code. The answer is the same whether or not the number has an account,
// so nobody learns from it who uses SJoy. A code is sent only when there is an account to delete.
export async function sendDeletionCode(body) {
  const { dialCode, phone } = parsePhone(body);
  await checkSendLimit(dialCode, phone);
  if (!(await liveAccount(dialCode, phone))) return { sent: true, expiresInSeconds: OTP_TTL_SECONDS };
  return issueCode(dialCode, phone, 'delete');
}

const confirmSchema = z.object({
  code: digitString('code'),
  confirm: z.literal(true, 'Confirm that you want to delete the account (confirm: true)'),
});

// POST /account-deletion/confirm. Checks first, so a code is used up only by a real deletion.
export async function confirmDeletion(body) {
  const { dialCode, phone } = parsePhone(body);
  const { code } = parse(confirmSchema, body);
  const otp = await matchCode(dialCode, phone, code, 'delete');
  const user = await liveAccount(dialCode, phone);
  // Deleted meanwhile (in the app, or a second tab).
  if (!user) throw notFound('No SJoy account uses this number');
  if (await db('payout_requests').where({ host_id: user.id, status: 'pending' }).first('id')) throw payoutPending();
  await burnCode(otp);
  try {
    await deleteAccount(user);
  } catch (err) {
    // Lost a race with DELETE /me: it is deleted all the same.
    if (!(err instanceof AppError && err.code === 'ACCOUNT_DELETED')) throw err;
  }
  const after = await db('users').where({ id: user.id }).first('deleted_at');
  return { ok: true, deletedAt: iso(after.deleted_at) };
}
