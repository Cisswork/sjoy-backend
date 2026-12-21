// Promo banners for the app's Popular and New tabs, written in the admin panel (Prices & settings
// -> Banners). /config sends the active ones in order.
import { db } from '../db/knex.js';
import { toId, PREFIX } from '../lib/ids.js';

// What a tap does: open the wallet, VIP or random match screen, or a web page.
export const BANNER_ACTIONS = Object.freeze(['wallet', 'vip', 'match']);

export const serializeBanner = (b) => ({
  id: toId(PREFIX.banner, b.id),
  title: b.title,
  subtitle: b.subtitle,
  imageUrl: b.image_url,
  action: b.action,
});

export async function activeBanners() {
  const rows = await db('banners').where({ is_active: true }).orderBy([{ column: 'sort_order' }, { column: 'id' }]);
  return rows.map(serializeBanner);
}
