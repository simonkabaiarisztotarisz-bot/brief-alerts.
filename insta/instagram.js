// Posts a carousel to Instagram with the official API (and deletes a post when someone asks in Discord).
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
  if (method === 'GET' || method === 'DELETE') {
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
  let box;
  if (imageUrls.length === 1) {
    // one-photo posts (templates D-F) go up as a single image: a carousel needs at least 2
    const params = { image_url: imageUrls[0], caption };
    if (aiLabel) params.is_ai_generated = 'true';
    box = await ig('POST', `/${userId}/media`, params, token);
  } else {
    const children = [];
    for (const u of imageUrls) children.push((await ig('POST', `/${userId}/media`, { image_url: u, is_carousel_item: 'true' }, token)).id);
    for (const id of children) await waitReady(id, token);
    const params = { media_type: 'CAROUSEL', children: children.join(','), caption };
    if (aiLabel) params.is_ai_generated = 'true';
    box = await ig('POST', `/${userId}/media`, params, token);
  }
  await waitReady(box.id, token);
  const pub = await ig('POST', `/${userId}/media_publish`, { creation_id: box.id }, token);
  let permalink = '';
  try { permalink = (await ig('GET', `/${pub.id}`, { fields: 'permalink' }, token)).permalink || ''; } catch (_) {}
  return { id: pub.id, permalink };
}

// Deletes a post for good (a whole carousel, a photo or a reel).
// Instagram only allows this with a Facebook-login token (graph.facebook.com) that has the instagram_manage_contents permission.
async function deleteMedia({ token, mediaId }) {
  const d = await ig('DELETE', `/${mediaId}`, {}, token);
  if (d && d.success === false) throw new Error('Instagram: the post was not deleted');
  return d;
}

// Finds one of the account's posts by the code in its link (instagram.com/p/<code>/)
async function findMediaByCode({ token, userId, code }) {
  if (!userId) userId = (await whoAmI(token)).user_id;
  let after = '';
  for (let page = 0; page < 5; page++) {
    const d = await ig('GET', `/${userId}/media`, { fields: 'id,permalink', limit: '50', ...(after ? { after } : {}) }, token);
    const hit = (d.data || []).find(x => (x.permalink || '').includes('/' + code));
    if (hit) return hit;
    after = d.paging && d.paging.next && d.paging.cursors ? d.paging.cursors.after : '';
    if (!after) break;
  }
  return null;
}

// Can this token delete posts? { ok: true/false, granted: [...] } or { ok: null, why } if it couldn't tell
async function deletePermission(token) {
  if (hostFor(token) === 'graph.instagram.com') return { ok: false, why: "tokens that start with IG can't delete posts, only Facebook-login tokens can" };
  try {
    const d = await ig('GET', '/me/permissions', {}, token);
    const granted = (d.data || []).filter(p => p.status === 'granted').map(p => p.permission);
    return { ok: granted.includes('instagram_manage_contents'), granted };
  } catch (e) {
    try {
      const t = await ig('GET', '/debug_token', { input_token: token }, token);
      const granted = (t.data && t.data.scopes) || [];
      return { ok: granted.includes('instagram_manage_contents'), granted };
    } catch (_) { return { ok: null, why: e.message }; }
  }
}

module.exports = { publishCarousel, whoAmI, deleteMedia, findMediaByCode, deletePermission };
