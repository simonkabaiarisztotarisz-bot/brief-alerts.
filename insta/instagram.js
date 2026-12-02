// Posts a carousel to Instagram with the official API.
// Works with both kinds of token Meta gives out:
//   - Instagram tokens (start with "IG")  → graph.instagram.com
//   - Facebook / system-user tokens (start with "EAA", from "API setup with Unified login") → graph.facebook.com
// Instagram downloads each picture from a public link, so the slides are first put on
// a branch of your GitHub repo (see hostImages in post-maker.js).
'use strict';
const VER = process.env.IG_API_VERSION || 'v25.0';
const hostFor = (token) => process.env.IG_API_HOST || (/^IG/.test(String(token || '')) ? 'graph.instagram.com' : 'graph.facebook.com');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function ig(method, route, params, token) {
  const url = new URL(`https://${hostFor(token)}/${VER}${route}`);
  const opts = { method, signal: AbortSignal.timeout(90000) };
  if (method === 'GET') {
    for (const [k, v] of Object.entries(params || {})) url.searchParams.set(k, v);
    url.searchParams.set('access_token', token);
  } else {
    opts.body = new URLSearchParams({ ...params, access_token: token });
  }
  const r = await fetch(url, opts);
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.error) {
    const e = d.error || {};
    const msg = e.error_user_msg || e.message || `HTTP ${r.status}`;
    const err = new Error(`Instagram: ${msg}${e.code ? ` (code ${e.code})` : ''}`);
    err.code = e.code; err.expired = e.code === 190;
    throw err;
  }
  return d;
}

// Finds the Instagram account the token belongs to: { user_id, username }
async function whoAmI(token, userId = process.env.IG_USER_ID) {
  if (userId) {
    const d = await ig('GET', `/${userId}`, { fields: 'username' }, token);
    return { user_id: userId, username: d.username };
  }
  if (hostFor(token) === 'graph.instagram.com') return ig('GET', '/me', { fields: 'user_id,username' }, token);
  const pages = await ig('GET', '/me/accounts', { fields: 'instagram_business_account{id,username}' }, token);
  const acct = (pages.data || []).map(p => p.instagram_business_account).find(Boolean);
  if (!acct) throw new Error('Instagram: could not find the Instagram account for this token. Add an IG_USER_ID secret (the number shown next to the account in the Meta app).');
  return { user_id: acct.id, username: acct.username };
}

async function waitReady(id, token, maxMs = 150000) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    const s = await ig('GET', `/${id}`, { fields: 'status_code,status' }, token);
    if (s.status_code === 'FINISHED' || s.status_code === 'PUBLISHED') return;
    if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw new Error(`Instagram could not use the picture (${s.status || s.status_code})`);
    await sleep(4000);
  }
  throw new Error('Instagram took too long to get the pictures ready');
}

async function publishCarousel({ token, userId, imageUrls, caption, aiLabel = false }) {
  if (!userId) userId = (await whoAmI(token)).user_id;
  const children = [];
  for (const u of imageUrls) children.push((await ig('POST', `/${userId}/media`, { image_url: u, is_carousel_item: 'true' }, token)).id);
  for (const id of children) await waitReady(id, token);
  const params = { media_type: 'CAROUSEL', children: children.join(','), caption };
  if (aiLabel) params.is_ai_generated = 'true';
  const box = await ig('POST', `/${userId}/media`, params, token);
  await waitReady(box.id, token);
  const pub = await ig('POST', `/${userId}/media_publish`, { creation_id: box.id }, token);
  let permalink = '';
  try { permalink = (await ig('GET', `/${pub.id}`, { fields: 'permalink' }, token)).permalink || ''; } catch (_) {}
  return { id: pub.id, permalink };
}

module.exports = { publishCarousel, whoAmI };
