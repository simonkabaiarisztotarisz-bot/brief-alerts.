#!/usr/bin/env node
// ══════════════════════════════════════════════════════════════════════
//  BRIEF — INSTAGRAM POST MAKER
//  Runs right after breaking-alerts.js. It only goes after stories that are trending or likely to go viral:
//    - breaking alerts the AI rates 7+/10 for viral potential, or that match what people search on Google right now
//    - every 2 hours it also checks Google Trends for a trending story that fits Brief
//  For the story it picks, it:
//    1. reads the news articles about it
//    2. has the AI write the slides + caption (facts from the articles only)
//    3. checks every number against the articles and fixes or removes misses
//    4. makes the slides in the next template (A → B → C → A …)
//    5. sends a preview to your Discord channel with ✅ and ❌ under it
//  Tap ✅ and the next run posts it to Instagram. Tap ❌ to skip it.
//  Max 2 posts a day, at least 3 hours apart, only between 7 AM and 10:59 PM.
//
//  Settings (GitHub secrets / environment variables — never paste keys in here):
//    DISCORD_BOT_TOKEN      the bot's token (Discord Developer Portal → Bot)
//    DISCORD_CHANNEL_ID     channel where previews go
//    IG_ACCESS_TOKEN        Instagram token (Meta app dashboard → Generate token)
//    GROQ_API_KEY           same Groq key the alerts use
//  Optional:
//    IG_USER_ID             found automatically if left empty
//    DISCORD_APPROVER_IDS   only these Discord user IDs can approve (comma list)
//    MAX_POSTS_PER_DAY (2) MIN_HOURS_BETWEEN_POSTS (3) POST_HOURS (7-22)
//    POST_MIN_SCORE (7) VIRAL_MIN_SCORE (7) TREND_MIN_TRAFFIC (200) TREND_CHECK_HOURS (2)
//    USE_TRENDS (true) MAX_DRAFTS_PER_DAY (4)
//    DRAFT_EXPIRE_HOURS (12) USE_ARTICLE_PHOTOS (true) AUTO_POST (false) AI_LABEL (false)
//
//  Run:
//    node insta/post-maker.js                 normal run (after the alerts check)
//    node insta/post-maker.js --check         tests your keys and says what's missing
//    node insta/post-maker.js --sample        sends a sample post to Discord (never posts)
//    MODE=trend node insta/post-maker.js      looks for a trending story right now (skips the 2-hour wait)
//    node insta/post-maker.js --url <link>    makes a draft from any article
//    node insta/post-maker.js --url <link> --dry   same, but only saves the slides to ./out
// ══════════════════════════════════════════════════════════════════════
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { gatherSources, fetchImage } = require('./sources');
const { writePost, buildCaption, groqJSON } = require('./writer');
const { pickModels, usedModel } = require('./groq');
const { getTrends, matchTrends, fmtTraffic } = require('./trends');
const { discord, gatewayHello } = require('./discord');
const { publishCarousel, whoAmI } = require('./instagram');
const { renderPost, TEMPLATES } = require('./render');

const num = (v, d) => { const n = Number(v); return v !== undefined && v !== '' && Number.isFinite(n) && n >= 0 ? n : d; };
const bool = (v, d) => (v === undefined || v === '' ? d : /^(1|true|yes|on)$/i.test(String(v)));
const argv = process.argv.slice(2);
const ARGS = new Set(argv);
const argVal = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] || '' : ''; };
// Any setting can be temporary: "0 until 2026-12-03" means 0 until that date (Eastern time), then back to normal
const todayET = new Intl.DateTimeFormat('en-CA', { timeZone: process.env.TIMEZONE || 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
for (const [k, v] of Object.entries(process.env)) {
  const m = String(v).match(/^\s*(.*?)\s+until\s+(\d{4}-\d{2}-\d{2})\s*$/i);
  if (m) { if (todayET < m[2]) process.env[k] = m[1]; else delete process.env[k]; }
}
const [H0, H1] = String(process.env.POST_HOURS || '7-22').split('-').map(Number);

const CFG = {
  stateFile: process.env.STATE_FILE || 'breaking-state.json',
  groqKey: process.env.GROQ_API_KEY || '',
  botToken: process.env.DISCORD_BOT_TOKEN || '',
  channel: process.env.DISCORD_CHANNEL_ID || '',
  approvers: (process.env.DISCORD_APPROVER_IDS || '').split(',').map(s => s.trim()).filter(Boolean),
  igToken: process.env.IG_ACCESS_TOKEN || '',
  igUser: process.env.IG_USER_ID || '',
  maxPerDay: num(process.env.MAX_POSTS_PER_DAY, 2),
  gapHours: num(process.env.MIN_HOURS_BETWEEN_POSTS, 3),
  maxDraftsPerDay: num(process.env.MAX_DRAFTS_PER_DAY, 4),
  expireHours: num(process.env.DRAFT_EXPIRE_HOURS, 12),
  storyMaxAgeHours: num(process.env.STORY_MAX_AGE_HOURS, 6),
  viralMin: num(process.env.VIRAL_MIN_SCORE, 7),
  trendMinTraffic: num(process.env.TREND_MIN_TRAFFIC, 200), // Google's feed shows early counts like 200+, 500+, 1000+
  scoutEveryHours: num(process.env.TREND_CHECK_HOURS, 2),
  useTrends: bool(process.env.USE_TRENDS, true),
  usePhotos: bool(process.env.USE_ARTICLE_PHOTOS, true),
  autoPost: bool(process.env.AUTO_POST, false),
  aiLabel: bool(process.env.AI_LABEL, false),
  tz: process.env.TIMEZONE || 'America/New_York',
  branch: process.env.IMAGE_BRANCH || 'ig-media',
  url: (argVal('--url') || process.env.MANUAL_URL || '').trim(),
  mode: ARGS.has('--check') ? 'check' : ARGS.has('--sample') ? 'sample' : String(process.env.MODE || 'normal').trim().toLowerCase(),
  dry: ARGS.has('--dry'),
};
const TEMPLATE_NAMES = { A: 'swap style', B: 'newspaper style', C: 'D.C. style' };
const HOUR = 3600 * 1000;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ── state (shared file with breaking-alerts.js) ───────────────────
function loadState() { try { return JSON.parse(fs.readFileSync(CFG.stateFile, 'utf8')); } catch (_) { return {}; } }
function saveState(s) { try { fs.writeFileSync(CFG.stateFile, JSON.stringify(s)); } catch (e) { log('could not save state:', e.message); } }
function insta(s) {
  s.insta = s.insta || {};
  for (const k of ['queue', 'drafts', 'posted']) if (!Array.isArray(s.insta[k])) s.insta[k] = [];
  return s.insta;
}
function prune(I) {
  const now = Date.now();
  I.queue = I.queue.filter(q => now - q.ts < 24 * HOUR);
  I.drafts = I.drafts.filter(d => now - d.createdAt < 7 * 24 * HOUR);
  I.posted = I.posted.filter(p => now - p.at < 30 * 24 * HOUR);
}

const dayKey = (t = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: CFG.tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));
const hourNow = () => Number(new Intl.DateTimeFormat('en-US', { timeZone: CFG.tz, hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
const timeET = (t) => new Date(t).toLocaleTimeString('en-US', { timeZone: CFG.tz, hour: 'numeric', minute: '2-digit' });
const postsToday = (I) => I.posted.filter(p => dayKey(p.at) === dayKey()).length;
const draftsToday = (I) => I.drafts.filter(d => !d.sample && dayKey(d.createdAt) === dayKey()).length;
const lastPostAt = (I) => Math.max(0, ...I.posted.map(p => p.at));

function nextTemplate(I) {
  const last = [...I.posted].sort((a, b) => b.at - a.at)[0];
  const base = last ? TEMPLATES.indexOf(last.template) : -1;
  const waiting = I.drafts.filter(d => !d.sample && (d.status === 'pending' || d.status === 'approved')).length;
  return TEMPLATES[(base + 1 + waiting) % TEMPLATES.length];
}
const freshQueue = (I) => I.queue.filter(q => Date.now() - q.ts < CFG.storyMaxAgeHours * HOUR && (q.tries || 0) < 2 && !q.done);
// how likely a story is to take off: the AI's viral score, whether people are searching it right now, and how big it is
function buzz(q) {
  const top = (q.trending || [])[0];
  return (q.viral || 0) * 10 + (top ? 20 + Math.min(20, Math.log10(Math.max(10, top.traffic)) * 4) : 0) + (q.score || 0) * 3;
}
function pickStory(I, trends) {
  const ok = [];
  for (const q of freshQueue(I)) {
    if (trends && !q.trending) q.trending = matchTrends([q.headline, q.summary, ...(q.keywords || [])].join(' '), trends);
    const viral = (q.viral || 0) >= CFG.viralMin, trending = (q.trending || []).length > 0, huge = (q.score || 0) >= 9;
    if (viral || trending || huge) ok.push(q);
    else if (!q.skipLogged) { q.skipLogged = true; log(`not trending or viral enough for Instagram (viral ${q.viral || '?'}/10): ${q.headline}`); }
  }
  ok.sort((a, b) => buzz(b) - buzz(a) || b.ts - a.ts);
  return ok[0];
}
const scoutDue = (I) => CFG.useTrends && Date.now() - (I.lastScout || 0) >= CFG.scoutEveryHours * HOUR && hourNow() >= H0 && hourNow() <= H1;

// Looks at what's trending on Google right now and asks the AI which one would make a great Brief post
let scoutNote = '';
async function scoutTrends(I, state) {
  I.lastScout = Date.now();
  const trends = await getTrends(state);
  const used = new Set(I.drafts.filter(d => Date.now() - d.createdAt < 3 * 24 * HOUR).flatMap(d => (d.trending || [])).map(t => String(t).toLowerCase()));
  const cands = (trends.google || []).filter(t => t.news.length && t.traffic >= CFG.trendMinTraffic && Date.now() - t.started < 24 * HOUR && !used.has(t.term.toLowerCase()))
    .sort((a, b) => b.traffic - a.traffic || b.started - a.started).slice(0, 20);
  if (!cands.length) { scoutNote = 'nothing on Google Trends is big enough right now'; log('trend check: ' + scoutNote); return null; }
  const list = cands.map((t, i) => `${i + 1}. "${t.term}" (${fmtTraffic(t.traffic)} searches) — news: ${t.news.slice(0, 3).map(n => `${n.title} [${n.source}]`).join(' | ')}`).join('\n');
  const r = await groqJSON(CFG.groqKey, [
    { role: 'system', content: 'You pick stories for Brief (@brief_world_news), a news Instagram account for teens that wants posts to go viral. Return JSON only.' },
    { role: 'user', content: `These searches are trending on Google in the US right now, with the news stories behind them:\n${list}\n\nRate each one. "fit" = true only if it's a real news story with clear facts that a teen news account can explain (world events, tech, science, money, school, big moments with famous people, internet culture, huge sports news like a record or a star's big move). fit = false for game scores and match results, pure celebrity gossip or rumors, lottery numbers, weather forecasts, product deals, deaths of private people, and anything graphic.\n"viral" = 1-10, how likely teens are to share, comment on or save a post about it.\n"importance" = 1-10, how much it matters.\nReturn {"ratings": [{"n": 1, "fit": true, "viral": 8, "importance": 6, "headline": "clear neutral headline from the news titles, max 90 characters", "keywords": ["2-4 search terms"]}]}` },
  ], { maxTokens: 2500, temperature: 0 });
  const picks = (Array.isArray(r.ratings) ? r.ratings : [])
    .map(x => ({ ...x, t: cands[Number(x.n) - 1] }))
    .filter(x => x.t && x.fit === true && Number(x.viral) >= CFG.viralMin && Number(x.importance) >= 4)
    .sort((a, b) => (b.viral * 10 + b.importance * 3 + Math.log10(b.t.traffic)) - (a.viral * 10 + a.importance * 3 + Math.log10(a.t.traffic)));
  if (!picks.length) { scoutNote = 'nothing trending right now fits Brief and could go viral'; log('trend check: ' + scoutNote); return null; }
  const p = picks[0];
  log(`trend check picked "${p.t.term}" (${fmtTraffic(p.t.traffic)} searches, viral ${p.viral}/10)`);
  const story = {
    id: 't' + Date.now().toString(36), ts: Date.now(), kind: 'trend', score: Number(p.importance) || 5, viral: Number(p.viral) || 0,
    headline: String(p.headline || p.t.news[0].title).slice(0, 120), summary: '',
    keywords: (Array.isArray(p.keywords) ? p.keywords : []).map(String).slice(0, 4),
    trending: [{ term: p.t.term, traffic: p.t.traffic, from: 'Google Trends' }],
    links: p.t.news.map(n => ({ outlet: n.source || new URL(n.url).hostname.replace(/^www\./, ''), link: n.url, title: n.title })),
  };
  I.queue.push(story);
  return story;
}
function whyNotDraft(I) {
  if (postsToday(I) >= CFG.maxPerDay) return `already ${postsToday(I)} posts today`;
  if (draftsToday(I) >= CFG.maxDraftsPerDay) return `already made ${CFG.maxDraftsPerDay} drafts today`;
  if (I.drafts.filter(d => !d.sample && d.status === 'pending').length >= 2) return '2 drafts are already waiting for you in Discord';
  return '';
}

// ── making a draft ────────────────────────────────────────────────
async function makeDraft(I, story, template) {
  const id = story.id || 'p' + Date.now().toString(36);
  log(`Making an Instagram draft in template ${template}: ${story.headline}`);
  const sources = await gatherSources(story.links, { max: 3 });
  if (!sources.length) throw new Error("couldn't read any of the articles (the sites blocked the bot or the pages were too short)");
  if (!story.headline) story.headline = sources[0].title;
  const { copy, problems, removedNumbers } = await writePost(CFG.groqKey, story, sources, template);
  let photo = null, credit = '';
  if (CFG.usePhotos) {
    for (const s of sources) {
      if (!s.image) continue;
      try { photo = await fetchImage(s.image); credit = s.outlet; break; } catch (e) { log(`  photo from ${s.outlet} not used: ${e.message}`); }
    }
  }
  const outlets = [...new Set(sources.map(s => s.outlet))];
  copy.sources = outlets.join(', ');
  const outDir = CFG.dry ? path.resolve('out', id) : fs.mkdtempSync(path.join(os.tmpdir(), 'brief-post-'));
  const files = await renderPost(template, copy, { photo, credit, sources: copy.sources }, outDir);
  const named = files.map((f, i) => { const n = path.join(outDir, `brief-${id}-${i + 1}.jpg`); fs.renameSync(f, n); return n; });
  const caption = buildCaption(copy, template, outlets);
  return { id, template, copy, caption, files: named, problems, removedNumbers, headline: story.headline, links: story.links, score: story.score || 0, viral: story.viral || 0, trending: story.trending || [] };
}

async function sendPreview(dc, I, d, sample) {
  const src = (d.links || []).slice(0, 4).map(l => `[${l.outlet}](<${l.link}>)`).join(' · ');
  const lines = [
    `**📸 Instagram post ready** · Template ${d.template} (${TEMPLATE_NAMES[d.template] || ''}) · ${d.files.length} slides`,
    `**${d.headline}**`,
    d.trending && d.trending.length ? `🔥 Trending: ${d.trending.slice(0, 2).map(t => `"${t.term}" (${fmtTraffic(t.traffic)} ${t.from === 'Wikipedia' ? 'readers' : 'searches'})`).join(', ')}` : '',
    d.viral ? `📈 Viral potential: ${d.viral}/10` : '',
    d.problems && d.problems.length ? `🔎 Fact check found and fixed: ${d.problems.slice(0, 3).map(p => p.slice(0, 110)).join(' / ')}` : '🔎 Fact check: nothing flagged',
    d.removedNumbers && d.removedNumbers.length ? `✂️ Took out numbers it couldn't find in the articles: ${d.removedNumbers.join(', ')}` : '',
    src ? `Sources: ${src}` : '',
    sample ? "🧪 This is a sample to test the setup. Reacting to it won't post anything."
      : CFG.autoPost ? '🤖 AUTO_POST is on, so this posts on the next run. React ❌ now to stop it.'
        : `React ✅ to post it on Instagram or ❌ to skip it. Posts today: ${postsToday(I)}/${CFG.maxPerDay}`,
  ].filter(Boolean);
  const msg = await dc.send(CFG.channel, {
    content: lines.join('\n').slice(0, 1990),
    embeds: [{ title: 'Caption', description: d.caption.slice(0, 4000), color: 0x3a5bd6 }],
    allowed_mentions: { parse: [] },
  }, d.files);
  await dc.react(CFG.channel, msg.id, '✅');
  await dc.react(CFG.channel, msg.id, '❌');
  return msg.id;
}

// ── approvals ─────────────────────────────────────────────────────
async function reply(dc, d, text) { try { await dc.reply(CFG.channel, d.msgId, text); } catch (e) { log('could not reply in Discord:', e.message); } }

async function checkReactions(dc, I, botId) {
  const counts = (users) => (users || []).filter(u => u.id !== botId && !u.bot && (!CFG.approvers.length || CFG.approvers.includes(u.id)));
  for (const d of I.drafts.filter(x => x.status === 'pending' || x.status === 'approved')) {
    let yes, no;
    try {
      no = counts(await dc.reactors(CFG.channel, d.msgId, '❌'));
      yes = d.status === 'pending' ? counts(await dc.reactors(CFG.channel, d.msgId, '✅')) : [];
    } catch (e) {
      if (/ 404 /.test(e.message)) { d.status = 'deleted'; log('draft message was deleted:', d.headline); }
      else log('could not read reactions:', e.message);
      continue;
    }
    if (no.length) { d.status = 'skipped'; await reply(dc, d, "👍 Skipped. This one won't be posted."); continue; }
    if (yes.length) {
      if (d.sample) { d.status = 'done'; await reply(dc, d, '🧪 Your ✅ worked! This was only a sample, so nothing was posted.'); continue; }
      d.status = 'approved'; d.approvedAt = Date.now(); d.approvedBy = yes[0].username;
      log(`approved by ${d.approvedBy}: ${d.headline}`);
      continue;
    }
    if (d.status === 'pending' && Date.now() - d.createdAt > CFG.expireHours * HOUR) {
      d.status = 'expired';
      await reply(dc, d, `⌛ Nobody approved this within ${CFG.expireHours} hours, so it won't be posted.`);
    }
  }
}

// ── hosting the pictures so Instagram can download them ───────────
function hostImages(files, id) {
  const repo = process.env.GITHUB_REPOSITORY, token = process.env.GITHUB_TOKEN;
  if (!repo || !token) throw new Error('GITHUB_REPOSITORY and GITHUB_TOKEN are missing (they are set automatically when this runs in GitHub Actions)');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ig-media-'));
  const names = files.map((f, i) => { const n = `${id}-${i + 1}.jpg`; fs.copyFileSync(f, path.join(dir, n)); return n; });
  const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'pipe' }).toString().trim();
  try {
    git('init', '-q');
    git('checkout', '-q', '-b', CFG.branch);
    git('add', '.');
    git('-c', 'user.name=brief-post-bot', '-c', 'user.email=brief-post-bot@users.noreply.github.com', 'commit', '-q', '-m', `Instagram pictures for ${id}`);
    git('push', '-q', '--force', `https://x-access-token:${token}@github.com/${repo}`, `${CFG.branch}:${CFG.branch}`);
  } catch (e) {
    throw new Error('could not upload the pictures to GitHub: ' + String(e.stderr || e.message).split(token).join('***').slice(0, 300));
  }
  const sha = git('rev-parse', 'HEAD');
  return names.map(n => `https://raw.githubusercontent.com/${repo}/${sha}/${n}`);
}
async function waitPublic(url) {
  for (let i = 0; i < 20; i++) {
    try { const r = await fetch(url, { method: 'HEAD' }); if (r.ok) return; } catch (_) {}
    await sleep(3000);
  }
  throw new Error("the picture links on GitHub don't open. Is the repo public? (Settings → General → Danger Zone → Change visibility)");
}

async function publishApproved(dc, I) {
  const ready = I.drafts.filter(d => d.status === 'approved').sort((a, b) => a.approvedAt - b.approvedAt);
  for (const d of ready) {
    if (Date.now() - d.createdAt > 24 * HOUR) { d.status = 'expired'; await reply(dc, d, "⌛ This one is over a day old now, so I didn't post it."); continue; }
    const today = postsToday(I);
    const nextOk = lastPostAt(I) + CFG.gapHours * HOUR;
    let wait = '';
    if (today >= CFG.maxPerDay) wait = `there are already ${today} posts today, so it will go out tomorrow after ${H0} AM (tap ❌ to drop it)`;
    else if (Date.now() < nextOk) wait = `it will post around ${timeET(nextOk)} to keep posts ${CFG.gapHours} hours apart`;
    else if (hourNow() < H0 || hourNow() > H1) wait = `it will post after ${H0} AM`;
    if (wait) { if (d.told !== wait.slice(0, 20)) { d.told = wait.slice(0, 20); await reply(dc, d, `👍 Approved. ${wait[0].toUpperCase() + wait.slice(1)}.`); } continue; }
    try {
      log('posting to Instagram:', d.headline);
      const msg = await dc.message(CFG.channel, d.msgId);
      const atts = (msg.attachments || []).filter(a => /\.jpe?g$/i.test(a.filename))
        .sort((a, b) => a.filename.localeCompare(b.filename, undefined, { numeric: true }));
      if (atts.length < 2) throw new Error('the slide pictures are missing from the Discord message');
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brief-pub-'));
      const files = [];
      for (const [i, a] of atts.entries()) {
        const r = await fetch(a.url);
        if (!r.ok) throw new Error(`could not download slide ${i + 1} from Discord`);
        const f = path.join(dir, `${i + 1}.jpg`);
        fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
        files.push(f);
      }
      const urls = hostImages(files, d.id);
      await waitPublic(urls[0]);
      const res = await publishCarousel({ token: CFG.igToken, userId: CFG.igUser, imageUrls: urls, caption: d.caption, aiLabel: CFG.aiLabel });
      d.status = 'posted'; d.postedAt = Date.now(); d.permalink = res.permalink;
      I.posted.push({ id: d.id, template: d.template, at: Date.now(), permalink: res.permalink, mediaId: res.id });
      await reply(dc, d, `✅ Posted on Instagram${res.permalink ? ': ' + res.permalink : '!'}\nAdd music from the Instagram app if you want (the API can't add songs).`);
      log('POSTED:', res.permalink || res.id);
      return; // one post per run
    } catch (e) {
      d.tries = (d.tries || 0) + 1; d.error = e.message;
      log('posting failed:', e.message);
      const final = d.tries >= 3 || e.expired;
      if (final) d.status = 'failed';
      await reply(dc, d, `⚠️ Couldn't post to Instagram: ${e.message}` + (e.expired
        ? '\nThe Instagram token expired or was reset. Make a new one (README step 3), update the IG_ACCESS_TOKEN secret, then approve a new draft.'
        : final ? '\nGave up after 3 tries.' : "\nI'll try again on the next run."));
      return;
    }
  }
}

// ── setup check ───────────────────────────────────────────────────
async function runCheck() {
  const out = [];
  const ok = (m) => out.push('✅ ' + m), bad = (m) => out.push('❌ ' + m), warn = (m) => out.push('⚠️ ' + m);
  if (!CFG.groqKey) bad('GROQ_API_KEY is missing');
  else {
    try {
      const r = await groqJSON(CFG.groqKey, [{ role: 'user', content: 'Reply with exactly this JSON: {"ok": true}' }], { maxTokens: 400, temperature: 0 });
      const backups = (await pickModels(CFG.groqKey)).filter(m => m !== usedModel());
      r && r.ok === true ? ok(`Groq AI works (model ${usedModel()}${backups.length ? ', backups: ' + backups.join(', ') : ''})`) : bad('Groq answered, but not in the right format');
    } catch (e) { bad('Groq AI problem: ' + e.message); }
  }
  let dc = null;
  if (!CFG.botToken) bad('DISCORD_BOT_TOKEN is missing');
  else {
    dc = discord(CFG.botToken);
    try { const me = await dc.me(); ok(`Discord bot works (${me.username})`); } catch (e) { bad('Discord bot token was rejected: ' + e.message); dc = null; }
  }
  if (dc) {
    const hello = await gatewayHello(CFG.botToken);
    hello ? ok('Bot signed in to Discord') : warn('Bot could not sign in through the live connection (posting may still work)');
    if (!CFG.channel) bad('DISCORD_CHANNEL_ID is missing');
    else try { const ch = await dc.channel(CFG.channel); ok(`Bot can see #${ch.name}`); } catch (e) { bad("Bot can't see that channel. Invite it to the server and check the channel ID. " + e.message); }
  }
  if (!CFG.igToken) bad('IG_ACCESS_TOKEN is missing');
  else try { const me = await whoAmI(CFG.igToken); ok(`Instagram token works (@${me.username}, id ${me.user_id})`); } catch (e) { bad('Instagram token problem: ' + e.message); }
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) warn('Not running in GitHub Actions, so the picture upload can only be tested there');
  else {
    try {
      // the same kind of link Instagram downloads the slides from
      const r = await fetch(`https://raw.githubusercontent.com/${repo}/${process.env.GITHUB_SHA || 'main'}/package.json`, { method: 'HEAD' });
      if (r.ok) ok('Repo is public, so Instagram can download the slides');
      else bad(`Instagram can't download files from this repo (GitHub said ${r.status}). The repo has to be public (Settings → General → Change visibility).`);
    } catch (e) { warn('Could not check the repo: ' + e.message); }
  }
  const text = '**Brief Instagram setup check**\n' + out.join('\n');
  console.log(text.replace(/\*\*/g, ''));
  if (dc && CFG.channel) { try { await dc.send(CFG.channel, { content: text, allowed_mentions: { parse: [] } }); } catch (_) {} }
}

// ── start ─────────────────────────────────────────────────────────
async function main() {
  const state = loadState();
  const I = insta(state);

  // Used by the GitHub workflow to decide whether to install the slide maker this run
  if (ARGS.has('--needs-render')) {
    const waiting = freshQueue(I).length > 0 || scoutDue(I) || CFG.mode === 'trend';
    const yes = CFG.mode !== 'check' && (!!CFG.url || CFG.mode === 'sample' || (!!CFG.botToken && !!CFG.groqKey && waiting && !whyNotDraft(I)));
    console.log('render=' + (yes ? 'true' : 'false'));
    return;
  }
  if (CFG.mode === 'check') return runCheck();

  if (CFG.dry) {
    if (!CFG.url) { console.log('Use --dry with --url <article link>'); return; }
    if (!CFG.groqKey) { console.log('Set GROQ_API_KEY first'); return; }
    const d = await makeDraft(I, { headline: '', links: [{ outlet: new URL(CFG.url).hostname.replace(/^www\./, ''), link: CFG.url }] }, argVal('--template') || nextTemplate(I));
    console.log('\nSlides:', d.files.join('\n'), '\n\nCaption:\n' + d.caption);
    return;
  }

  if (!CFG.botToken || !CFG.channel) {
    log(`Instagram posts are off (add DISCORD_BOT_TOKEN and DISCORD_CHANNEL_ID to turn them on). Stories waiting: ${I.queue.length}`);
    return;
  }
  const dc = discord(CFG.botToken);
  try {
    if (!I.hello) { I.hello = await gatewayHello(CFG.botToken); log(I.hello ? 'bot signed in to Discord' : 'bot sign-in skipped'); }
    const me = await dc.me();

    await checkReactions(dc, I, me.id);
    if (I.drafts.some(d => d.status === 'approved')) {
      if (CFG.igToken) await publishApproved(dc, I);
      else log('A post is approved but IG_ACCESS_TOKEN is missing, so it is waiting.');
    }

    if (CFG.mode === 'sample') {
      const copy = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sample-copy.json'), 'utf8'));
      const template = argVal('--template') || nextTemplate(I);
      const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brief-sample-'));
      const files = await renderPost(template, copy, { sources: copy.sources }, outDir);
      const d = { id: 'sample' + Date.now().toString(36), template, files, headline: 'Sample post (Ghana malaria story)', caption: buildCaption(require('./writer').normalize(copy), template, copy.sources.split(', ')), problems: [], removedNumbers: [], links: [] };
      const msgId = await sendPreview(dc, I, d, true);
      I.drafts.push({ id: d.id, msgId, template, headline: d.headline, caption: d.caption, createdAt: Date.now(), status: 'pending', sample: true });
      log('sample sent to Discord');
    } else if (CFG.url) {
      const story = { id: 'm' + Date.now().toString(36), headline: '', summary: '', score: 0, links: [{ outlet: new URL(CFG.url).hostname.replace(/^www\./, ''), link: CFG.url }] };
      try {
        const d = await makeDraft(I, story, argVal('--template') || nextTemplate(I));
        // stories from a link haven't been rated yet, so ask the AI how likely it is to go viral
        try {
          const r = await groqJSON(CFG.groqKey, [{ role: 'user', content: `News story: ${d.headline}\n${d.copy.sub || ''}\n\nRate 1-10 how likely teens on Instagram and TikTok are to share, comment on or search this story (surprising moments, famous people, tech, money, school and big world events score high; routine politics and dry statistics score low). Return JSON {"viral": number}` }], { maxTokens: 400, temperature: 0 });
          d.viral = Math.max(0, Math.min(10, Math.round(Number(r.viral) || 0)));
        } catch (e) { log('could not rate the story:', e.message); }
        const msgId = await sendPreview(dc, I, d, false);
        I.drafts.push({ id: d.id, msgId, template: d.template, headline: d.headline, caption: d.caption, createdAt: Date.now(), status: CFG.autoPost ? 'approved' : 'pending', approvedAt: Date.now() });
      } catch (e) {
        log('could not make a post from that link:', e.message);
        await dc.send(CFG.channel, { content: `⚠️ Couldn't make an Instagram post from <${CFG.url}>: ${e.message}`.slice(0, 1990) });
      }
    } else {
      let trends = null;
      if (CFG.useTrends && freshQueue(I).length) { try { trends = await getTrends(state); } catch (_) {} }
      let story = pickStory(I, trends);
      const why = whyNotDraft(I);
      // mode = trend (Run workflow button): look for a trending story right now instead of waiting for the 2-hour check
      if (!story && !why && CFG.groqKey && (scoutDue(I) || CFG.mode === 'trend')) {
        try { story = await scoutTrends(I, state); } catch (e) { scoutNote = 'the trend check failed (' + e.message + ')'; log('trend check failed:', e.message); }
      }
      if (CFG.mode === 'trend' && (!story || why)) {
        await dc.send(CFG.channel, { content: `🔎 Looked for a story to post right now, but ${why || scoutNote || 'found nothing that fits'}.`, allowed_mentions: { parse: [] } }).catch(() => {});
      }
      if (story && why) log('Not making a new post:', why);
      else if (story && !CFG.groqKey) log('Not making a new post: GROQ_API_KEY is missing');
      else if (story) {
        story.tries = (story.tries || 0) + 1;
        try {
          const d = await makeDraft(I, story, nextTemplate(I));
          const msgId = await sendPreview(dc, I, d, false);
          story.done = true;
          I.drafts.push({ id: d.id, msgId, template: d.template, headline: d.headline, caption: d.caption, createdAt: Date.now(), status: CFG.autoPost ? 'approved' : 'pending', approvedAt: Date.now(), trending: (d.trending || []).map(t => t.term) });
        } catch (e) {
          log('could not make a post for this story:', e.message);
          if (story.tries >= 2) await dc.send(CFG.channel, { content: `⚠️ Couldn't make an Instagram post for "${story.headline}": ${e.message}`.slice(0, 1990), allowed_mentions: { parse: [] } }).catch(() => {});
        }
      }
    }
  } finally {
    prune(I);
    saveState(state);
  }
}

if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
module.exports = { main, nextTemplate, pickStory, whyNotDraft };
