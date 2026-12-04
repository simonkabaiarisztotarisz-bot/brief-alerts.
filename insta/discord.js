// Small Discord bot helper. Uses the normal web API (no always-on bot needed):
// send the preview, add ✅/❌, and read who reacted (and who replied asking for changes) on the next run.
'use strict';
const fs = require('fs');
const path = require('path');
const API = 'https://discord.com/api/v10';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function discord(token) {
  async function call(method, route, body, isForm) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const headers = { Authorization: `Bot ${token}`, 'User-Agent': 'BriefPostBot (https://briefworldnews.org, 1.0)' };
      if (body && !isForm) headers['Content-Type'] = 'application/json';
      const r = await fetch(API + route, { method, headers, body: isForm ? body : body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60000) });
      if (r.status === 429) { const j = await r.json().catch(() => ({})); await sleep((Number(j.retry_after) || 1) * 1000 + 300); continue; }
      if (r.status === 204) return null;
      const txt = await r.text();
      if (!r.ok) throw new Error(`Discord said ${r.status} for ${method} ${route.split('?')[0].replace(/\d{15,}/g, '…')}: ${txt.slice(0, 200)}`);
      return txt ? JSON.parse(txt) : null;
    }
    throw new Error('Discord kept rate limiting us');
  }
  const enc = encodeURIComponent;
  return {
    me: () => call('GET', '/users/@me'),
    channel: (ch) => call('GET', `/channels/${ch}`),
    send(ch, payload, files = []) {
      if (!files.length) return call('POST', `/channels/${ch}/messages`, payload);
      const fd = new FormData();
      fd.append('payload_json', JSON.stringify({ ...payload, attachments: files.map((f, i) => ({ id: i, filename: path.basename(f) })) }));
      files.forEach((f, i) => fd.append(`files[${i}]`, new Blob([fs.readFileSync(f)], { type: 'image/jpeg' }), path.basename(f)));
      return call('POST', `/channels/${ch}/messages`, fd, true);
    },
    react: (ch, msg, emoji) => call('PUT', `/channels/${ch}/messages/${msg}/reactions/${enc(emoji)}/@me`),
    reactors: (ch, msg, emoji) => call('GET', `/channels/${ch}/messages/${msg}/reactions/${enc(emoji)}?limit=100`),
    message: (ch, msg) => call('GET', `/channels/${ch}/messages/${msg}`),
    // up to 100 messages that came after `after` (used to find replies to the drafts)
    messages: (ch, after) => call('GET', `/channels/${ch}/messages?limit=100${after ? '&after=' + after : ''}`),
    edit: (ch, msg, payload) => call('PATCH', `/channels/${ch}/messages/${msg}`, payload),
    remove: (ch, msg) => call('DELETE', `/channels/${ch}/messages/${msg}`),
    unreact: (ch, msg, emoji) => call('DELETE', `/channels/${ch}/messages/${msg}/reactions/${enc(emoji)}/@me`),
    reply: (ch, msg, content) => call('POST', `/channels/${ch}/messages`, {
      content: content.slice(0, 1900), message_reference: { message_id: msg, fail_if_not_exists: false }, allowed_mentions: { parse: [] },
    }),
  };
}

// Discord wants a new bot to sign in through the live connection once before it posts.
// This does that one time (Node 22 has WebSocket built in).
function gatewayHello(token) {
  if (typeof WebSocket === 'undefined') return Promise.resolve(false);
  return new Promise((resolve) => {
    let ws;
    const done = (ok) => { clearTimeout(timer); try { ws.close(); } catch (_) {} resolve(ok); };
    const timer = setTimeout(() => done(false), 20000);
    try { ws = new WebSocket('wss://gateway.discord.gg/?v=10&encoding=json'); } catch (_) { return done(false); }
    ws.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
      if (m.op === 10) ws.send(JSON.stringify({ op: 2, d: { token, intents: 0, properties: { os: 'linux', browser: 'brief-post-bot', device: 'brief-post-bot' } } }));
      else if (m.op === 0 && m.t === 'READY') done(true);
      else if (m.op === 9) done(false);
    };
    ws.onerror = () => done(false);
    ws.onclose = () => done(false);
  });
}

module.exports = { discord, gatewayHello };
