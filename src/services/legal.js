// Legal pages (Terms, Privacy Policy, Community Guidelines, Host Agreement, Delete Account).
// Admins write them in a small Markdown subset; the app opens them as web pages
// (GET /pages/<slug>, for a WebView) or reads them as JSON (GET /v1/pages/<slug>).
// The Markdown is rendered here with every character escaped first, so a page can never carry
// HTML or scripts of its own.
import { db } from '../db/knex.js';
import { env } from '../config/env.js';
import { notFound, validation } from '../lib/errors.js';
import { z, parse } from '../lib/validate.js';
import { toId, PREFIX } from '../lib/ids.js';
import { withTx } from '../lib/tx.js';
import { iso, setCurrentTermsVersion } from './serializers.js';
import { getSettings } from './settings.js';
import { LEGAL_SLUGS } from '../db/legal-defaults.js';

export { LEGAL_SLUGS };

// Pages whose acceptance is recorded: users accept the Terms (with the Privacy Policy) when they
// sign up, hosts the Host Agreement when they apply.
export const ACCEPTED_PAGES = Object.freeze(['terms', 'host-agreement']);

export const pageUrl = (slug) => `${env.publicBaseUrl}/pages/${slug}`;

// ---------- Current versions (in memory) ----------
// GET /me says whether the user must accept new Terms, so it needs the version without a query.
// Loaded at start, after every admin save, and every minute (jobs) in case of another process.
const versions = { terms: 1, 'host-agreement': 1 };

export async function refreshLegalVersions() {
  try {
    const rows = await db('legal_pages').whereIn('slug', ACCEPTED_PAGES).select('slug', 'version');
    for (const r of rows) versions[r.slug] = r.version;
    setCurrentTermsVersion(versions.terms);
  } catch (err) {
    console.error('[legal] could not read page versions:', err.message);
  }
  return { ...versions };
}

export const termsVersion = () => versions.terms;

// For GET /config: the pages the app opens in a WebView, and the versions to accept.
export const legalLinks = () => ({
  termsUrl: pageUrl('terms'),
  privacyUrl: pageUrl('privacy'),
  guidelinesUrl: pageUrl('guidelines'),
  hostAgreementUrl: pageUrl('host-agreement'),
  deleteAccountUrl: pageUrl('delete-account'),
  termsVersion: versions.terms,
  hostAgreementVersion: versions['host-agreement'],
});
export const hostAgreementVersion = () => versions['host-agreement'];

// ---------- Markdown subset ----------
// # / ## / ### headings, paragraphs (blank line between), "- " or "* " lists, "1. " lists,
// --- line, **bold**, *italic*, [text](https://… or mailto:…), and {{supportEmail}}
// (the support email from Settings; "the SJoy support team" while none is set).

export const escapeHtml = (s) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function inline(text, vars) {
  let s = escapeHtml(text);
  s = s.replace(/\{\{supportEmail\}\}/g, () =>
    vars.supportEmail ? `<a href="mailto:${escapeHtml(vars.supportEmail)}">${escapeHtml(vars.supportEmail)}</a>` : 'the SJoy support team',
  );
  // Links: only https:// and mailto:. The text was escaped above, so quotes cannot break out.
  s = s.replace(/\[([^\]]+)\]\(((?:https:\/\/|mailto:)[^\s)]+)\)/g, (_, label, href) => `<a href="${href}">${label}</a>`);
  s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, '$1<em>$2</em>');
  return s;
}

export function renderMarkdown(md, vars = {}) {
  const lines = String(md ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let para = [];
  let list = null; // { tag, items }
  const flushPara = () => {
    if (para.length) out.push(`<p>${para.map((l) => inline(l, vars)).join('<br>')}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list) out.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(i, vars)}</li>`).join('')}</${list.tag}>`);
    list = null;
  };
  for (const raw of lines) {
    const line = raw.trimEnd();
    const trimmed = line.trim();
    let m;
    if (!trimmed) {
      flushPara();
      flushList();
    } else if ((m = /^(#{1,3})\s+(.+)$/.exec(trimmed))) {
      flushPara();
      flushList();
      const level = m[1].length === 3 ? 3 : 2; // # and ## -> h2, ### -> h3 (the page title is the h1)
      out.push(`<h${level}>${inline(m[2], vars)}</h${level}>`);
    } else if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
      flushPara();
      flushList();
      out.push('<hr>');
    } else if ((m = /^[-*]\s+(.+)$/.exec(trimmed)) || (m = /^\d{1,3}[.)]\s+(.+)$/.exec(trimmed))) {
      flushPara();
      const tag = /^\d/.test(trimmed) ? 'ol' : 'ul';
      if (list && list.tag !== tag) flushList();
      list ??= { tag, items: [] };
      list.items.push(m[1]);
    } else if (list && /^\s{2,}\S/.test(line)) {
      // An indented line continues the last list item.
      list.items[list.items.length - 1] += ` ${trimmed}`;
    } else {
      flushList();
      para.push(trimmed);
    }
  }
  flushPara();
  flushList();
  return out.join('\n');
}

const fmtDate = (d) =>
  new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });

// A whole web page for a WebView or a browser: no scripts, no outside files, readable on a phone,
// dark mode. The legal pages and the account deletion page (/account/delete) use it.
export function htmlPage(title, inner) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(title)} · SJoy</title>
<style>
:root{--bg:#fff;--fg:#1f2937;--muted:#6b7280;--line:#e5e7eb;--link:#a21caf;--field:#fff;--danger:#dc2626;--danger-bg:#fef2f2;--ok-bg:#f0fdf4}
@media (prefers-color-scheme:dark){:root{--bg:#0f0f17;--fg:#e5e7eb;--muted:#9ca3af;--line:#2a2a3a;--link:#e879f9;--field:#181824;--danger:#f87171;--danger-bg:#2a1416;--ok-bg:#10241a}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Noto Sans",Arial,sans-serif;-webkit-text-size-adjust:100%}
main{max-width:720px;margin:0 auto;padding:24px 20px 48px}
h1{font-size:1.6rem;line-height:1.25;margin:0 0 4px}
.meta{color:var(--muted);font-size:.85rem;margin:0 0 24px;padding-bottom:16px;border-bottom:1px solid var(--line)}
h2{font-size:1.2rem;margin:28px 0 8px}
h3{font-size:1.05rem;margin:20px 0 6px}
h4{font-size:1rem;margin:16px 0 4px}
p{margin:0 0 12px}
ul,ol{margin:0 0 12px;padding-left:1.4em}
li{margin:4px 0}
a{color:var(--link);word-break:break-word}
hr{border:0;border-top:1px solid var(--line);margin:24px 0}
label{display:block;font-weight:600;font-size:.9rem;margin:0 0 6px}
input[type=text],input[type=tel]{width:100%;font:inherit;color:var(--fg);background:var(--field);border:1px solid var(--line);border-radius:10px;padding:10px 12px}
input:focus{outline:2px solid var(--link);outline-offset:1px}
.row{display:flex;gap:10px}.row .cc{flex:0 0 92px}.row .num{flex:1}
.field{margin:0 0 16px}
.check{display:flex;gap:10px;align-items:flex-start;font-weight:400;font-size:.95rem}
.check input{margin-top:5px;width:18px;height:18px;flex:none}
.btn{display:inline-block;font:inherit;font-weight:600;border:0;border-radius:10px;padding:11px 18px;cursor:pointer;text-decoration:none;background:var(--link);color:#fff}
.btn.danger{background:var(--danger);color:#fff}
.btn.plain{background:none;color:var(--link);padding:11px 0}
.box{border:1px solid var(--line);border-radius:14px;padding:16px;margin:0 0 20px}
.error{background:var(--danger-bg);color:var(--danger);border-radius:10px;padding:10px 12px;margin:0 0 16px}
.done{background:var(--ok-bg);border-radius:14px;padding:16px;margin:0 0 20px}
.note{color:var(--muted);font-size:.9rem}
.actions{display:flex;flex-wrap:wrap;gap:12px;align-items:center}
</style>
</head>
<body>
<main>
${inner}
</main>
</body>
</html>`;
}

// The Delete account page leads to the page that deletes an account without the app.
const DELETE_CTA = `<div class="box"><p>Want to delete your account now? You do not need the app.</p><p style="margin:0"><a class="btn danger" href="/account/delete">Delete my account</a></p></div>`;

export function pageDocument(page, bodyHtml) {
  return htmlPage(
    page.title,
    `<h1>${escapeHtml(page.title)}</h1>
<p class="meta">Last updated ${escapeHtml(fmtDate(page.updated_at))} · Version ${page.version}</p>
${page.slug === 'delete-account' ? `${DELETE_CTA}\n` : ''}${bodyHtml}`,
  );
}

// ---------- Reading ----------

function slugOf(value) {
  if (!LEGAL_SLUGS.includes(value)) throw notFound('Page not found');
  return value;
}

const findPage = (slug) => db('legal_pages').where({ slug }).first();

function summary(p) {
  return { slug: p.slug, title: p.title, url: pageUrl(p.slug), version: p.version, updatedAt: iso(p.updated_at) };
}

async function vars() {
  const s = await getSettings();
  return { supportEmail: s.supportEmail };
}

// GET /v1/pages
export async function listPages() {
  const rows = await db('legal_pages').whereIn('slug', LEGAL_SLUGS);
  const bySlug = new Map(rows.map((r) => [r.slug, r]));
  return { items: LEGAL_SLUGS.filter((s) => bySlug.has(s)).map((s) => summary(bySlug.get(s))) };
}

// GET /v1/pages/:slug. html is the page body (no <html> wrapper), for apps that show it natively.
export async function getPage(slugParam) {
  const p = await findPage(slugOf(slugParam));
  if (!p) throw notFound('Page not found');
  return { ...summary(p), html: renderMarkdown(p.content, await vars()) };
}

// GET /pages/:slug: the whole HTML document, or null when there is no such page.
export async function pageHtml(slugParam) {
  if (!LEGAL_SLUGS.includes(slugParam)) return null;
  const p = await findPage(slugParam);
  if (!p) return null;
  return pageDocument(p, renderMarkdown(p.content, await vars()));
}

// ---------- Admin ----------

async function adminPage(p) {
  const html = renderMarkdown(p.content, await vars());
  const editor = p.updated_by ? await db('admins').where({ id: p.updated_by }).first('id', 'name') : null;
  return {
    ...summary(p),
    content: p.content,
    html,
    document: pageDocument(p, html),
    acceptance: ACCEPTED_PAGES.includes(p.slug),
    updatedBy: editor ? { id: toId(PREFIX.admin, editor.id), name: editor.name } : null,
  };
}

export async function adminListPages() {
  const rows = await db('legal_pages').whereIn('slug', LEGAL_SLUGS);
  const bySlug = new Map(rows.map((r) => [r.slug, r]));
  return {
    items: LEGAL_SLUGS.filter((s) => bySlug.has(s)).map((s) => ({ ...summary(bySlug.get(s)), acceptance: ACCEPTED_PAGES.includes(s) })),
  };
}

export async function adminGetPage(slugParam) {
  const p = await findPage(slugOf(slugParam));
  if (!p) throw notFound('Page not found');
  return adminPage(p);
}

const pageSchema = z.object({
  title: z.string('title is required').trim().min(2, 'Title must be at least 2 characters').max(120, 'Title can be at most 120 characters'),
  content: z
    .string('content is required')
    .max(100_000, 'The page can be at most 100,000 characters')
    .refine((s) => s.trim().length >= 20, 'Write the page (at least 20 characters)'),
  // Terms and Host Agreement: true asks every user (or host) to accept this text again.
  newVersion: z.boolean('newVersion must be true or false').optional(),
});

// PUT /admin/pages/:slug. audit(trx, ...) is passed in by the admin service.
export async function adminSavePage(slugParam, body, { adminId, audit }) {
  const slug = slugOf(slugParam);
  const { title, content, newVersion = false } = parse(pageSchema, body);
  if (newVersion && !ACCEPTED_PAGES.includes(slug)) throw validation('Only the Terms and the Host Agreement have versions to accept');
  const saved = await withTx(async (trx) => {
    const p = await trx('legal_pages').where({ slug }).forUpdate().first();
    if (!p) throw notFound('Page not found');
    const version = newVersion ? p.version + 1 : p.version;
    await trx('legal_pages').where({ slug }).update({ title, content, version, updated_at: new Date(), updated_by: adminId });
    await audit(trx, {
      before: { title: p.title, version: p.version, length: p.content.length },
      after: { title, version, length: content.length },
      newVersion,
    });
    return trx('legal_pages').where({ slug }).first();
  });
  await refreshLegalVersions();
  return adminPage(saved);
}
