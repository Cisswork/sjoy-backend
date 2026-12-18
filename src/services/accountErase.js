// 180 days after an account is deleted, the erase job removes what was kept for that time.
// The IT Rules 2021 ask for an account's details to be kept 180 days after it is closed; after
// that there is no reason to keep personal data. Erased:
//   - the phone number (a suspended or blocked account keeps only its keyed fingerprint, so the
//     number still cannot sign up again);
//   - every chat with the account, its messages and voice note files (for both people);
//   - KYC: the ID document files, and the name and gender on the applications;
//   - the UPI / bank details of its payouts;
//   - its Help & Support tickets, blocks (both ways) and old logins.
// Kept, without a name ("Deleted user"): coin and earnings ledgers, payments, payouts (amounts),
// calls, rooms, gifts and reports, which tax law and safety reviews need.
import fs from 'node:fs/promises';
import path from 'node:path';
import { db } from '../db/knex.js';
import { env } from '../config/env.js';
import { phoneFingerprint } from '../lib/secretBox.js';

export const DELETED_KEEP_DAYS = 180;
const BATCH = 200;

// A stored private file, only inside storage/private.
function privatePath(stored) {
  if (!stored) return null;
  const base = path.resolve(env.privateDir);
  const file = path.resolve(base, stored);
  return file.startsWith(base + path.sep) ? file : null;
}

async function eraseAccount(u) {
  const voiceFiles = await db.transaction(async (trx) => {
    // Lock the row; skip it if something else changed it meanwhile.
    const row = await trx('users').where({ id: u.id, status: 'deleted' }).whereNull('erased_at').forUpdate().first('id', 'dial_code', 'phone');
    if (!row) return null;

    const convIds = (await trx('conversations').where({ user_a_id: u.id }).orWhere({ user_b_id: u.id }).select('id')).map((c) => c.id);
    let voice = [];
    if (convIds.length) {
      voice = (await trx('messages').whereIn('conversation_id', convIds).whereNotNull('voice_file').select('voice_file')).map((m) => m.voice_file);
      await trx('messages').whereIn('conversation_id', convIds).del();
      await trx('conversations').whereIn('id', convIds).del();
    }
    await trx('support_tickets').where({ user_id: u.id }).del(); // messages go with them (cascade)
    await trx('blocks').where({ blocker_id: u.id }).orWhere({ blocked_id: u.id }).del();
    await trx('sessions').where({ user_id: u.id }).del();
    await trx('host_verifications').where({ user_id: u.id }).update({ full_name: 'Deleted user', gender: null, identity_file: '', age_proof_file: '' });
    await trx('payout_requests').where({ host_id: u.id }).update({ details: '' });

    const reserved = !row.phone.startsWith('x');
    await trx('users')
      .where({ id: u.id })
      .update({
        deleted_phone: null,
        ...(reserved ? { phone: `x${u.id}`, reserved_phone_hash: phoneFingerprint(row.dial_code, row.phone) } : {}),
        // The real time, also when a test runs the job as of a later date.
        erased_at: new Date(),
        updated_at: new Date(),
      });
    return voice;
  });
  if (voiceFiles === null) return false;

  // Files after the commit: a failed transaction leaves them in place.
  for (const f of voiceFiles) {
    const file = privatePath(f);
    if (file) await fs.rm(file, { force: true }).catch(() => {});
  }
  const kycDir = privatePath(`kyc/${u.id}`);
  if (kycDir) await fs.rm(kycDir, { recursive: true, force: true }).catch(() => {});
  return true;
}

// Hourly job. Erases accounts deleted more than DELETED_KEEP_DAYS before `now`. One account that
// fails is logged and tried again next time; it does not stop the others. Returns how many.
export async function eraseDeletedAccounts(now = new Date()) {
  const cutoff = new Date(now.getTime() - DELETED_KEEP_DAYS * 86_400_000);
  let erased = 0;
  let after = 0;
  for (;;) {
    const rows = await db('users')
      .where({ status: 'deleted' })
      .whereNull('erased_at')
      .where('deleted_at', '<=', cutoff)
      .where('id', '>', after)
      .orderBy('id')
      .limit(BATCH)
      .select('id');
    for (const u of rows) {
      try {
        if (await eraseAccount(u)) erased++;
      } catch (err) {
        console.error(`[erase] account ${u.id}:`, err.message);
      }
    }
    if (rows.length < BATCH) return erased;
    after = rows[rows.length - 1].id;
  }
}
