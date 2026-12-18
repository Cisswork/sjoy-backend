// Prices and catalog from the panel: call rates, host share, VIP, room fee, coin packages, gifts.
// Calls, room entries, gifts and orders keep the price they started with; changes apply to new ones.
import { db } from '../../db/knex.js';
import { notFound, validation } from '../../lib/errors.js';
import { z, parse } from '../../lib/validate.js';
import { parseId, toId, PREFIX } from '../../lib/ids.js';
import { withTx } from '../../lib/tx.js';
import { iso } from '../serializers.js';
import { getSettings, updateSettings } from '../settings.js';
import { audit } from './audit.js';
import { announceRoomSettings } from '../rooms.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Only the fields that really change, as { before, after }. Throws when nothing changes.
function diff(current, patch) {
  const before = {};
  const after = {};
  for (const [k, v] of Object.entries(patch)) {
    if (!same(current[k], v)) {
      before[k] = current[k];
      after[k] = v;
    }
  }
  if (!Object.keys(after).length) throw validation('Nothing changed');
  return { before, after };
}

const wholeNumber = (field, { min = 1, max }) =>
  z
    .number({ message: `${field} must be a number` })
    .int(`${field} must be a whole number`)
    .min(min, `${field} must be at least ${min}`)
    .max(max, `${field} can be at most ${max.toLocaleString('en-IN')}`);

// ---------- Settings ----------

const settingsSchema = z
  .object({
    voiceCoinsPerMinute: wholeNumber('voiceCoinsPerMinute', { max: 10000 }),
    videoCoinsPerMinute: wholeNumber('videoCoinsPerMinute', { max: 10000 }),
    hostSharePercent: wholeNumber('hostSharePercent', { min: 0, max: 100 }),
    vipName: z.string('vipName must be text').trim().min(1, 'vipName is required').max(30, 'vipName can be at most 30 characters'),
    vipPriceInr: wholeNumber('vipPriceInr', { max: 100000 }),
    vipValidityDays: wholeNumber('vipValidityDays', { max: 3650 }),
    vipBenefits: z
      .array(
        z.string('Each VIP benefit must be text').trim().min(1, 'A VIP benefit is empty').max(120, 'A VIP benefit can be at most 120 characters'),
        'vipBenefits must be a list',
      )
      .min(1, 'Add at least one VIP benefit')
      .max(10, 'At most 10 VIP benefits'),
    // null: paid rooms are free to enter.
    roomEntryFeeCoins: wholeNumber('roomEntryFeeCoins', { max: 100000 }).nullable(),
    // null: no limit.
    roomListenerLimit: wholeNumber('roomListenerLimit', { min: 2, max: 10000 }).nullable(),
    roomVipSeats: wholeNumber('roomVipSeats', { min: 0, max: 10000 }),
    termsUrl: pageUrl('termsUrl'),
    privacyUrl: pageUrl('privacyUrl'),
    guidelinesUrl: pageUrl('guidelinesUrl'),
    supportEmail: z
      .string('supportEmail must be text')
      .trim()
      .max(120, 'supportEmail can be at most 120 characters')
      .pipe(z.email('supportEmail must be an email address'))
      .nullable(),
  })
  .partial()
  .strict();

// A link the app opens. https only; null removes it.
function pageUrl(field) {
  return z
    .string(`${field} must be text`)
    .trim()
    .max(500, `${field} can be at most 500 characters`)
    .refine((v) => {
      try {
        return new URL(v).protocol === 'https:';
      } catch {
        return false;
      }
    }, `${field} must be a full https:// link`)
    .nullable();
}

// Rules that need more than one setting, checked on the values after the change.
function checkTogether(s) {
  if (Number.isInteger(s.roomListenerLimit) && s.roomVipSeats >= s.roomListenerLimit) {
    throw validation('roomVipSeats must be less than roomListenerLimit');
  }
}

// GET /admin/settings
export async function adminSettings() {
  const [settings, row] = await Promise.all([getSettings(), db('settings').max({ at: 'updated_at' }).first()]);
  return { settings, updatedAt: iso(row?.at) };
}

// PATCH /admin/settings. Send only the settings to change.
export async function patchSettings(ctx, body) {
  const patch = parse(settingsSchema, body);
  if (!Object.keys(patch).length) throw validation('Send at least one setting');
  const old = await withTx(async (trx) => {
    const current = await getSettings(trx);
    const { before, after } = diff(current, patch);
    checkTogether({ ...current, ...after });
    await updateSettings(after, trx);
    await audit(trx, ctx, 'settings.update', { details: { before, after } });
    return current;
  });
  // Live rooms whose fee or seats changed get room.updated.
  await announceRoomSettings(old, await getSettings());
  return adminSettings();
}

// ---------- Coin packages and gifts ----------
// Both are hidden (isActive false), never deleted: orders and sent gifts point to them.
// The API names (priceInr, isActive, ...) are used in the audit log too.

function catalogIdParam(prefix, value, what) {
  const id = parseId(prefix, value);
  if (!id) throw notFound(`${what} not found`);
  return id;
}

const flagFields = {
  isActive: z.boolean('isActive must be true or false'),
  sortOrder: wholeNumber('sortOrder', { min: 0, max: 9999 }),
};

// One kind of catalog row: its table, audit names, fields and the API <-> column mapping.
function catalog({ table, what, targetType, prefix, fields, defaults, columns, extra }) {
  const keys = Object.keys(columns);
  const newSchema = z
    .object(fields)
    .partial(Object.fromEntries(Object.keys(defaults).map((k) => [k, true])))
    .strict();
  const patchSchema = z.object(fields).partial().strict();
  const fromRow = (r) =>
    Object.fromEntries(keys.map((k) => [k, typeof defaults[k] === 'boolean' ? !!r[columns[k]] : r[columns[k]]]));
  const toRow = (v) =>
    Object.fromEntries(
      Object.entries(v).map(([k, x]) => [columns[k], typeof x === 'boolean' ? (x ? 1 : 0) : x]),
    );

  async function list(where = {}) {
    const [rows, counts] = await Promise.all([
      db(table).where(where).orderBy([{ column: 'sort_order' }, { column: 'id' }]),
      extra.counts(),
    ]);
    return rows.map((r) => ({
      id: toId(prefix, r.id),
      ...fromRow(r),
      [extra.name]: counts.get(r.id) ?? 0,
      createdAt: iso(r.created_at),
    }));
  }
  const one = async (id) => (await list({ id }))[0];

  async function create(ctx, body) {
    const value = { ...defaults, ...parse(newSchema, body) };
    const id = await withTx(async (trx) => {
      const [newId] = await trx(table).insert({ ...toRow(value), created_at: new Date() });
      await audit(trx, ctx, `${targetType}.create`, {
        targetType,
        targetId: newId,
        details: { after: value },
      });
      return newId;
    });
    return one(id);
  }

  async function update(ctx, idValue, body) {
    const id = catalogIdParam(prefix, idValue, what);
    const patch = parse(patchSchema, body);
    if (!Object.keys(patch).length) throw validation('Send at least one field to change');
    await withTx(async (trx) => {
      const current = await trx(table).where({ id }).forUpdate().first();
      if (!current) throw notFound(`${what} not found`);
      const { before, after } = diff(fromRow(current), patch);
      await trx(table).where({ id }).update(toRow(after));
      await audit(trx, ctx, `${targetType}.update`, { targetType, targetId: id, details: { before, after } });
    });
    return one(id);
  }

  return { list: async () => ({ items: await list() }), create, update };
}

const countBy = (q, column) => async () => {
  const rows = await q().groupBy(column).select(column).count({ n: '*' });
  return new Map(rows.map((r) => [r[column], Number(r.n)]));
};

const packagesCatalog = catalog({
  table: 'coin_packages',
  what: 'Coin package',
  targetType: 'package',
  prefix: PREFIX.package,
  fields: {
    coins: wholeNumber('coins', { max: 1_000_000 }),
    priceInr: wholeNumber('priceInr', { max: 100_000 }),
    isPopular: z.boolean('isPopular must be true or false'),
    ...flagFields,
  },
  defaults: { isPopular: false, isActive: true, sortOrder: 0 },
  columns: { coins: 'coins', priceInr: 'price_inr', isPopular: 'is_popular', isActive: 'is_active', sortOrder: 'sort_order' },
  // Paid orders per package.
  extra: { name: 'sold', counts: countBy(() => db('payment_orders').where({ status: 'paid' }).whereNotNull('package_id'), 'package_id') },
});

const giftsCatalog = catalog({
  table: 'gifts',
  what: 'Gift',
  targetType: 'gift',
  prefix: PREFIX.gift,
  fields: {
    name: z.string('name must be text').trim().min(1, 'name is required').max(40, 'name can be at most 40 characters'),
    // An emoji. Counted in characters the way MySQL counts them.
    icon: z
      .string('icon must be text')
      .trim()
      .min(1, 'icon is required')
      .refine((s) => [...s].length <= 16, 'icon can be at most 16 characters'),
    priceCoins: wholeNumber('priceCoins', { max: 1_000_000 }),
    ...flagFields,
  },
  defaults: { isActive: true, sortOrder: 0 },
  columns: { name: 'name', icon: 'icon', priceCoins: 'price_coins', isActive: 'is_active', sortOrder: 'sort_order' },
  // Times each gift was sent.
  extra: { name: 'sent', counts: countBy(() => db('gift_sends'), 'gift_id') },
});

// GET/POST /admin/coin-packages, PATCH /admin/coin-packages/:id
export const listCoinPackages = packagesCatalog.list;
export const createCoinPackage = async (ctx, body) => ({ package: await packagesCatalog.create(ctx, body) });
export const updateCoinPackage = async (ctx, id, body) => ({ package: await packagesCatalog.update(ctx, id, body) });

// GET/POST /admin/gifts, PATCH /admin/gifts/:id
export const listGifts = giftsCatalog.list;
export const createGift = async (ctx, body) => ({ gift: await giftsCatalog.create(ctx, body) });
export const updateGift = async (ctx, id, body) => ({ gift: await giftsCatalog.update(ctx, id, body) });
