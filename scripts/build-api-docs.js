// npm run docs
// 1. Checks that every route in src/routes is described in src/docs/openapi.js (and nothing extra).
// 2. Writes API.md (readable reference with parameters, example responses and error codes) and
//    API-app.md, the same without the admin panel API, for the mobile app teams.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openapi as spec, ERRORS, APP_OVERVIEW } from '../src/docs/openapi.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const routesDir = path.join(root, 'src', 'routes');
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

// ---------- 1. Routes vs spec ----------

function routesInCode() {
  const index = fs.readFileSync(path.join(routesDir, 'index.js'), 'utf8');
  const fileOf = Object.fromEntries([...index.matchAll(/import (\w+) from '\.\/(\w+\.js)'/g)].map((m) => [m[1], m[2]]));
  const mounts = [
    ...[...index.matchAll(/r\.use\('([^']+)',\s*(\w+)\)/g)].map((m) => [m[1], fileOf[m[2]]]),
    ...[...index.matchAll(/r\.use\((\w+)\)/g)].map((m) => ['', fileOf[m[1]]]),
  ];
  const found = new Set();
  const add = (method, prefix, p) => {
    let full = (prefix + p).replace(/:(\w+)/g, '{$1}');
    if (full.length > 1 && full.endsWith('/')) full = full.slice(0, -1);
    found.add(`${method.toUpperCase()} ${full || '/'}`);
  };
  for (const m of index.matchAll(/r\.(get|post|put|patch|delete)\('([^']*)'/g)) add(m[1], '', m[2]);
  for (const [prefix, file] of mounts) {
    if (!file) throw new Error(`Cannot find the file for mount ${prefix}`);
    const src = fs.readFileSync(path.join(routesDir, file), 'utf8');
    for (const m of src.matchAll(/router\.(get|post|put|patch|delete)\('([^']*)'/g)) add(m[1], prefix, m[2]);
  }
  return found;
}

const inSpec = new Set();
for (const [p, item] of Object.entries(spec.paths)) for (const m of METHODS) if (item[m]) inSpec.add(`${m.toUpperCase()} ${p}`);
const inCode = routesInCode();
const missing = [...inCode].filter((r) => !inSpec.has(r));
const extra = [...inSpec].filter((r) => !inCode.has(r));
if (missing.length || extra.length) {
  if (missing.length) console.error(`Routes not in src/docs/openapi.js:\n  ${missing.join('\n  ')}`);
  if (extra.length) console.error(`In src/docs/openapi.js but not in src/routes:\n  ${extra.join('\n  ')}`);
  process.exit(1);
}
console.log(`Routes match the spec (${inCode.size} endpoints).`);

// ---------- 2. API.md ----------

const schemas = spec.components.schemas;
const refName = (s) => s?.$ref?.split('/').pop();
const resolve = (s) => {
  while (s?.$ref) s = schemas[refName(s)];
  return s;
};
const cell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\n+/g, ' ');

function exampleOf(s) {
  s = resolve(s);
  if (!s) return null;
  if (s.example !== undefined) return s.example;
  if (s.const !== undefined) return s.const;
  if (s.allOf) return Object.assign({}, ...s.allOf.map(exampleOf));
  const alt = s.anyOf ?? s.oneOf;
  if (alt) return exampleOf(alt.find((x) => resolve(x)?.type !== 'null'));
  if (s.enum) return s.enum[0];
  const type = Array.isArray(s.type) ? s.type.find((t) => t !== 'null') : s.type;
  if (type === 'object' || s.properties) {
    return Object.fromEntries(Object.entries(s.properties ?? {}).map(([k, v]) => [k, exampleOf(v)]));
  }
  if (type === 'array') return [exampleOf(s.items)];
  return { string: 'string', integer: 0, number: 0, boolean: true }[type] ?? null;
}

const anchor = (name) => `#${name.toLowerCase()}`;
function typeLabel(s) {
  if (s.$ref) return `[${refName(s)}](${anchor(refName(s))})`;
  if (s.const !== undefined) return `"${s.const}"`;
  if (s.enum) return s.enum.map((v) => (v === null ? 'null' : `"${v}"`)).join(' | ');
  if (s.allOf) return s.allOf.map(typeLabel).join(' + ');
  if (s.anyOf ?? s.oneOf) return (s.anyOf ?? s.oneOf).map(typeLabel).join(' | ');
  if (s.format === 'binary') return 'file';
  const types = Array.isArray(s.type) ? s.type : [s.type ?? 'object'];
  return types.map((t) => (t === 'array' ? `${typeLabel(s.items)}[]` : t)).join(' | ');
}
function notesOf(s) {
  const n = [];
  if (s.description) n.push(s.description);
  if (s.minLength !== undefined || s.maxLength !== undefined) n.push(`${s.minLength ?? 0}-${s.maxLength ?? '∞'} characters`);
  if (s.minimum !== undefined || s.maximum !== undefined) n.push(`${s.minimum ?? '-∞'} to ${s.maximum ?? '∞'}`);
  if (s.default !== undefined) n.push(`default ${s.default}`);
  if (s.example !== undefined && s.example !== null && s.example !== '' && typeof s.example !== 'object' && !s.enum && s.const === undefined) {
    n.push(`e.g. \`${s.example}\``);
  }
  return n.join('; ');
}

// Rows for an object schema; nested inline objects are flattened as parent.child.
function rows(s, prefix = '') {
  if (s.allOf) return s.allOf.flatMap((x) => rows(resolve(x), prefix));
  const required = new Set(s.required ?? []);
  return Object.entries(s.properties ?? {}).flatMap(([name, p]) => {
    const full = prefix + name;
    const row = `| \`${full}\` | ${cell(typeLabel(p))} | ${required.has(name) ? 'yes' : 'no'} | ${cell(notesOf(p))} |`;
    return p.properties ? [row, ...rows(p, `${full}.`)] : [row];
  });
}
const table = (s) => ['| Field | Type | Required | Notes |', '| --- | --- | --- | --- |', ...rows(s)].join('\n');
const jsonBlock = (v) => `\`\`\`json\n${JSON.stringify(v, null, 2)}\n\`\`\``;

// Every schema the given part of the spec uses, following $refs (also inside other schemas).
function schemasUsedBy(value, found = new Set()) {
  if (Array.isArray(value)) {
    for (const v of value) schemasUsedBy(v, found);
  } else if (value && typeof value === 'object') {
    const name = refName(value);
    if (name && !found.has(name)) {
      found.add(name);
      schemasUsedBy(schemas[name], found);
    }
    for (const v of Object.values(value)) schemasUsedBy(v, found);
  }
  return found;
}

function render({ ops, schemaNames, errorCodes, intro, note, schemaOverrides = {} }) {
  const slugs = new Map();
  const slug = (text) => {
    const base = text.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
    const n = slugs.get(base) ?? 0;
    slugs.set(base, n + 1);
    return n ? `${base}-${n}` : base;
  };

  const out = [];
  out.push('# SJoy API reference', '');
  out.push(
    '> Generated from `src/docs/openapi.js` by `npm run docs`; do not edit by hand.',
    '> Interactive version (try requests): **https://sjoybackend.cyberimpulses.com/docs** · OpenAPI JSON for Postman: `/docs/openapi.json`',
  );
  if (note) out.push(`> ${note}`);
  out.push('', intro, '');

  out.push('## Endpoints', '');
  const anchors = new Map();
  for (const { name } of spec.tags) {
    const list = ops.filter((o) => o.op.tags[0] === name);
    if (!list.length) continue;
    out.push(`**${name}**`, '', '| Method | Path | What |', '| --- | --- | --- |');
    // Anchors are assigned in the same order as the headings below.
    for (const o of list) anchors.set(o, slug(o.heading));
    for (const o of list) out.push(`| ${o.method} | [\`${o.path}\`](#${anchors.get(o)}) | ${cell(o.op.summary)} |`);
    out.push('');
  }

  out.push('## Error codes', '', '| Code | HTTP | Meaning |', '| --- | --- | --- |');
  for (const code of errorCodes) {
    const [status, text] = ERRORS[code];
    out.push(`| \`${code}\` | ${status} | ${cell(text)} |`);
  }
  out.push('');

  for (const { name } of spec.tags) {
    const list = ops.filter((o) => o.op.tags[0] === name);
    if (!list.length) continue;
    out.push(`## ${name}`, '');
    for (const { op, heading } of list) {
      out.push(`### ${heading}`, '', op.description, '');
      const params = op.parameters ?? [];
      for (const where of ['path', 'query']) {
        const ps = params.filter((p) => p.in === where);
        if (!ps.length) continue;
        out.push(`**${where === 'path' ? 'Path' : 'Query'} parameters**`, '', '| Name | Type | Required | Notes |', '| --- | --- | --- | --- |');
        for (const p of ps) out.push(`| \`${p.name}\` | ${cell(typeLabel(p.schema))} | ${p.required ? 'yes' : 'no'} | ${cell([p.description, notesOf(p.schema)].filter(Boolean).join('; '))} |`);
        out.push('');
      }
      if (op.requestBody) {
        const [type, { schema }] = Object.entries(op.requestBody.content)[0];
        const label = type === 'multipart/form-data' ? 'multipart/form-data' : 'JSON';
        const variants = schema.oneOf ?? [schema];
        variants.forEach((v, i) => {
          out.push(`**Body (${label})${variants.length > 1 ? ` — option ${i + 1}` : ''}**`, '', table(resolve(v)), '');
          if (type === 'application/json') out.push(jsonBlock(exampleOf(v)), '');
        });
      }
      const ok = op.responses[200];
      const [ctype, media] = Object.entries(ok.content)[0];
      if (ctype !== 'application/json') {
        out.push(`**Response 200:** ${ok.description} (\`${Object.keys(ok.content).join('`, `')}\`)`, '');
      } else {
        const variants = media.schema.oneOf ?? [media.schema];
        out.push(`**Response 200**${media.schema.$ref ? ` — [${refName(media.schema)}](${anchor(refName(media.schema))})` : ''}${variants.length > 1 ? ' — one of:' : ''}`, '');
        for (const v of variants) {
          if (variants.length > 1) out.push(`*${refName(v) ?? 'variant'}*`, '');
          out.push(jsonBlock(variants.length === 1 && media.example !== undefined ? media.example : exampleOf(v)), '');
        }
      }
      const codes = op['x-error-codes'];
      if (codes.length) out.push(`**Errors:** ${codes.map((c) => `\`${c}\` (${ERRORS[c][0]})`).join(', ')}`, '');
    }
  }

  out.push('## Schemas', '');
  for (const name of schemaNames) {
    const s = schemaOverrides[name] ?? schemas[name];
    out.push(`### ${name}`, '');
    if (s.description) out.push(s.description, '');
    out.push(table(s), '');
  }
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

const ops = [];
for (const [p, item] of Object.entries(spec.paths)) {
  for (const m of METHODS) if (item[m]) ops.push({ method: m.toUpperCase(), path: `/v1${p === '/' ? '' : p}`, op: item[m] });
}
for (const o of ops) o.heading = `${o.method} ${o.path} — ${o.op.summary}`;

// The app teams' copy: no /admin routes, and only the schemas and error codes the rest uses.
const isAdmin = (o) => o.path.startsWith('/v1/admin');
const appOps = ops.filter((o) => !isAdmin(o));
const appSchemas = schemasUsedBy(appOps.map((o) => o.op));
const codesOf = (list) => new Set(list.flatMap((o) => o.op['x-error-codes']));
const appCodes = codesOf(appOps);
const adminOnlyCodes = codesOf(ops.filter(isAdmin));
const appErrorCodes = Object.keys(ERRORS).filter((c) => appCodes.has(c) || !adminOnlyCodes.has(c));
// The Error schema lists every code; the app copy lists only the app's.
const appError = structuredClone(schemas.Error);
const codeField = appError.properties?.error?.properties?.code;
if (!codeField?.enum) throw new Error('Error schema changed: update the API-app.md code list in build-api-docs.js');
codeField.enum = codeField.enum.filter((c) => appErrorCodes.includes(c));

fs.writeFileSync(
  path.join(root, 'API.md'),
  render({ ops, schemaNames: Object.keys(schemas), errorCodes: Object.keys(ERRORS), intro: spec.info.description }),
);
fs.writeFileSync(
  path.join(root, 'API-app.md'),
  render({
    ops: appOps,
    schemaNames: Object.keys(schemas).filter((n) => appSchemas.has(n)),
    errorCodes: appErrorCodes,
    intro: APP_OVERVIEW,
    note: 'For the mobile apps: everything except the admin panel API (`/v1/admin/*`).',
    schemaOverrides: { Error: appError },
  }),
);
console.log(`Wrote API.md (${ops.length} endpoints) and API-app.md (${appOps.length} endpoints, without the admin API).`);
