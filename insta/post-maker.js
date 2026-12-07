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
//  Reply to the preview to change it: say what to fix and the AI redoes it, or swap words yourself ("old" -> "new").
//  Reply "delete" to a posted one (or send "delete" + its Instagram link) to take it down after a 🗑️ confirm.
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
//    MAX_POSTS_PER_DAY (10) MIN_HOURS_BETWEEN_POSTS (1) POST_HOURS (7-22)
//    POST_MIN_SCORE (7) VIRAL_MIN_SCORE (7) TREND_MIN_TRAFFIC (200) TREND_CHECK_HOURS (2)
//    USE_TRENDS (true) MAX_DRAFTS_PER_DAY (15)
//    DRAFT_EXPIRE_HOURS (3) USE_ARTICLE_PHOTOS (true) USE_FREE_PHOTOS (true) AUTO_POST (false) AI_LABEL (false)
//
//  Run:
//    node insta/post-maker.js                 normal run (after the alerts check)
//    node insta/post-maker.js --check         tests your keys and says what's missing
//    node insta/post-maker.js --sample        sends a sample post to Discord (never posts)
//    MODE=trend node insta/post-maker.js      looks for a trending story right now (skips the 2-hour wait)
//    MODE=now node insta/post-maker.js        posts the drafts you approved right away (no wait between posts)
//    node insta/post-maker.js --url <link>    makes a draft from any article
//    node insta/post-maker.js --url <link> --dry   same, but only saves the slides to ./out
// ══════════════════════════════════════════════════════════════════════
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { gatherSources, fetchImage, commonsPhotos, commonsFile, openversePhotos } = require('./sources');
const { writePost, editPost, buildCaption, groqJSON, normalize, photoSearchTerms, noEmoji, complete } = require('./writer');
const { pickModels, usedModel } = require('./groq');
const { getTrends, matchTrends, fmtTraffic } = require('./trends');
const { discord, gatewayHello } = require('./discord');
const { publishCarousel, whoAmI, deleteMedia, findMediaByCode, deletePermission } = require('./instagram');
const { renderPost, canRender, slidesFor, trimToSlides, slideKinds, spotsOnSlide, photoSpots, photoPrints, samePhoto, TEMPLATES } = require('./render');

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
  maxPerDay: num(process.env.MAX_POSTS_PER_DAY, 10),
  gapHours: num(process.env.MIN_HOURS_BETWEEN_POSTS, 1),
  maxDraftsPerDay: num(process.env.MAX_DRAFTS_PER_DAY, 15),
  maxSlides: Math.max(0, Math.floor(num(process.env.MAX_SLIDES, 0))), // the slides box on the Run workflow form (0 = no limit)
  note: String(process.env.NOTE || '').trim().slice(0, 600), // the note box: what the post should focus on
  copyJson: String(process.env.COPY || '').trim(), // the copy box: a post written by hand, as JSON (the AI doesn't change it)
  expireHours: num(process.env.DRAFT_EXPIRE_HOURS, 3), // a preview nobody reacts to is deleted after this long
  storyMaxAgeHours: num(process.env.STORY_MAX_AGE_HOURS, 6),
  viralMin: num(process.env.VIRAL_MIN_SCORE, 7),
  trendMinTraffic: num(process.env.TREND_MIN_TRAFFIC, 200), // Google's feed shows early counts like 200+, 500+, 1000+
  scoutEveryHours: num(process.env.TREND_CHECK_HOURS, 2),
  useTrends: bool(process.env.USE_TRENDS, true),
  usePhotos: bool(process.env.USE_ARTICLE_PHOTOS, true),
  useFreePhotos: bool(process.env.USE_FREE_PHOTOS, true), // Wikimedia Commons photos of the places and people in a story
  autoPost: bool(process.env.AUTO_POST, false),
  aiLabel: bool(process.env.AI_LABEL, false),
  tz: process.env.TIMEZONE || 'America/New_York',
  branch: process.env.IMAGE_BRANCH || 'ig-media',
  url: (argVal('--url') || process.env.MANUAL_URL || '').trim(),
  mode: ARGS.has('--check') ? 'check' : ARGS.has('--sample') ? 'sample' : String(process.env.MODE || 'normal').trim().toLowerCase(),
  dry: ARGS.has('--dry'),
};
const TEMPLATE_NAMES = { A: 'swap style', B: 'newspaper style', C: 'D.C. style', D: 'serious headline', E: 'shocker', F: 'twist', G: 'what just happened', H: 'meme' };
const HOUR = 3600 * 1000;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ── state (shared file with breaking-alerts.js) ───────────────────
function loadState() { try { return JSON.parse(fs.readFileSync(CFG.stateFile, 'utf8')); } catch (_) { return {}; } }
function saveState(s) { try { fs.writeFileSync(CFG.stateFile, JSON.stringify(s)); } catch (e) { log('could not save state:', e.message); } }
function insta(s) {
  s.insta = s.insta || {};
  for (const k of ['queue', 'drafts', 'posted', 'deletes']) if (!Array.isArray(s.insta[k])) s.insta[k] = [];
  // the photos of posts that went up before the bot kept this list
  if (!Array.isArray(s.insta.usedPhotos)) s.insta.usedPhotos = s.insta.drafts.filter(d => d.status === 'posted' && !s.insta.posted.some(p => p.id === d.id && p.deleted)).flatMap(postedPhotos);
  return s.insta;
}
// a post's photos (link + fingerprint), remembered so later posts don't use them again
const postedPhotos = (d) => ((d.photoUse && d.photoUse.length) ? d.photoUse : [{ url: d.photoUrl }]).filter(p => p && p.url).map(p => ({ url: p.url, print: p.print || '', post: d.id }));
function prune(I) {
  const now = Date.now();
  I.queue = I.queue.filter(q => now - q.ts < 24 * HOUR);
  I.drafts = I.drafts.filter(d => now - d.createdAt < 7 * 24 * HOUR);
  I.posted = I.posted.filter(p => now - p.at < 30 * 24 * HOUR);
  I.deletes = I.deletes.filter(x => now - x.at < 7 * 24 * HOUR);
  // the slide text and article text are only kept while a draft can still be changed
  for (const d of I.drafts) if (d.status !== 'pending' && d.status !== 'approved') { delete d.copy; delete d.src; delete d.photoPool; delete d.photoTerms; }
}

const dayKey = (t = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: CFG.tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));
const hourNow = () => Number(new Intl.DateTimeFormat('en-US', { timeZone: CFG.tz, hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
const timeET = (t) => new Date(t).toLocaleTimeString('en-US', { timeZone: CFG.tz, hour: 'numeric', minute: '2-digit' });
const livePosts = (I) => I.posted.filter(p => !p.deleted); // a deleted post doesn't count toward the limits
const postsToday = (I) => livePosts(I).filter(p => dayKey(p.at) === dayKey()).length;
const draftsToday = (I) => I.drafts.filter(d => !d.sample && dayKey(d.createdAt) === dayKey()).length;
const lastPostAt = (I) => Math.max(0, ...livePosts(I).map(p => p.at));

// the A-B-C rotation (used for samples, which only have text for A-C)
const ROTATION = ['A', 'B', 'C'];
function nextTemplate(I) {
  const last = [...livePosts(I)].filter(p => ROTATION.includes(p.template)).sort((a, b) => b.at - a.at)[0];
  const base = last ? ROTATION.indexOf(last.template) : -1;
  const waiting = I.drafts.filter(d => !d.sample && ROTATION.includes(d.template) && (d.status === 'pending' || d.status === 'approved')).length;
  return ROTATION[(base + 1 + waiting) % ROTATION.length];
}

// ── which template fits the story ─────────────────────────────────
// each template is for one kind of story, and the text is written in that template's voice:
// stats: long stories with real numbers (A, B), explainer: two sides and open questions (C), serious: calm newspaper
// headline (D), shock: the jaw-dropper (E), twist: the ironic or surprising one (F), story: a chain of moments (G),
// meme: a funny or blunt exchange in real quotes (H)
const FORMATS = { stats: ['A', 'B'], explainer: ['C'], serious: ['D'], shock: ['E'], twist: ['F'], story: ['G'], meme: ['H'] };
function storyFacts(sources) {
  const text = sources.map(s => s.text).join('\n');
  const nums = new Set((text.replace(/(\d),(\d{3})/g, '$1$2').match(/\d+(?:\.\d+)?%?/g) || []).filter(n => !/^(19|20)\d\d$/.test(n)));
  const quotes = (text.match(/[\u201c"][^\u201c\u201d"]{25,400}[\u201d"]/g) || []).length;
  return { chars: text.length, numbers: nums.size, quotes, interview: /\b(interview|told (?:reporters|the|npr|cnn|bbc|fox)|in a conversation with|on (?:the )?podcast|asked (?:whether|why|if|about))\b/i.test(text) };
}
// without the AI there's no telling what's funny or shocking, so it's the safe choices
function formatByRules(f) {
  if (f.chars < 2200) return 'serious';
  if (f.numbers >= 8 && f.chars >= 3500) return 'stats';
  return f.chars >= 3500 ? 'explainer' : 'serious';
}
// in a group, the template used longest ago (posts and drafts) goes next, so the look changes from post to post
function templateFor(format, I) {
  const group = FORMATS[format] || FORMATS.serious;
  const recent = [...I.posted.map(p => ({ t: p.template, at: p.at })), ...I.drafts.filter(d => !d.sample).map(d => ({ t: d.template, at: d.createdAt || 0 }))].sort((a, b) => b.at - a.at).map(x => x.t);
  const age = (t) => { const i = recent.indexOf(t); return i < 0 ? Infinity : i; };
  let best = group[0];
  for (const t of group) if (age(t) > age(best)) best = t; // never used beats used; a tie keeps the group's order
  return best;
}
// newest first: the templates of the latest posts and drafts
const recentTemplates = (I) => [...I.posted.map(p => ({ t: p.template, at: p.at })), ...I.drafts.filter(d => !d.sample).map(d => ({ t: d.template, at: d.createdAt || 0 }))].sort((a, b) => b.at - a.at).map(x => x.t);
// D, E and F are each one photo with a headline, so next to each other they look almost the same
const ONE_PHOTO = ['D', 'E', 'F'];
// keeps the posts from looking the same one after another: not the same template twice in a row,
// and not a third one-photo post in a row
const looksRepeated = (t, recent) => t === recent[0] || (ONE_PHOTO.includes(t) && ONE_PHOTO.includes(recent[0]) && ONE_PHOTO.includes(recent[1]));
// what each format needs from the articles: a meme needs 2 real quotes, a stats slide 4 numbers
function usable(format, f) {
  if (format === 'meme' && f.quotes < 2) return 'twist';
  if (format === 'stats' && f.numbers < 4) return f.chars < 2200 ? 'serious' : 'explainer';
  return format;
}
async function chooseTemplate(I, story, sources, { vary = true } = {}) {
  const f = storyFacts(sources);
  let ranked = [], why = '';
  if (CFG.groqKey) {
    try {
      const r = await groqJSON(CFG.groqKey, [{ role: 'user', content: `Brief is a teen news account on Instagram. Each post format is for a different kind of story and has its own voice. Pick the one that fits this story best, then any others that would also work.
STORY: ${story.headline}
START OF THE ARTICLE:
${sources[0].text.slice(0, 1600)}

ABOUT THE ARTICLES: ${f.chars.toLocaleString('en-US')} characters, ${f.numbers} different numbers, ${f.quotes} direct quotes${f.interview ? ', an interview or someone being asked questions' : ''}.

FORMATS:
- "meme": something funny, absurd or blunt that someone really said: a comeback, a one-word answer, a wild quote. The post is a setup and a punchline in their exact words. Needs at least 2 direct quotes. Light stories only.
- "twist": an ironic or surprising story: an unexpected pairing or connection (two people or things you'd never put together, "you won't believe who"), a coincidence, or the opposite of what you'd expect.
- "shock": jaw-dropping news people will react to: a big first, a record, a huge change, a breakthrough, someone powerful suddenly ousted or quitting. One huge headline.
- "serious": important serious news (politics, conflict, policy, the economy, a death) that a calm, clear newspaper headline tells best.
- "story": something that unfolds in 3-6 moments or steps (a chain of events, how it happened, a race against time), each easy to show with a photo.
- "stats": a longer story with at least 4 meaningful numbers (amounts, counts, percentages) that show how big it is.
- "explainer": a longer, complicated story with two sides or key players and open questions.
How to choose: a longer story whose value is in its numbers -> "stats"; a longer story whose value is in explaining a complicated situation with sides -> "explainer". Otherwise go by the story's HOOK (the one thing that would make a teen stop scrolling): a funny or blunt real quote -> "meme"; an irony, a coincidence, an unexpected pairing or an absurd detail -> "twist"; one jaw-dropping fact, first or record -> "shock"; a chain of events -> "story"; important news with no playful angle -> "serious".
Examples: "China cracks down on 'bossy CEO' and time-travel plots in short dramas" -> twist (absurd detail). "China drafts rules for relationships between humans and robots" -> shock. "Senators grill a tech CEO over chips smuggled to China" -> serious. "How a hiker survived 3 days lost in the mountains" -> story. "A pop star and a prime minister team up for a charity song" -> twist (unexpected pairing).
Never pick "meme" or "twist" for deaths, disasters, violence or other tragedies.
Return JSON: {"formats": ["the best fit", "the next best fit", "a third if it also works"], "why": "a few words about this story's hook"}, using only these names: meme, twist, shock, serious, story, stats, explainer.` }], { maxTokens: 700, temperature: 0 });
      ranked = [...new Set([r && r.format, ...(Array.isArray(r && r.formats) ? r.formats : [])])].filter(x => FORMATS[x]);
      if (ranked.length) why = String(r.why || '').slice(0, 80);
    } catch (e) { log('  could not ask the AI which template fits: ' + e.message); }
  }
  if (!ranked.length) { ranked = [formatByRules(f)]; why = 'picked from the article length, numbers and quotes'; }
  const formats = [...new Set(ranked.map(x => usable(x, f)))];
  if (formats[0] !== ranked[0]) why = ranked[0] === 'meme' ? 'not enough direct quotes for the meme template' : 'not enough numbers for a stats slide';
  let format = formats[0];
  if (vary) {
    const recent = recentTemplates(I);
    const other = formats.find(x => !looksRepeated(templateFor(x, I), recent));
    if (other && other !== format) {
      log(`  ${format} would look too much like the last post${ONE_PHOTO.includes(recent[1]) ? 's' : ''}, so it's the AI's next pick, ${other}`);
      why = `${why} (next pick, so posts don't all look the same)`;
      format = other;
    }
  }
  const template = templateFor(format, I);
  log(`  picked template ${template} (${format}): ${why}`);
  return { template, why: `${format}: ${why}` };
}
// when the text doesn't have what its template needs (3 steps, 2 real quotes), it's written for a one-photo template instead
const FALLBACK = { G: 'E', H: 'F' };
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
// ── photos ────────────────────────────────────────────────────────
// candidates in order: each article's lead photo, the articles' other photos, then free photos of the places/people in the story
async function photoPool(sources, ideas, want = 7) {
  const pool = [], seen = new Set();
  // p.key = what a free photo shows ("sea temperature anomaly"), so two searches can't bring the same kind of picture twice
  const add = (p) => { if (p && p.url && !seen.has(p.url) && !(p.key && seen.has('k:' + p.key))) { seen.add(p.url); if (p.key) seen.add('k:' + p.key); pool.push(p); } };
  if (CFG.usePhotos) {
    for (const s of sources) { const u = (s.images || [])[0] || s.image; if (u) add({ url: u, credit: s.outlet }); }
    for (const s of sources) for (const u of (s.images || []).slice(1)) add({ url: u, credit: s.outlet });
  }
  if (CFG.useFreePhotos) {
    if (!(ideas || []).length) log('  the AI gave no photo search terms');
    const terms = (ideas || []).slice(0, 3);
    for (const term of terms) await freeSearch(commonsPhotos, 'Wikimedia', term, 2, add);
    for (const term of terms) if (pool.length < want) await freeSearch(openversePhotos, 'Openverse', term, 2, add);
  }
  return pool.slice(0, 14);
}
// "Oslo City Hall Nobel ceremony venue" finds nothing, "Oslo City Hall" does: the first 3 words, without words like "portrait"
function shorterTerm(term) {
  const w = String(term).replace(/\b(portrait|headshot|photos?|pictures?|images?|speaking|speech|close-?up|exterior|interior|venue|view|aerial|official)\b/gi, ' ').split(/\s+/).filter(Boolean);
  return w.slice(0, 3).join(' ');
}
async function freeSearch(fn, name, term, n, add) {
  try {
    let got = await fn(term, n);
    const alt = shorterTerm(term);
    if (!got.length && alt && alt.toLowerCase() !== String(term).toLowerCase()) { got = await fn(alt, n); if (got.length) term = alt; }
    got.forEach(add); log(`  ${name} photos for "${term}": ${got.length}`); return got;
  } catch (e) { log(`  no ${name} photos for "${term}": ${e.message}`); return []; }
}

// "find pics of elephants at a waterhole for slide 3" -> "elephants at a waterhole" ("" when they didn't say what to look for)
function searchTermsFrom(text) {
  const t = String(text || '');
  const quoted = t.match(/["\u201c\u201d]([^"\u201c\u201d]{3,60})["\u201c\u201d]/);
  if (quoted) return quoted[1].trim();
  const PIC = '(?:pics?|pictures?|photos?|images?|imgs?)';
  const m = t.match(new RegExp(`\\b${PIC}\\s+(?:online\\s+)?(?:of|showing|with|about|from|for)\\s+(.+)`, 'i'))
    || t.match(new RegExp(`\\b(?:find|search(?:\\s+for)?|look\\s+(?:up|for)|google|get)\\s+(?!(?:me\\s+)?(?:some\\s+|more\\s+|new\\s+|other\\s+|better\\s+|different\\s+|real\\s+|good\\s+)*${PIC}\\b)(.+?)\\s+${PIC}\\b`, 'i'));
  if (!m) return '';
  // "for the page that says the spike" and "for slide 3" say where the photo goes, not what to search for
  const WHERE = '(?:(?:slide|page)\\s*#?\\d|\\d(?:st|nd|rd|th)\\s+(?:slide|page)|cover|first\\s+(?:slide|page)|last\\s+(?:slide|page)|(?:page|slide|one|part|box|section)\\s+(?:that|which|where|with|about|that\'s|thats)\\b)';
  if (new RegExp(`^(?:the\\s+)?${WHERE}`, 'i').test(m[1].trim())) return '';
  const s = m[1].replace(new RegExp(`\\s*\\b(?:for|on|in|to)\\s+(?:the\\s+)?${WHERE}.*$`, 'i'), '')
    .replace(/\b(?:online|on the internet|on google|on the web|please|pls|plz|thanks?|instead)\b/gi, ' ').replace(/[.!?,;:]+\s*$/, '').replace(/\s+/g, ' ').trim();
  if (!s || /^(?:the|this|that)?\s*(?:story|post|article|event|news|it|them)$/i.test(s) || s.split(' ').length > 8) return '';
  return s;
}

// "find pics": searches free photo collections online (Wikimedia Commons, then Openverse for Flickr and more),
// with the words they gave, or new search words from the AI, or the headline's names
async function findPhotosOnline(d, copy, text, have, focus = '') {
  // a complaint ("the picture of the ocean is irrelevant") isn't a list of search words, unless they also say what to find
  const asked = BAD_PIC.test(text) && !/\b(find|search|look\s*(?:up|for)|google)\b/i.test(text) ? '' : searchTermsFrom(text).replace(BAD_PIC, '').trim();
  const tried = [...new Set([...((copy && copy.photo_ideas) || []), ...(d.photoTerms || [])])];
  let terms = asked ? [asked] : [];
  // no words given: the AI picks them, from the slide they pointed at if they did ("the page that says the spike")
  const about = focus ? { title: (copy && copy.title) || '', sub: focus } : copy;
  if (!terms.length && CFG.groqKey) { try { terms = await photoSearchTerms(CFG.groqKey, { headline: d.headline }, about, tried); } catch (e) { log('  no photo search words from the AI: ' + e.message); } }
  if (!terms.length) terms = [String(d.headline || '').replace(/[^\p{L}\s'-]/gu, ' ').split(/\s+/).filter(w => /^\p{Lu}/u.test(w)).slice(0, 3).join(' ')].filter(Boolean);
  const found = [], seen = new Set(have.map(p => p && p.url).filter(Boolean));
  for (const p of have) if (p && p.key) seen.add('k:' + p.key);
  const add = (p) => { if (p && p.url && !seen.has(p.url) && !(p.key && seen.has('k:' + p.key))) { seen.add(p.url); if (p.key) seen.add('k:' + p.key); found.push(p); } };
  for (const term of terms.slice(0, 4)) {
    await freeSearch(commonsPhotos, 'Wikimedia', term, 3, add);
    await freeSearch(openversePhotos, 'Openverse', term, 3, add);
    if (found.length >= 6) break;
  }
  d.photoTerms = [...tried, ...terms].slice(-12);
  return { terms, found };
}

// ── every picture spot gets a photo, and never the same photo twice ──────────────────────────────────────────────
// photos used in earlier posts, so a new post doesn't repeat them (a deleted post's photos are free again)
function rememberPhotos(I, d) { I.usedPhotos = [...(I.usedPhotos || []), ...postedPhotos(d)].slice(-400); }
async function download(p) {
  try { return { ...p, src: await fetchImage(p.url) }; }
  catch (e) { log(`  photo not used (${p.credit || 'attached'}): ${e.message}`); return null; }
}
// a fingerprint for each photo that doesn't have one yet (it needs the slide maker's Chrome)
async function printsFor(photos) {
  const todo = photos.filter(p => p && p.src && p.print === undefined);
  if (!todo.length || !canRender()) return;
  try { const pr = await photoPrints(todo.map(p => p.src)); todo.forEach((p, i) => { p.print = pr[i] || ''; }); }
  catch (e) { log('  could not compare the photos: ' + e.message); }
}
// the same link, or the same picture under another name (like BBC's copy for link previews)
// Wikimedia often has a photo twice: "Jensen Huang 20231109 (HD).jpg" and its "(cropped)" copy, which look the same on a slide
const cropless = (k) => String(k || '').replace(/\b(cropped|crop|edited|retouched)\b/g, ' ').replace(/\s+/g, ' ').trim();
const cropCopy = (p, q) => p.credit === 'Wikimedia Commons' && q.credit === 'Wikimedia Commons' && !!p.key && !!q.key && p.key !== q.key && cropless(p.key) === cropless(q.key);
const isRepeat = (p, others) => others.some(q => q && q !== p && ((q.url && q.url === p.url) || (q.print && p.print && samePhoto(q.print, p.print)) || cropCopy(p, q)));
// in an earlier post: the same link, or a near-exact copy of the picture (stricter, since there are hundreds to compare with)
const bitsApart = (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; };
const wasPosted = (p, posted) => posted.some(q => q && ((q.url && q.url === p.url) || (q.print && p.print && q.print.length === p.print.length && bitsApart(q.print, p.print) <= 4)));
const isMine = (p) => !!(p && (p.mine || !p.credit)); // a picture someone attached in Discord
const emptySpots = (use, spots) => [...Array(spots).keys()].filter(i => !use[i]);
// puts photos from `candidates` into the empty spots, in order, skipping any that don't download
// or that repeat a photo already on the post (or in `banned`: photos from earlier posts)
async function fillFrom(use, spots, candidates, banned, only = null) {
  const open = () => emptySpots(use, spots).filter(i => !only || only.includes(i));
  const queue = (candidates || []).filter(p => p && p.url && !isRepeat(p, use) && !wasPosted(p, banned));
  while (open().length && queue.length) {
    const batch = (await Promise.all(queue.splice(0, Math.min(3, open().length + 1)).map(download))).filter(Boolean);
    await printsFor(batch);
    for (const p of batch) {
      const free = open();
      if (!free.length) break;
      if (isRepeat(p, use)) { log(`  left out a photo that's the same as one already on this post (${p.credit || 'attached'})`); continue; }
      if (wasPosted(p, banned)) { log(`  left out a photo that was already used (in an earlier post, or taken out of this one) (${p.credit || 'attached'})`); continue; }
      use[free[0]] = p;
    }
  }
  return use;
}
// names in a headline: "Botswana", "Kalahari Desert", "Nobel Peace Prize"
function headlineNames(headline) {
  const SKIP = new Set(['The', 'A', 'An', 'In', 'On', 'At', 'Of', 'And', 'Or', 'But', 'More', 'Most', 'After', 'Before', 'Over', 'Under', 'With', 'Why', 'What', 'How', 'Who', 'When', 'Where', 'New', 'Breaking', 'Just', 'Live', 'Update', 'Watch', 'First', 'Last', 'Record']);
  const words = String(headline || '').replace(/[^\p{L}\p{N}\s'-]/gu, ' ').split(/\s+/).filter(Boolean);
  // In A Headline Like This every word has a capital, so capitals don't point to names
  if (words.length >= 4 && words.filter(w => /^\p{Lu}/u.test(w)).length / words.length > 0.6) return [];
  const runs = [];
  let cur = [];
  const end = () => { if (cur.length) runs.push(cur); cur = []; };
  words.forEach((w, i) => { if (/^\p{Lu}/u.test(w) && !SKIP.has(w)) cur.push({ w, i }); else end(); });
  end();
  return [...new Set(runs
    .filter(r => !(r.length === 1 && (r[0].i === 0 || r[0].w.length <= 2))) // a lone first word just starts the sentence; "US", "UN" find random photos
    .map(r => r.map(x => x.w).join(' ')))].slice(0, 4);
}
// the post's hashtags as search words: #ClimateChange -> "Climate Change" (not the general ones like #worldnews)
const hashtagTerms = (copy) => ((copy && copy.hashtags) || []).map(h => String(h).replace(/^#/, ''))
  .filter(h => h.length > 3 && !/news|world|global|daily|today|trend|viral|update|breaking|brief|teen|fyp|explore|politics|info/i.test(h))
  .map(h => h.replace(/([a-z])([A-Z])/g, '$1 $2'));
// what each picture spot should show, when the template says (G: each step's photo words; H: the person on that half)
function spotTerms(template, copy) {
  if (template === 'G') return ['', ...(copy.steps || []).map(s => s.photo)];
  if (template === 'H') return (copy.exchanges || []).flatMap(x => [x.q_by ? personName(x.q_by) : x.q_photo || '', personName(x.a_by)]);
  return [];
}
// the name at the end of "NPR host Leila Fadel" or "Senator-elect Abdul El-Sayed" ('' for "the mayor")
const ROLE = /^(president|senator|sen\.|rep\.|representative|governor|gov\.|mayor|minister|prime|secretary|host|reporter|anchor|ceo|chief|judge|justice|dr\.|professor|prof\.|king|queen|prince|princess|pope|general|gen\.|coach|chair|director|spokes|leader|the$|a$|an$)/i;
function personName(s) {
  const words = String(s || '').replace(/[,(].*$/, '').trim().split(/\s+/), run = [];
  for (let i = words.length - 1; i >= 0; i--) { if (/^\p{Lu}/u.test(words[i]) && !ROLE.test(words[i])) run.unshift(words[i]); else break; }
  return run.slice(-3).join(' ');
}
// fills the spots that have their own search words, searching each word once
async function fillBySpot(use, template, copy, pics, banned) {
  const terms = spotTerms(template, copy), found = {};
  for (let i = 0; i < terms.length; i++) {
    const term = terms[i];
    if (!term || use[i]) continue;
    if (!found[term]) {
      found[term] = [];
      const add = (p) => { if (p && p.url && !found[term].some(q => q.url === p.url)) found[term].push(p); };
      await freeSearch(commonsPhotos, 'Wikimedia', term, 3, add);
      if (found[term].length < 2) await freeSearch(openversePhotos, 'Openverse', term, 3, add);
      pics.photoPool = [...(pics.photoPool || []), ...found[term].filter(p => !(pics.photoPool || []).some(q => q.url === p.url))].slice(-40);
      pics.photoTerms = [...(pics.photoTerms || []), term].slice(-16);
    }
    await fillFrom(use, terms.length, found[term], banned, [i]);
  }
  return use;
}
// keeps searching free photo sites until every spot has a photo: new search words from the AI first,
// then the names in the headline, then the post's hashtags (broad words like "elephants" almost always find something)
async function searchUntilFull(d, copy, use, spots, banned) {
  const tried = [...new Set([...((copy && copy.photo_ideas) || []), ...(d.photoTerms || [])])];
  const rounds = [
    async () => (CFG.groqKey ? photoSearchTerms(CFG.groqKey, { headline: d.headline }, copy, tried).catch(e => { log('  no photo search words from the AI: ' + e.message); return []; }) : []),
    async () => headlineNames(d.headline),
    async () => hashtagTerms(copy),
  ];
  for (const round of rounds) {
    if (!emptySpots(use, spots).length) break;
    const terms = (await round()).filter(t => t && !tried.some(x => x.toLowerCase() === String(t).toLowerCase())).slice(0, 4);
    for (const term of terms) {
      if (!emptySpots(use, spots).length) break;
      tried.push(term);
      const found = [];
      const add = (p) => { if (p && p.url && !(d.photoPool || []).some(q => q.url === p.url) && !found.some(q => q.url === p.url)) found.push(p); };
      await freeSearch(commonsPhotos, 'Wikimedia', term, 3, add);
      await freeSearch(openversePhotos, 'Openverse', term, 3, add);
      d.photoPool = [...(d.photoPool || []), ...found].slice(-40);
      await fillFrom(use, spots, found, banned);
    }
  }
  d.photoTerms = tried.slice(-16);
  const left = emptySpots(use, spots).length;
  if (left) log(`  couldn't find a photo for ${left} spot${left > 1 ? 's' : ''}`);
  return use;
}
// the same, for photos that already have a spot each (use[i] = the photo for spot i, empty = the template icon stays)
async function loadPhotosAt(use) {
  const out = [];
  for (let i = 0; i < use.length; i++) {
    const p = use[i];
    out[i] = null;
    if (p && p.url) try { out[i] = { ...p, src: await fetchImage(p.url) }; } catch (e) { log(`  photo not used (${p.credit || 'attached'}): ${e.message}`); }
  }
  return out;
}
const photoCtx = (photos) => ({ photo: photos[0] ? photos[0].src : null, credit: photos[0] ? photos[0].credit : '', photos });
const photoCredits = (photos) => photos.filter(p => p && p.attribution).map(p => `${p.attribution} via ${p.credit || 'Wikimedia Commons'}`);
const keepPhoto = (p) => { if (!p) return null; const { src, ...rest } = p; return rest; };
function photoLine(d) {
  const use = (d.photoUse || []).filter(Boolean), spots = photoSpots(d.template, d.copy || {});
  if (!use.length) return '📷 No photos found, so the slides show the template icons. Reply with a picture attached to add one.';
  const by = {};
  for (const p of use) by[p.credit || 'you'] = (by[p.credit || 'you'] || 0) + 1;
  const empty = spots - use.length;
  return `📷 Photos: ${Object.entries(by).map(([k, n]) => `${n} from ${k}`).join(', ')}${empty > 0 ? ` (${empty} spot${empty > 1 ? 's' : ''} still show icons)` : ''}`;
}

async function makeDraft(I, story, template, opts = {}) {
  const id = story.id || 'p' + Date.now().toString(36);
  log(`Making an Instagram draft${template ? ' in template ' + template : ''}: ${story.headline}`);
  const sources = await gatherSources(story.links, { max: 3 });
  if (!sources.length) throw new Error("couldn't read any of the articles (the sites blocked the bot or the pages were too short)");
  if (!story.headline) story.headline = sources[0].title;
  let why = '';
  if (!template) ({ template, why } = await chooseTemplate(I, story, sources, { vary: !CFG.url })); // a link you sent gets the best fit, even if it repeats
  let copy, problems = [], removedNumbers = [];
  if (opts.hand) {
    // written by hand (the copy box): the text goes on the slides as it is
    if (!template) throw new Error('a post written by hand needs a letter in the template box');
    copy = normalize(opts.hand, template);
    if (opts.maxSlides > 0) copy.max_slides = opts.maxSlides;
    if (!complete(copy, template)) throw new Error(`the text in the copy box doesn't fill template ${template}`);
    why = 'written by hand';
  } else ({ copy, problems, removedNumbers } = await writePost(CFG.groqKey, story, sources, template, opts));
  trimToSlides(template, copy);
  if (!opts.hand && !complete(copy, template) && FALLBACK[template]) {
    log(`  the text didn't fit template ${template}, so it's template ${FALLBACK[template]} instead`);
    why = `template ${template} needed ${template === 'G' ? '3 story steps' : '2 word-for-word quotes'} the articles didn't have`;
    template = FALLBACK[template];
    ({ copy, problems, removedNumbers } = await writePost(CFG.groqKey, story, sources, template, opts));
    trimToSlides(template, copy);
  }
  const spots = photoSpots(template, copy);
  const pics = { headline: story.headline, photoPool: await photoPool(sources, copy.photo_ideas, spots + 2), photoTerms: [] };
  const banned = I.usedPhotos || [];
  // photos picked by hand (Wikimedia Commons file names in the copy box), one per spot in order
  const picked = [];
  const handFiles = opts.hand && Array.isArray(opts.hand.photos) ? opts.hand.photos.slice(0, spots) : [];
  for (let i = 0; i < handFiles.length; i++) {
    const p = await commonsFile(handFiles[i]).catch(e => { log(`  hand-picked photo not used: ${e.message}`); return null; });
    if (p) await fillFrom(picked, spots, [p], banned, [i]);
  }
  // G and H: a photo of what each slide is about (the step's photo words, the person speaking), then the rest from the pool
  const photos = await fillBySpot(picked, template, copy, pics, banned);
  await fillFrom(photos, spots, pics.photoPool, banned);
  if (emptySpots(photos, spots).length) await searchUntilFull(pics, copy, photos, spots, banned);
  for (let i = 0; i < spots; i++) if (!photos[i]) photos[i] = null;
  const outlets = [...new Set(sources.map(s => s.outlet))];
  copy.sources = outlets.join(', ');
  const outDir = CFG.dry ? path.resolve('out', id) : fs.mkdtempSync(path.join(os.tmpdir(), 'brief-post-'));
  const files = await renderPost(template, copy, { ...photoCtx(photos), sources: copy.sources }, outDir);
  const named = files.map((f, i) => { const n = path.join(outDir, `brief-${id}-${i + 1}.jpg`); fs.renameSync(f, n); return n; });
  const caption = buildCaption(copy, template, outlets, photoCredits(photos), { recruit: slidesFor(template, copy).includes('recruit') });
  // kept with the draft so a reply in Discord can change it later
  const src = sources.map(s => ({ outlet: s.outlet, title: s.title, text: s.text.slice(0, Math.floor(7000 / sources.length)) }));
  return { id, template, copy, caption, files: named, problems, removedNumbers, headline: story.headline, links: story.links, score: story.score || 0, viral: story.viral || 0, trending: story.trending || [], src, outlets,
    photoPool: pics.photoPool, photoTerms: pics.photoTerms, photoUse: photos.map(keepPhoto), photoUrl: (photos[0] || {}).url || '', credit: (photos[0] || {}).credit || '', templateWhy: why };
}

// the copy box on the Run workflow form: a post written by hand, as JSON in the template's keys (plus "photos": Commons file names)
function handCopy() {
  if (!CFG.copyJson) return null;
  try { const c = JSON.parse(CFG.copyJson); if (c && typeof c === 'object' && !Array.isArray(c)) return c; } catch (e) { throw new Error('the copy box is not valid JSON: ' + e.message); }
  throw new Error('the copy box should hold one JSON object');
}

// what we remember about a draft while it waits in Discord
function keepDraft(I, d, msgId, extra = {}) {
  I.drafts.push({ id: d.id, msgId, template: d.template, headline: d.headline, caption: d.caption, createdAt: Date.now(), status: CFG.autoPost ? 'approved' : 'pending', approvedAt: Date.now(),
    copy: d.copy, src: d.src, photoUrl: d.photoUrl || '', credit: d.credit || '', outlets: d.outlets || [], photoPool: d.photoPool || [], photoUse: d.photoUse || [], photoTerms: d.photoTerms || [], templateWhy: d.templateWhy || '', ...extra });
}

async function sendPreview(dc, I, d, sample) {
  const src = (d.links || []).slice(0, 4).map(l => `[${l.outlet}](<${l.link}>)`).join(' · ');
  const lines = [
    `**📸 Instagram post ready** · Template ${d.template} (${TEMPLATE_NAMES[d.template] || ''}) · ${d.files.length} slide${d.files.length === 1 ? '' : 's'}${d.templateWhy ? ` · picked because ${d.templateWhy}` : ''}`,
    `**${d.headline}**`,
    d.trending && d.trending.length ? `🔥 Trending: ${d.trending.slice(0, 2).map(t => `"${t.term}" (${fmtTraffic(t.traffic)} ${t.from === 'Wikipedia' ? 'readers' : 'searches'})`).join(', ')}` : '',
    d.viral ? `📈 Viral potential: ${d.viral}/10` : '',
    d.problems && d.problems.length ? `🔎 Fact check found and fixed: ${d.problems.slice(0, 3).map(p => p.slice(0, 110)).join(' / ')}` : '🔎 Fact check: nothing flagged',
    d.removedNumbers && d.removedNumbers.length ? `✂️ Took out numbers it couldn't find in the articles: ${d.removedNumbers.join(', ')}` : '',
    src ? `Sources: ${src}` : '',
    d.photoUse ? photoLine(d) : '',
    sample ? "🧪 This is a sample to test the setup. Reacting to it won't post anything."
      : CFG.autoPost ? '🤖 AUTO_POST is on, so this posts on the next run. React ❌ now to stop it.'
        : `React ✅ to post it on Instagram or ❌ to skip it. Posts today: ${postsToday(I)}/${CFG.maxPerDay}`,
    sample ? '' : '✏️ Something to fix? Reply to this message and say what to change. Reply "help" for more ways.',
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
async function reply(dc, d, text) { try { return await dc.reply(CFG.channel, d.msgId, text); } catch (e) { log('could not reply in Discord:', e.message); return null; } }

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
    if (d.status === 'pending' && Date.now() - (d.updatedAt || d.createdAt) > CFG.expireHours * HOUR) {
      d.status = 'expired';
      // nobody reacted in time: take the preview out of Discord, so it stops holding one of the 2 waiting spots
      try { await dc.remove(CFG.channel, d.msgId); log(`deleted a draft nobody reacted to within ${CFG.expireHours} hours: ${d.headline}`); }
      catch (e) { await reply(dc, d, `⌛ Nobody approved this within ${CFG.expireHours} hours, so it won't be posted.`); }
    }
  }
}

// the slide pictures of a preview message, in order
async function downloadSlides(dc, msgId, dir, prefix) {
  const msg = await dc.message(CFG.channel, msgId);
  const atts = (msg.attachments || []).filter(a => /\.jpe?g$/i.test(a.filename))
    .sort((a, b) => a.filename.localeCompare(b.filename, undefined, { numeric: true }));
  if (!atts.length) throw new Error('the slide pictures are missing from the Discord message');
  const files = [];
  for (const [i, a] of atts.entries()) {
    const r = await fetch(a.url);
    if (!r.ok) throw new Error(`could not download slide ${i + 1} from Discord`);
    const f = path.join(dir, `${prefix}${i + 1}.jpg`);
    fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
    files.push(f);
  }
  return files;
}

// ── what people ask for in the Discord channel ───────────────────
//  a reply to a draft changes it, "delete" takes a posted one down (after a 🗑️ confirm)
const EDIT_HELP = [
  '✏️ **Changing a draft before it posts.** Reply to the draft message with one of these:',
  '• Say what to fix in plain words, like "take out the Moon part" or "make the title shorter". The AI redoes the post, using only facts from the articles.',
  '• Change words yourself: "old words" -> "new words" (one change per line). Works on the slides and the caption.',
  '• Write the whole caption yourself: caption: your caption here (emojis are taken out: captions never have them)',
  '• Pictures: say "find pics" and the bot searches online for free photos that fit the story (or pick the words: "find pics of Kalahari elephants"). "different photo" swaps in other photos it already found, or attach your own picture. Add "slide 2" or "page 2" (or "the page that says ...") to change just that slide. "that photo doesn\'t fit" replaces the photo the last change put in, and "same photo twice" takes out the repeat. Every picture spot gets a photo and no photo is used twice.',
  'The new version shows up here within about 5 minutes. React ✅ on the new version to post it.',
  '🗑️ Already posted and needs to come down? Reply "delete" to the "Posted on Instagram" message, or send "delete" with the post\'s Instagram link.',
].join('\n');
const isOpen = (d) => !d.sample && (d.status === 'pending' || d.status === 'approved') && !!d.msgId;
const big = (id) => { try { return BigInt(id || 0); } catch (_) { return 0n; } }; // Discord IDs are big numbers

const byId = (a, b) => (big(a) < big(b) ? -1 : big(a) > big(b) ? 1 : 0);
const cleanText = (s) => String(s || '').replace(/<@[!&]?\d+>/g, '').trim(); // without @mentions
const IG_LINK = /instagram\.com\/(?:[\w.]+\/)?(?:p|reels?|tv)\/([\w-]+)/i;
const answerTo = (dc, m, t) => dc.send(CFG.channel, { content: t.slice(0, 1900), message_reference: { message_id: m.id, fail_if_not_exists: false }, allowed_mentions: { parse: [] } })
  .catch(e => log('could not answer in Discord:', e.message));
// the draft a message belongs to: its preview (any version), its "Posted on Instagram" message, or a message in the back-and-forth about it
const draftFor = (I, msgId) => msgId ? I.drafts.find(d => d.msgId === msgId || d.postedMsgId === msgId || (d.oldMsgIds || []).includes(msgId) || (d.threadIds || []).includes(msgId)) : null;

// what people wrote in the channel since the last look, oldest first (bots left out)
async function newMessages(dc, I) {
  const ch = CFG.channel || I.channel;
  let after = I.cursor;
  if (!after) {
    // first look: start at the oldest draft that can still change, or else at the newest message
    after = I.drafts.filter(isOpen).map(d => d.seen || d.msgId).sort(byId)[0];
    if (!after) return { list: [], cursor: ((await dc.messages(ch)) || []).map(m => m.id).sort(byId).pop() || null };
  }
  const all = [];
  for (let page = 0; page < 5; page++) {
    const batch = ((await dc.messages(ch, after)) || []).sort((a, b) => byId(a.id, b.id));
    if (!batch.length) break;
    all.push(...batch);
    after = batch[batch.length - 1].id;
    if (batch.length < 100) break;
  }
  return { list: all.filter(m => !(m.author && m.author.bot)), cursor: after };
}

// "delete" / "delete this post" / "take it down" as a reply, or "delete" + an Instagram link anywhere
function deleteAsk(text) {
  const link = text.match(IG_LINK);
  if (link && /\b(delete|remove|take\s+(it\s+)?down)\b/i.test(text)) return { code: link[1] };
  if (/^\W*(please\s+)?(delete|remove|take\s+(it\s+|this\s+|this one\s+)?down)(\s+(it|this|that|this one|this post|that post|the post|post|from (insta(gram)?|ig)|now|please))*\W*$/i.test(text)) return { bare: true };
  return null;
}

// a post the bot made, or else any post on the account with that link code
async function findPost(I, code) {
  const mine = I.posted.find(p => p.mediaId && (p.permalink || '').includes('/' + code));
  if (mine) return mine;
  const hit = await findMediaByCode({ token: CFG.igToken, userId: CFG.igUser, code });
  return hit ? { mediaId: hit.id, permalink: hit.permalink } : null;
}

async function askDelete(dc, I, m, d, ask) {
  if (CFG.approvers.length && !CFG.approvers.includes(m.author.id)) return 'done';
  // a draft that isn't posted yet just gets skipped (same as ❌)
  if (ask.bare && d && isOpen(d)) { d.status = 'skipped'; await answerTo(dc, m, "👍 Skipped. This one won't be posted."); return 'done'; }
  let target = null;
  if (ask.code) target = await findPost(I, ask.code);
  else if (d && d.status === 'posted') target = I.posted.find(p => p.id === d.id && p.mediaId) || null;
  if (!target && m.referenced_message) {
    const code = (String(m.referenced_message.content || '').match(IG_LINK) || [])[1];
    if (code) target = await findPost(I, code);
  }
  if (!target) { await answerTo(dc, m, 'I couldn\'t tell which post to delete. Reply "delete" to the bot\'s "Posted on Instagram" message, or send "delete" with the post\'s Instagram link.'); return 'done'; }
  if (target.deleted || I.deletes.some(x => x.mediaId === target.mediaId && x.status === 'deleted')) { await answerTo(dc, m, 'That post is already deleted.'); return 'done'; }
  const who = (m.author && (m.author.global_name || m.author.username)) || 'someone';
  const msg = await dc.send(CFG.channel, {
    content: `⚠️ **Delete this post from Instagram for good?** ${target.permalink || ''}\nReact 🗑️ on this message to confirm. If nobody does within 2 hours, the post stays up.`,
    message_reference: { message_id: m.id, fail_if_not_exists: false }, allowed_mentions: { parse: [] },
  });
  await dc.react(CFG.channel, msg.id, '🗑️');
  I.deletes.push({ ask: msg.id, mediaId: target.mediaId, permalink: target.permalink || '', by: who, at: Date.now(), status: 'waiting' });
  log(`${who} asked to delete ${target.permalink || target.mediaId}`);
  return 'done';
}

// deletes the posts whose 🗑️ confirm got a tap
async function checkDeletes(dc, I, botId) {
  for (const x of I.deletes.filter(x => x.status === 'waiting')) {
    const say = (t) => dc.send(CFG.channel, { content: t.slice(0, 1900), message_reference: { message_id: x.ask, fail_if_not_exists: false }, allowed_mentions: { parse: [] } }).catch(e => log('could not answer in Discord:', e.message));
    let users;
    try { users = ((await dc.reactors(CFG.channel, x.ask, '🗑️')) || []).filter(u => u.id !== botId && !u.bot && (!CFG.approvers.length || CFG.approvers.includes(u.id))); }
    catch (e) { if (/ 404 /.test(e.message)) x.status = 'cancelled'; else log('could not read the delete confirm:', e.message); continue; }
    if (!users.length) {
      if (Date.now() - x.at > 2 * HOUR) { x.status = 'expired'; await say('⌛ Nobody confirmed, so the post stays up.'); }
      continue;
    }
    try {
      await deleteMedia({ token: CFG.igToken, mediaId: x.mediaId });
      x.status = 'deleted'; x.deletedAt = Date.now(); x.confirmedBy = users[0].username;
      const p = I.posted.find(p => p.mediaId === x.mediaId);
      if (p) { p.deleted = Date.now(); I.usedPhotos = (I.usedPhotos || []).filter(u => u.post !== p.id); } // its photos can be used again
      await say(`🗑️ Deleted from Instagram (confirmed by ${users[0].username}).`);
      log('DELETED:', x.permalink || x.mediaId);
    } catch (e) {
      x.status = 'failed'; x.error = e.message;
      const perm = /permission|not supported|unsupported|code (3|10|100|200)\)/i.test(e.message);
      await say(`⚠️ Couldn't delete it: ${e.message}\n` + (perm ? "The Instagram token isn't allowed to delete posts yet (it needs the instagram_manage_contents permission, see the README). For now, delete it in the Instagram app." : 'You can delete it in the Instagram app.'));
      log('could not delete:', e.message);
    }
  }
}

// "old words" -> "new words": finds them even when some words are highlighted with *stars* or the case differs
function swapText(s, a, b) {
  if (typeof s !== 'string' || !a.trim()) return s;
  const pat = a.trim().split(/\s+/).map(w => [...w].map(ch => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\**')).join('\\**\\s+\\**');
  for (const flags of ['g', 'gi']) {
    if (!new RegExp(pat, flags).test(s)) continue;
    const out = s.replace(new RegExp(pat, flags), () => b);
    return (out.match(/\*/g) || []).length % 2 ? out.replace(/\*/g, '') : out; // never leave half a *highlight*
  }
  return s;
}
const SLIDE_KEYS = new Set(['title', 'sub', 'kicker', 'kicker_text', 's2_title', 's2_sub', 's2_points', 'stats', 's4_title', 's4_points', 'two', 'next_title', 'next', 'unknown', 'sources', 'label', 'steps', 'exchanges']);
function swapInCopy(copy, a, b) {
  const hits = { slide: 0, caption: 0 };
  const walk = (v, part) => {
    if (typeof v === 'string') { const n = swapText(v, a, b); if (n !== v) hits[part]++; return n; }
    if (Array.isArray(v)) return v.map(x => walk(x, part));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, part)]));
    return v;
  };
  for (const k of Object.keys(copy)) copy[k] = walk(copy[k], SLIDE_KEYS.has(k) ? 'slide' : 'caption');
  return hits;
}

// the words on each slide, to find "the page that says the spike"
const SLIDE_TEXT = {
  photo_serif: c => [c.title], photo_flash: c => [c.label, c.title], photo_inset: c => [c.title, c.sub], story_cover: c => [c.title, c.sub],
  story_step: (c, name, i) => [((c.steps || [])[i] || {}).text],
  quote_pair: (c, name, i) => { const x = (c.exchanges || [])[i] || {}; return [x.q_by, x.q, x.a_by, x.a]; },
  cover: c => [c.title, c.sub], cover_b: c => [c.title, c.kicker, ...(c.kicker_text || [])], cover_c: c => [c.title, c.sub],
  bullets: (c, name) => (name === 'matters' ? [c.s4_title, ...(c.s4_points || [])] : [c.s2_title, c.s2_sub, ...(c.s2_points || [])]),
  bullets_c: c => [c.s2_title, c.s2_sub, ...(c.s2_points || [])],
  two: c => (c.two || []).map(x => (x && typeof x === 'object' ? Object.values(x).join(' ') : x)),
  stats: c => (c.stats || []).map(x => (x && typeof x === 'object' ? Object.values(x).join(' ') : x)),
  next: c => [c.next_title, ...(c.next || [])], next_c: c => [c.unknown_title, ...(c.unknown || [])],
};
const slideTexts = (template, copy) => slideKinds(template, copy).map(({ name, kind, index }) =>
  (SLIDE_TEXT[kind] ? SLIDE_TEXT[kind](copy, name, index) : []).filter(x => typeof x === 'string').join(' ').replace(/\*/g, ''));
const FILLER = new Set(['the', 'a', 'an', 'that', 'this', 'it', 'its', 'is', 'are', 'was', 'of', 'and', 'or', 'to', 'in', 'on', 'for', 'with', 'about', 'says', 'say', 'said', 'mentions', 'page', 'slide', 'part', 'one', 'pic', 'pics', 'picture', 'pictures', 'photo', 'photos', 'image', 'images']);
const plainWords = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(w => w.length > 2 && !FILLER.has(w)).map(w => w.replace(/(ies|es|s)$/, ''));
// the picture spots a reply is about: "slide 3" / "page 3", "the cover", "the last slide", "the page that says the spike",
// or all of them. `named` says whether they pointed at one slide; `focus` is that slide's text (for picking search words)
function picTarget(template, copy, text) {
  const t = String(text || ''), all = [...Array(photoSpots(template, copy)).keys()];
  const onSlide = slidesFor(template, copy).map((_, i) => spotsOnSlide(template, copy, i + 1));
  const words = slideTexts(template, copy);
  const at = (n) => (onSlide[n - 1] && onSlide[n - 1].length ? { spots: onSlide[n - 1], named: true, focus: words[n - 1] || '' } : null);
  if (/\b(cover|first\s+(slide|page))\b/i.test(t)) return at(1) || { spots: [0], named: true, focus: words[0] || '' };
  const num = t.match(/\b(?:slide|page)\s*#?(\d)\b/i) || t.match(/\b(\d)(?:st|nd|rd|th)\s+(?:slide|page)\b/i);
  if (num && at(Number(num[1]))) return at(Number(num[1]));
  if (/\blast\s+(slide|page)\b/i.test(t)) { const n = onSlide.map((sp, i) => (sp.length ? i + 1 : 0)).filter(Boolean).pop(); if (n) return at(n); }
  const says = t.match(/\b(?:page|slide|one|part|box|section)\s+(?:that|which|where|with|about|that's|thats)\s+(.{3,80})/i);
  if (says) {
    const want = plainWords(says[1]);
    let best = 0, top = 0;
    words.forEach((w, i) => { const have = plainWords(w).join(' '); const score = want.filter(x => have.includes(x)).length; if (onSlide[i].length && score > top) { best = i + 1; top = score; } });
    if (best) return at(best);
  }
  return { spots: all, named: false, focus: '' };
}
const spotSlide = (template, copy) => { const m = {}; slidesFor(template, copy).forEach((_, i) => spotsOnSlide(template, copy, i + 1).forEach(sp => { m[sp] = i; })); return m; };
// small talk ("nice", "ok", emojis) isn't a change request
const isChat = (text, atts) => !(atts && atts.length) && (!text || /^(ok(ay)?|k|nice|good|great|cool|lgtm|looks? (good|great|fine)|yes|yep|yeah|no|nope|thanks?( you)?|ty|perfect|love (it|this)|lol|haha|wow|fire)\b[\s\W]*$/iu.test(text) || /^[\p{Extended_Pictographic}\s\u200d\ufe0f]+$/u.test(text));
const PIC_WORDS = /\b(pics?|pict?u?res?|pitcures?|photos?|phtos?|photoes|fotos?|images?|imges|imgs?|icons?|magnifying)\b/i;
// "that photo doesn't fit", "irrelevant" (also misspelled), "wrong pic"
const BAD_PIC = /\b(irr?ell?[ae]v[ae]nt|not\s+relevant|unrelated|wrong|random|weird|ugly|bad|does\s*n[o']?t\s+(fit|match|make\s+sense)|nothing\s+to\s+do)\b/i;
// "the same photo twice", "don't reuse"
const REPEAT_PIC = /\b(same|duplicates?|duplicated|twice|repeat(ed|s|ing)?|reuse[ds]?|reusing)\b/i;

// returns 'done', or 'later' when the change needs the slide maker and it isn't installed in this run
async function handleEdit(dc, I, d, m, renderOk) {
  const text = cleanText(m.content);
  const who = (m.author && (m.author.global_name || m.author.username)) || 'someone';
  // replies to this message, or to the bot's answer, still count as being about this draft
  const thread = (id) => { if (id) d.threadIds = [...(d.threadIds || []), id].slice(-30); };
  thread(m.id);
  const answer = async (t) => { const r = await answerTo(dc, m, t); thread(r && r.id); return r; };
  if (CFG.approvers.length && !CFG.approvers.includes(m.author.id)) return 'done';
  const atts = (m.attachments || []).filter(a => /^image\/(jpeg|png|webp)/i.test(a.content_type || '') || /\.(jpe?g|png|webp)$/i.test(a.filename || ''));
  if (!text && !atts.length) { await answer("I couldn't read that reply. Keep the @ mention on when you reply (it's on by default), or turn on Message Content Intent for the bot (see the README)."); return 'done'; }
  if (/^\W*(help|commands?|\?)\W*$/i.test(text)) { await answer(EDIT_HELP); return 'done'; }
  // "looks good", "nice 🔥" and emoji-only replies aren't change requests
  if (isChat(text, atts)) return 'done';
  if ((d.edits || 0) >= 15) { await answer('This draft has been changed 15 times already. Tap ❌ and make a new one.'); return 'done'; }

  let copy = d.copy ? JSON.parse(JSON.stringify(d.copy)) : null;
  let cap = d.captionOverride || '', outlets = [...(d.outlets || [])], what = '', removed = [], slidesChanged = false;
  const oldUse = d.photoUse || (d.photoUrl ? [{ url: d.photoUrl, credit: d.credit }] : []);
  let use = oldUse.map(p => (p ? { ...p } : null)), picWhat = '', picFail = '';
  const changed = []; // the picture spots this change touches (so "that photo doesn't fit" next time knows which one)
  let fixRepeats = null; // they said a photo is in the post twice
  const capMatch = text.match(/^\s*caption\s*:\s*([\s\S]+)$/i);
  const swaps = [...text.matchAll(/["“”]([^"“”\n]+)["“”]\s*(?:->|→|=>)\s*["“”]([^"“”\n]*)["“”]/g)].map(x => [x[1], x[2]]);
  if (capMatch) {
    cap = noEmoji(capMatch[1].trim()).slice(0, 2200); // captions never have emojis
    if (!cap) { await answer('Write the caption right after "caption:".'); return 'done'; }
    what = 'new caption';
  } else if (swaps.length) {
    const missing = [];
    for (const [a, b] of swaps) {
      let hits = 0;
      if (copy) { const h = swapInCopy(copy, a, b); hits += h.slide + h.caption; if (h.slide) slidesChanged = true; }
      const o2 = outlets.map(o => swapText(o, a, b)); if (o2.join('|') !== outlets.join('|')) { outlets = o2; hits++; }
      const base = cap || (copy ? '' : d.caption);
      if (base) { const c2 = swapText(base, a, b); if (c2 !== base) { cap = c2; hits++; } }
      if (!hits) missing.push(a);
    }
    if (missing.length === swaps.length) { await answer(`I couldn't find ${missing.map(x => `"${x}"`).join(', ')} in this post. Copy the words exactly as they show up.`); return 'done'; }
    const done = swaps.filter(([a]) => !missing.includes(a));
    what = 'changed ' + done.map(([a, b]) => `"${a}" → "${b}"`).join(', ') + (missing.length ? ` (couldn't find ${missing.map(x => `"${x}"`).join(', ')})` : '');
  } else {
    if (!copy || !d.src) { await answer("I can't redo this draft because it was made before editing was added. You can still change words yourself with \"old\" -> \"new\", or tap ❌ and make a new one."); return 'done'; }
    if (!renderOk) return 'later';
    // pictures: their own attached pictures, or other photos the bot found for this story
    const spots = photoSpots(d.template, copy || {});
    const picAsk = atts.length > 0 || PIC_WORDS.test(text);
    const target = picTarget(d.template, copy || {}, text);
    const where = target.spots;
    if (atts.length) {
      const mine = atts.slice(0, where.length);
      mine.forEach((a, i) => { use[where[i]] = { url: a.url, credit: '', mine: true }; changed.push(where[i]); });
      picWhat = `put in your ${mine.length === 1 ? 'picture' : mine.length + ' pictures'}`;
    } else if (picAsk) {
      const keep = /\b(keep|leave)\b/i.test(text);
      const bad = !keep && BAD_PIC.test(text);
      if (!keep && REPEAT_PIC.test(text)) fixRepeats = { sameSlide: /\b(one|same|1|a|that)\s+(slide|page)\b/i.test(text), spots: target.named ? where : null };
      const wantsSwap = !keep && (bad || /\b(different|another|other|change|swap|replace|new|better|instead)\b/i.test(text));
      const wantsSearch = bad || /\b(find|search|look\s*(?:up|for)|google|online|internet|web)\b/i.test(text);
      // "that photo doesn't fit" with no slide named: the photos the last picture change put in, or else the ones from free photo sites
      let which = where;
      if (bad && !target.named) {
        const last = (d.lastPicSpots || []).filter(i => i < spots && use[i]);
        const free = where.filter(i => use[i] && use[i].attribution && !isMine(use[i]));
        which = last.length ? last : free.length ? free : where.filter(i => i !== 0 || spots === 1);
      }
      let unused = (d.photoPool || []).filter(p => !use.some(u => u && u.url === p.url));
      // search online when they ask (or say a photo doesn't fit), or when the photos found with the draft have run out
      let searched = null;
      if (wantsSearch || !unused.length) {
        searched = await findPhotosOnline(d, copy, text, [...(d.photoPool || []), ...use], target.focus);
        d.photoPool = [...(d.photoPool || []), ...searched.found].slice(-40);
        unused = wantsSearch ? searched.found : [...unused, ...searched.found];
      }
      const empty = which.filter(i => !use[i]);
      // a search with no slide named replaces every photo but the cover's (the cover keeps the article's own photo)
      const filled = which.filter(i => use[i] && (target.named || bad || !wantsSearch || i !== 0 || spots === 1));
      const found = searched && searched.found.length ? ` (searched online for "${searched.terms.join('", "')}")` : '';
      if (empty.length && unused.length) {
        const add = empty.slice(0, unused.length).map((i, k) => { use[i] = unused[k]; changed.push(i); return unused[k]; });
        picWhat = `added ${add.length} more photo${add.length > 1 ? 's' : ''} from ${[...new Set(add.map(p => p.credit || 'you'))].join(', ')}${found}`;
      } else if ((wantsSwap || wantsSearch) && filled.length && unused.length) {
        const swap = filled.slice(0, unused.length).map((i, k) => { use[i] = unused[k]; changed.push(i); return i; });
        picWhat = `swapped in ${swap.length === 1 ? 'a different photo' : swap.length + ' different photos'}${found}`;
      } else if (fixRepeats) picWhat = ''; // the repeated photo comes out when the slides are redrawn
      else if (!unused.length) picFail = searched && searched.terms.length
        ? `I searched online for "${searched.terms.join('", "')}" but found no free photos that fit. Try other words, like "find pics of" and a place or person in the story, or reply with your own picture attached.`
        : "I couldn't find any more photos for this story. Reply to the draft with a picture attached and I'll put it on the slides.";
      else picFail = spots === 1
        ? 'This template only has room for one photo (on the cover). Say "different photo" to swap it, or reply with your own picture attached.'
        : 'Every picture spot already has a photo. Say "different photo" to swap them, or reply with your own picture attached.';
    }
    let textNote = '';
    // a short reply that's only about pictures ("find pics of the dam") doesn't need the AI to look at the text
    const picOnly = picAsk && !atts.length && text.length <= 140 && !/\b(title|caption|text|words?|lines?|sentences?|facts?|wrong|typo|spelling|shorter|longer|rewrite|headline|bullets?|stats?|numbers?|quotes?)\b/i.test(text);
    if (CFG.groqKey && text && !picOnly && !(atts.length && text.split(/\s+/).length <= 6)) {
      try {
        const r = await editPost(CFG.groqKey, { headline: d.headline }, d.src, copy, text, d.template);
        const { sources: _s, ...before } = copy;
        if (JSON.stringify(normalize(r.copy, d.template)) !== JSON.stringify(normalize(before, d.template))) {
          copy = trimToSlides(d.template, { ...r.copy, sources: copy.sources });
          removed = r.removedNumbers;
          textNote = r.note || 'changed the text';
          if (/caption/i.test(text)) cap = ''; // they asked about the caption, so the AI's new caption replaces a hand-written one
        }
      } catch (e) { if (!picWhat) { await answer(`⚠️ Couldn't make that change: ${e.message}. Try again, or change the words yourself with "old" -> "new".`); return 'done'; } }
    }
    if (!picWhat && !textNote && !fixRepeats) {
      await answer(picFail || "Nothing in the text changed, so there's no new version. I can edit the words on the slides and in the caption (using facts from the articles), and the pictures: say \"add pictures\" or attach your own.");
      return 'done';
    }
    what = [picWhat, textNote].filter(Boolean).join('; ');
    slidesChanged = true;
  }
  if (slidesChanged && !renderOk) return 'later';

  // new slides if the slide text changed, otherwise the same pictures again
  const v = (d.edits || 0) + 2;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brief-edit-'));
  let files;
  let photos = null;
  if (slidesChanged) {
    photos = await loadPhotosAt(use);
    const notes = [];
    const lost = use.filter(Boolean).length - photos.filter(Boolean).length;
    if (lost) notes.push(`${lost} picture${lost > 1 ? 's' : ''} couldn't be downloaded`);
    // every picture spot gets a photo, and never the same photo twice
    const spots = photoSpots(d.template, copy);
    await printsFor(photos);
    const kept = [], out = [];
    for (const i of [...photos.keys()].sort((a, b) => (isMine(photos[b]) - isMine(photos[a])) || a - b)) { // their own pictures win, then the earlier spot
      if (!photos[i]) continue;
      if (isRepeat(photos[i], kept)) { out.push(photos[i]); photos[i] = null; changed.push(i); } else kept.push(photos[i]);
    }
    // they only said a photo is in the post twice, but no two are exact copies: take out one of the two that look most alike
    if (fixRepeats && !out.length && !picWhat) {
      const slideOf = spotSlide(d.template, copy);
      const pairs = [];
      for (let i = 0; i < spots; i++) for (let j = i + 1; j < spots; j++) {
        const a = photos[i], b = photos[j];
        if (!a || !b || !a.print || !b.print || a.print.length !== b.print.length) continue;
        if (fixRepeats.sameSlide && slideOf[i] !== slideOf[j]) continue;
        if (fixRepeats.spots && !fixRepeats.spots.includes(i) && !fixRepeats.spots.includes(j)) continue;
        pairs.push([bitsApart(a.print, b.print), i, j]);
      }
      pairs.sort((x, y) => x[0] - y[0]);
      if (pairs.length) {
        const [, i, j] = pairs[0];
        // the one on the slide they named, else the later one, but never their own picture
        const k = fixRepeats.spots ? (fixRepeats.spots.includes(j) ? j : i) : (isMine(photos[j]) && !isMine(photos[i]) ? i : j);
        out.push(photos[k]); photos[k] = null; changed.push(k);
      }
    }
    if (out.length) { log(`  took out ${out.length} repeated photo${out.length > 1 ? 's' : ''}`); notes.push(out.length === 1 ? 'took out a photo that was in the post twice' : `took out ${out.length} photos that were in the post twice`); }
    const before = emptySpots(photos, spots);
    if (before.length) {
      // photos taken out or swapped out by this change don't come back
      const gone = [...out, ...oldUse.filter((p, i) => p && !(use[i] && use[i].url === p.url))];
      const skip = [...(I.usedPhotos || []), ...gone];
      await fillFrom(photos, spots, d.photoPool || [], skip);
      if (emptySpots(photos, spots).length) await searchUntilFull(d, copy, photos, spots, skip);
      const left = emptySpots(photos, spots), filled = before.filter(i => !left.includes(i));
      changed.push(...filled);
      if (filled.length) notes.push(`filled ${filled.length} empty picture spot${filled.length > 1 ? 's' : ''} with new photos`);
      if (left.length) notes.push(`couldn't find photos for ${left.length} spot${left.length > 1 ? 's' : ''}: reply with your own picture attached to fill ${left.length > 1 ? 'them' : 'it'}`);
    }
    for (let i = 0; i < spots; i++) if (!photos[i]) photos[i] = null;
    what = [what, ...notes].filter(Boolean).join('; ') || "checked the photos: none of them is in the post twice";
    const made = await renderPost(d.template, copy, { ...photoCtx(photos), sources: copy.sources }, dir);
    files = made.map((f, i) => { const n = path.join(dir, `brief-${d.id}-v${v}-${i + 1}.jpg`); fs.renameSync(f, n); return n; });
  } else {
    files = await downloadSlides(dc, d.msgId, dir, `brief-${d.id}-v${v}-`);
  }
  const caption = noEmoji(cap || buildCaption(copy, d.template, outlets, photoCredits(photos || d.photoUse || []), { recruit: slidesFor(d.template, copy).includes('recruit') }));
  const lines = [
    `✏️ **Updated version** (asked by ${who}): ${what}`.slice(0, 500),
    `**${d.headline}**`,
    removed.length ? `✂️ Took out numbers it couldn't find in the articles: ${removed.join(', ')}` : '',
    `React ✅ on this version to post it or ❌ to skip it. Reply to it for more changes. Posts today: ${postsToday(I)}/${CFG.maxPerDay}`,
  ].filter(Boolean);
  const msg = await dc.send(CFG.channel, {
    content: lines.join('\n').slice(0, 1990),
    embeds: [{ title: 'Caption', description: caption.slice(0, 4000), color: 0x3a5bd6 }],
    message_reference: { message_id: m.id, fail_if_not_exists: false }, allowed_mentions: { parse: [] },
  }, files);
  await dc.react(CFG.channel, msg.id, '✅');
  await dc.react(CFG.channel, msg.id, '❌');
  // the old preview stays for reference, but its ✅ no longer counts
  try {
    await dc.edit(CFG.channel, d.msgId, { content: '🗑️ Old version. It was replaced by an updated one below, so reacting here does nothing.' });
    for (const e of ['✅', '❌']) await dc.unreact(CFG.channel, d.msgId, e).catch(() => {});
  } catch (e) { log('could not mark the old preview:', e.message); }
  d.oldMsgIds = [...(d.oldMsgIds || []), d.msgId].slice(-20);
  d.msgId = msg.id;
  if (copy) d.copy = copy;
  if (photos) { d.photoUse = photos.map(keepPhoto); d.photoUrl = photos[0] ? photos[0].url : ''; d.credit = photos[0] ? photos[0].credit : ''; }
  if (changed.length) d.lastPicSpots = [...new Set(changed)].sort((a, b) => a - b);
  if (cap) d.captionOverride = noEmoji(cap); else delete d.captionOverride;
  d.outlets = outlets;
  d.caption = caption;
  d.status = 'pending'; delete d.told; d.updatedAt = Date.now(); d.edits = (d.edits || 0) + 1;
  log(`changed "${d.headline}" for ${who}: ${what}`);
  return 'done';
}

async function handleMessage(dc, I, m, renderOk) {
  const ref = m.message_reference && m.message_reference.message_id;
  const d = draftFor(I, ref);
  if (d && d.seen && byId(m.id, d.seen) <= 0) return 'done';
  const ask = deleteAsk(cleanText(m.content));
  const toBot = d || (m.referenced_message && m.referenced_message.author && m.referenced_message.author.bot);
  if (ask && (ask.code || toBot)) return askDelete(dc, I, m, d, ask); // "delete" replies to people's messages are just chat
  if (d && isOpen(d)) return handleEdit(dc, I, d, m, renderOk);
  if (d && !d.sample && d.status !== 'posted' && !isChat(cleanText(m.content), m.attachments)) {
    const why = { skipped: 'it was skipped (❌)', expired: "it expired before anyone approved it", failed: "posting it failed", cancelled: 'it was cancelled', deleted: 'it was deleted' }[d.status] || 'it is closed';
    await answerTo(dc, m, `I can't change this draft anymore because ${why}. To redo the story, run the workflow again with the article link (Actions → Run workflow → url).`);
  }
  return 'done';
}

async function checkChannel(dc, I) {
  let res;
  try { res = await newMessages(dc, I); } catch (e) { log('could not read the channel:', e.message); return; }
  const renderOk = canRender();
  for (const m of res.list) {
    let r = 'done';
    try { r = await handleMessage(dc, I, m, renderOk); } catch (e) {
      log('could not handle a message:', e.message);
      await answerTo(dc, m, `⚠️ Something went wrong: ${e.message}`);
    }
    if (r === 'later') { log('a change needs the slide maker, so it waits for the next run'); return; } // starts here next time
    I.cursor = m.id;
  }
  if (res.cursor && byId(res.cursor, I.cursor) > 0) I.cursor = res.cursor;
}

// for --needs-render: is someone waiting for a change to a draft?
async function editsWaiting(I) {
  if (!CFG.botToken || !(CFG.channel || I.channel) || !I.drafts.some(isOpen)) return false;
  try {
    const { list } = await newMessages(discord(CFG.botToken), I);
    return list.some(m => { const d = draftFor(I, m.message_reference && m.message_reference.message_id); return d && isOpen(d) && !deleteAsk(cleanText(m.content)); });
  } catch (_) { return false; }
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
  let ready = I.drafts.filter(d => d.status === 'approved').sort((a, b) => a.approvedAt - b.approvedAt);
  // Run workflow with mode "now": post what's approved right away, at any hour (the daily limit still counts); "latest": only the one approved last
  const now = CFG.mode === 'now' || CFG.mode === 'latest';
  if (CFG.mode === 'latest') ready = ready.slice(-1);
  for (const d of ready) {
    if (Date.now() - d.createdAt > 24 * HOUR) { d.status = 'expired'; await reply(dc, d, "⌛ This one is over a day old now, so I didn't post it."); continue; }
    const today = postsToday(I);
    const nextOk = lastPostAt(I) + CFG.gapHours * HOUR;
    let wait = '';
    if (today >= CFG.maxPerDay) wait = `there are already ${today} posts today, so it will go out tomorrow after ${H0} AM (tap ❌ to drop it)`;
    else if (!now && Date.now() < nextOk) wait = `it will post around ${timeET(nextOk)} to keep posts ${CFG.gapHours} hour${CFG.gapHours === 1 ? '' : 's'} apart`;
    else if (!now && (hourNow() < H0 || hourNow() > H1)) wait = `it will post after ${H0} AM`;
    if (wait) { if (d.told !== wait.slice(0, 20)) { d.told = wait.slice(0, 20); await reply(dc, d, `👍 Approved. ${wait[0].toUpperCase() + wait.slice(1)}.`); } continue; }
    try {
      log('posting to Instagram:', d.headline);
      const files = await downloadSlides(dc, d.msgId, fs.mkdtempSync(path.join(os.tmpdir(), 'brief-pub-')), '');
      const urls = hostImages(files, d.id);
      await waitPublic(urls[0]);
      const res = await publishCarousel({ token: CFG.igToken, userId: CFG.igUser, imageUrls: urls, caption: noEmoji(d.caption), aiLabel: CFG.aiLabel });
      d.status = 'posted'; d.postedAt = Date.now(); d.permalink = res.permalink;
      rememberPhotos(I, d); // later posts won't reuse these photos
      I.posted.push({ id: d.id, template: d.template, at: Date.now(), permalink: res.permalink, mediaId: res.id });
      const done = await reply(dc, d, `✅ Posted on Instagram${res.permalink ? ': ' + res.permalink : '!'}\nAdd music from the Instagram app if you want (the API can't add songs).\nNeed it gone? Reply "delete" to this message.`);
      if (done) d.postedMsgId = done.id;
      log('POSTED:', res.permalink || res.id);
      if (!now) return; // one post per run (mode "now" posts everything that's approved)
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
  else try {
    const me = await whoAmI(CFG.igToken); ok(`Instagram token works (@${me.username}, id ${me.user_id})`);
    const del = await deletePermission(CFG.igToken);
    if (del.ok) ok('Bot can delete posts when you ask it to');
    else if (del.ok === false) warn("Bot can't delete posts yet: the Instagram token is missing the instagram_manage_contents permission" + (del.why ? ` (${del.why})` : '') + (del.granted ? `. It has: ${del.granted.join(', ') || 'nothing listed'}` : ''));
    else warn("Couldn't check if the bot can delete posts: " + del.why);
  } catch (e) { bad('Instagram token problem: ' + e.message); }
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
    // a draft past its time is deleted at the start of the run, which frees a spot for a new one (nothing here is saved)
    for (const d of I.drafts) if (d.status === 'pending' && Date.now() - (d.updatedAt || d.createdAt) > CFG.expireHours * HOUR) d.status = 'expired';
    const waiting = freshQueue(I).length > 0 || scoutDue(I) || CFG.mode === 'trend';
    const yes = CFG.mode !== 'check' && (!!CFG.url || CFG.mode === 'sample' || (!!CFG.botToken && !!CFG.groqKey && waiting && !whyNotDraft(I)) || await editsWaiting(I));
    console.log('render=' + (yes ? 'true' : 'false'));
    return;
  }
  if (CFG.mode === 'check') return runCheck();

  if (CFG.dry) {
    if (!CFG.url) { console.log('Use --dry with --url <article link>'); return; }
    if (!CFG.groqKey) { console.log('Set GROQ_API_KEY first'); return; }
    const asked = String(argVal('--template') || '').toUpperCase();
    const d = await makeDraft(I, { headline: '', links: [{ outlet: new URL(CFG.url).hostname.replace(/^www\./, ''), link: CFG.url }] }, TEMPLATES.includes(asked) ? asked : null);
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
    I.channel = CFG.channel; // lets the quick "anything to make?" step look for replies

    await checkChannel(dc, I); // changes asked for in Discord go first, so a ✅ always counts for the newest version
    await checkDeletes(dc, I, me.id);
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
        const picked = String(argVal('--template') || process.env.TEMPLATE || '').trim().toUpperCase(); // the template box on the Run workflow form
        const d = await makeDraft(I, story, TEMPLATES.includes(picked) ? picked : null, { maxSlides: CFG.maxSlides, note: CFG.note, hand: handCopy() }); // blank: the bot picks the template that fits
        // stories from a link haven't been rated yet, so ask the AI how likely it is to go viral
        try {
          const r = await groqJSON(CFG.groqKey, [{ role: 'user', content: `News story: ${d.headline}\n${d.copy.sub || ''}\n\nRate 1-10 how likely teens on Instagram and TikTok are to share, comment on or search this story (surprising moments, famous people, tech, money, school and big world events score high; routine politics and dry statistics score low). Return JSON {"viral": number}` }], { maxTokens: 400, temperature: 0 });
          d.viral = Math.max(0, Math.min(10, Math.round(Number(r.viral) || 0)));
        } catch (e) { log('could not rate the story:', e.message); }
        const msgId = await sendPreview(dc, I, d, false);
        keepDraft(I, d, msgId);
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
      // a spot opened up during this run (a ✅, ❌ or deleted draft), after the step that installs the slide maker
      else if (story && !canRender()) log("Not making a new post this run: the slide maker isn't installed in this run, so the next run will make it");
      else if (story) {
        story.tries = (story.tries || 0) + 1;
        try {
          const d = await makeDraft(I, story, null);
          const msgId = await sendPreview(dc, I, d, false);
          story.done = true;
          keepDraft(I, d, msgId, { trending: (d.trending || []).map(t => t.term) });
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
module.exports = { main, nextTemplate, pickStory, whyNotDraft, chooseTemplate };
