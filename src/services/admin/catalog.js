// Prices and catalog from the panel: call rates, host share, VIP, room fee, app limits, coin packages,
// gifts and the home banners.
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
import { BANNER_ACTIONS } from '../banners.js';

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
    // Shown on the legal pages ({{supportEmail}}) and in the app.
    supportEmail: z
      .string('supportEmail must be text')
      .trim()
      .max(120, 'supportEmail can be at most 120 characters')
      .pipe(z.email('supportEmail must be an email address'))
      .nullable(),
    // The New tab: hosts approved in the last newHostDays days.
    newHostDays: wholeNumber('newHostDays', { max: 90 }),
    // Calls shorter than this cannot be rated.
    ratingMinCallSeconds: wholeNumber('ratingMinCallSeconds', { min: 0, max: 3600 }),
    hostMaxPhotos: wholeNumber('hostMaxPhotos', { max: 20 }),
    coverVideoMaxSeconds: wholeNumber('coverVideoMaxSeconds', { min: 5, max: 60 }),
    // Stage seats in each voice room. Fewer seats frees the seats that are gone in live rooms.
    roomStageSeats: wholeNumber('roomStageSeats', { max: 30 }),
    // Hidden as *** in room chat and notices (whole words, any case).
    chatBlockedWords: z
      .array(
        z.string('Each blocked word must be text').trim().min(1, 'A blocked word is empty').max(40, 'A blocked word can be at most 40 characters'),
        'chatBlockedWords must be a list',
      )
      .max(500, 'At most 500 blocked words')
      .transform((list) => [...new Map(list.map((w) => [w.toLowerCase(), w.toLowerCase()])).values()]),
  })
  .partial()
  .strict();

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

const isUrl = (s) => /^https?:\/\/[^\s]+$/i.test(s);
const urlField = (field) =>
  z
    .string(`${field} must be text`)
    .trim()
    .max(500, `${field} can be at most 500 characters`)
    .refine(isUrl, `${field} must be a link starting with https://`);

const flagFields = {
  isActive: z.boolean('isActive must be true or false'),
  sortOrder: wholeNumber('sortOrder', { min: 0, max: 9999 }),
};

// One kind of catalog row: its table, audit names, fields and the API <-> column mapping.
function catalog({ table, what, targetType, prefix, fields, defaults, columns, extra = null, touch = false }) {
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
      extra ? extra.counts() : null,
    ]);
    return rows.map((r) => ({
      id: toId(prefix, r.id),
      ...fromRow(r),
      ...(extra ? { [extra.name]: counts.get(r.id) ?? 0 } : {}),
      createdAt: iso(r.created_at),
    }));
  }
  const one = async (id) => (await list({ id }))[0];

  async function create(ctx, body) {
    const value = { ...defaults, ...parse(newSchema, body) };
    const id = await withTx(async (trx) => {
      const [newId] = await trx(table).insert({ ...toRow(value), created_at: new Date(), ...(touch ? { updated_at: new Date() } : {}) });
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
      await trx(table).where({ id }).update({ ...toRow(after), ...(touch ? { updated_at: new Date() } : {}) });
      await audit(trx, ctx, `${targetType}.update`, { targetType, targetId: id, details: { before, after } });
    });
    return one(id);
  }

  // Only for rows nothing else points to (banners).
  async function remove(ctx, idValue) {
    const id = catalogIdParam(prefix, idValue, what);
    await withTx(async (trx) => {
      const current = await trx(table).where({ id }).forUpdate().first();
      if (!current) throw notFound(`${what} not found`);
      await trx(table).where({ id }).del();
      await audit(trx, ctx, `${targetType}.delete`, { targetType, targetId: id, details: { before: fromRow(current) } });
    });
    return { ok: true };
  }

  return { list: async () => ({ items: await list() }), create, update, remove };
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
    // An emoji (at most 16 characters, counted the way MySQL counts them) or an image URL.
    icon: z
      .string('icon must be text')
      .trim()
      .min(1, 'icon is required')
      .refine((s) => (isUrl(s) ? s.length <= 500 : [...s].length <= 16), 'icon must be an emoji (at most 16 characters) or an image URL'),
    // A Lottie JSON file played when the gift is sent (upload it with POST /admin/uploads), or null.
    animationUrl: urlField('animationUrl').nullable(),
    priceCoins: wholeNumber('priceCoins', { max: 1_000_000 }),
    ...flagFields,
  },
  defaults: { animationUrl: null, isActive: true, sortOrder: 0 },
  columns: { name: 'name', icon: 'icon', animationUrl: 'animation_url', priceCoins: 'price_coins', isActive: 'is_active', sortOrder: 'sort_order' },
  // Times each gift was sent.
  extra: { name: 'sent', counts: countBy(() => db('gift_sends'), 'gift_id') },
});

// GET/POST /admin/coin-packages, PATCH /admin/coin-packages/:id
export const listCoinPackages = packagesCatalog.list;
export const createCoinPackage = async (ctx, body) => ({ package: await packagesCatalog.create(ctx, body) });
export const updateCoinPackage = async (ctx, id, body) => ({ package: await packagesCatalog.update(ctx, id, body) });

// Home screen banners in /config (active ones, in sortOrder). action: wallet, vip or match opens
// that screen; an https link opens in the browser; "" does nothing.
const bannersCatalog = catalog({
  table: 'banners',
  what: 'Banner',
  targetType: 'banner',
  prefix: PREFIX.banner,
  fields: {
    title: z.string('title must be text').trim().min(1, 'title is required').max(60, 'title can be at most 60 characters'),
    subtitle: z.string('subtitle must be text').trim().max(120, 'subtitle can be at most 120 characters'),
    imageUrl: urlField('imageUrl'),
    action: z
      .string('action must be text')
      .trim()
      .max(500, 'action can be at most 500 characters')
      .refine((s) => s === '' || BANNER_ACTIONS.includes(s) || /^https:\/\/[^\s]+$/i.test(s), `action must be ${BANNER_ACTIONS.join(', ')}, an https link, or empty`),
    ...flagFields,
  },
  defaults: { subtitle: '', action: '', isActive: true, sortOrder: 0 },
  columns: { title: 'title', subtitle: 'subtitle', imageUrl: 'image_url', action: 'action', isActive: 'is_active', sortOrder: 'sort_order' },
  touch: true,
});

// GET/POST /admin/banners, PATCH/DELETE /admin/banners/:id
export const listBanners = bannersCatalog.list;
export const createBanner = async (ctx, body) => ({ banner: await bannersCatalog.create(ctx, body) });
export const updateBanner = async (ctx, id, body) => ({ banner: await bannersCatalog.update(ctx, id, body) });
export const deleteBanner = bannersCatalog.remove;

// GET/POST /admin/gifts, PATCH /admin/gifts/:id
export const listGifts = giftsCatalog.list;
export const createGift = async (ctx, body) => ({ gift: await giftsCatalog.create(ctx, body) });
export const updateGift = async (ctx, id, body) => ({ gift: await giftsCatalog.update(ctx, id, body) });
