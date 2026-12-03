// What people are searching and reading right now:
//  - Google Trends "Trending now" (US): search terms with traffic + the news stories behind them
//  - Wikipedia's most-read pages (yesterday)
// Used to pick stories that are already blowing up and to put the exact search words in the post.
'use strict';
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const UA = 'BriefPostBot/1.0 (https://briefworldnews.org)';

const decode = (s) => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&')
  .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
function tag(block, name) {
  const m = block.match(new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'i'));
  return m ? decode(m[1]) : '';
}
const parseTraffic = (s) => { const n = Number(String(s || '').replace(/[^\d]/g, '')); return Number.isFinite(n) ? n : 0; };

async function googleTrends(geo = 'US') {
  const r = await fetch(`https://trends.google.com/trending/rss?geo=${geo}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const xml = await r.text();
  const out = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const b = m[1];
    const news = [...b.matchAll(/<ht:news_item>([\s\S]*?)<\/ht:news_item>/gi)]
      .map(n => ({ title: tag(n[1], 'ht:news_item_title'), url: tag(n[1], 'ht:news_item_url'), source: tag(n[1], 'ht:news_item_source') }))
      .filter(n => /^https?:/.test(n.url));
    out.push({ term: tag(b, 'title'), traffic: parseTraffic(tag(b, 'ht:approx_traffic')), started: Date.parse(tag(b, 'pubDate')) || Date.now(), news });
  }
  return out.filter(t => t.term);
}

async function wikipediaMostRead() {
  const d = new Date(Date.now() - 24 * 3600 * 1000); // yesterday's list (today's isn't finished yet)
  const ymd = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}`;
  const r = await fetch(`https://en.wikipedia.org/api/rest_v1/feed/featured/${ymd}`, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  return ((j.mostread && j.mostread.articles) || [])
    .filter(a => !/^(Main_Page|Special:|Wikipedia:|Portal:|File:|Deaths_in|List_of)/.test(a.title))
    .slice(0, 40)
    .map(a => ({ term: (a.titles && a.titles.normalized) || String(a.title).replace(/_/g, ' '), views: Number(a.views) || 0 }));
}

// Both lists, saved in the state file. Google's feed only shows the ~10 newest trends,
// so trends seen in the last 12 hours are kept too (newest 150).
async function getTrends(state) {
  const c = state.trendsCache;
  if (c && Date.now() - c.at < 10 * 60 * 1000) return c.data;
  const data = { google: [], wiki: [] };
  try { data.google = await googleTrends('US'); } catch (e) { log('Google Trends not available right now:', e.message); }
  try { data.wiki = await wikipediaMostRead(); } catch (e) { log('Wikipedia most-read not available right now:', e.message); }
  const old = (c && c.data) || {};
  const seen = new Set(data.google.map(t => t.term.toLowerCase()));
  for (const t of old.google || []) {
    if (!seen.has(t.term.toLowerCase()) && Date.now() - t.started < 12 * 3600 * 1000) { data.google.push(t); seen.add(t.term.toLowerCase()); }
  }
  data.google = data.google.slice(0, 150);
  if (!data.wiki.length) data.wiki = old.wiki || [];
  state.trendsCache = { at: Date.now(), data };
  return data;
}

const STOP = new Set('the a an and or of to in on at for with from by as is are was were be vs new news today live update after says said its his her their this that who what why how will can just more over into about'.split(' '));
const words = (s) => new Set(String(s || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !STOP.has(w)));
const overlap = (a, b) => { let n = 0; a.forEach(x => { if (b.has(x)) n++; }); return n; };

// Which trending searches is this story part of? Best (most searched) first.
function matchTrends(text, trends) {
  const t = words(text);
  const hits = [];
  for (const g of trends.google || []) {
    const gw = words(g.term);
    if (!gw.size) continue;
    const termIn = [...gw].every(w => t.has(w)) && (gw.size > 1 || g.term.length > 4);
    const sameNews = (g.news || []).some(n => overlap(words(n.title), t) >= 3);
    if (termIn || sameNews) hits.push({ term: g.term, traffic: g.traffic, from: 'Google Trends' });
  }
  for (const w of trends.wiki || []) {
    const ww = words(w.term);
    if (ww.size && [...ww].every(x => t.has(x)) && (ww.size > 1 || w.term.length > 5)) hits.push({ term: w.term, traffic: Math.round(w.views / 5), from: 'Wikipedia' });
  }
  const seen = new Set();
  return hits.sort((a, b) => b.traffic - a.traffic).filter(h => !seen.has(h.term.toLowerCase()) && seen.add(h.term.toLowerCase()));
}

const fmtTraffic = (n) => n >= 1e6 ? Math.round(n / 1e6) + 'M+' : n >= 1e3 ? Math.round(n / 1e3) + 'K+' : String(n);

module.exports = { getTrends, matchTrends, googleTrends, wikipediaMostRead, fmtTraffic };
