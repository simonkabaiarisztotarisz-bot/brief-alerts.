// Reads the news articles behind an alert: the article text (so the AI only
// uses real facts) and its photos.
'use strict';
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function decode(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;|&rsquo;|&lsquo;/g, "'")
    .replace(/&ldquo;|&rdquo;/g, '"').replace(/&mdash;/g, '—').replace(/&ndash;/g, '–').replace(/&hellip;/g, '…')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
}
const clean = (s) => decode(String(s || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

function metaTags(html) {
  const out = {};
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = {};
    for (const a of m[0].matchAll(/([a-zA-Z:_-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) attrs[a[1].toLowerCase()] = a[3] != null ? a[3] : a[4];
    const k = (attrs.property || attrs.name || attrs.itemprop || '').toLowerCase();
    if (k && attrs.content && !out[k]) out[k] = decode(attrs.content).trim();
  }
  return out;
}

function ldArticleBody(html) {
  let best = '';
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const walk = (o) => {
        if (!o || typeof o !== 'object') return;
        if (Array.isArray(o)) return o.forEach(walk);
        if (typeof o.articleBody === 'string' && o.articleBody.length > best.length) best = o.articleBody;
        Object.values(o).forEach(v => { if (v && typeof v === 'object') walk(v); });
      };
      walk(JSON.parse(m[1].trim()));
    } catch (_) { /* bad JSON on the page, ignore */ }
  }
  return clean(best);
}

const JUNK = /(cookie|subscribe|newsletter|sign up|sign in|log in|all rights reserved|copyright|advertisement|click here|download (the|our) app|follow us|read more|related:|image caption|getty images|this article was|contributed to this report)/i;

function paragraphs(html) {
  let body = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ').replace(/<(figcaption|nav|footer|aside|form)\b[\s\S]*?<\/\1>/gi, ' ');
  const grab = (h) => [...new Set([...h.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(m => clean(m[1])).filter(t => t.length >= 50 && !JUNK.test(t)))];
  const all = grab(body);
  const art = body.match(/<article\b[\s\S]*?<\/article>/gi);
  const inArt = art ? grab(art.join(' ')) : [];
  const len = (ps) => ps.join(' ').length;
  // the <article> part has less clutter, but some sites (like NPR) have more than one, so only use it if it holds most of the text
  return len(inArt) > 500 && len(inArt) >= 0.6 * len(all) ? inArt : all;
}

// real names for sites that don't say their own name on the page
const OUTLETS = {
  'bbc.com': 'BBC News', 'bbc.co.uk': 'BBC News', 'cnn.com': 'CNN', 'nytimes.com': 'The New York Times', 'reuters.com': 'Reuters',
  'apnews.com': 'AP News', 'npr.org': 'NPR', 'theguardian.com': 'The Guardian', 'aljazeera.com': 'Al Jazeera',
  'washingtonpost.com': 'The Washington Post', 'cbsnews.com': 'CBS News', 'nbcnews.com': 'NBC News', 'abcnews.go.com': 'ABC News',
  'foxnews.com': 'Fox News', 'cnbc.com': 'CNBC', 'dw.com': 'DW', 'france24.com': 'France 24', 'bloomberg.com': 'Bloomberg',
  'wsj.com': 'The Wall Street Journal', 'politico.com': 'Politico', 'axios.com': 'Axios', 'usatoday.com': 'USA Today',
  'time.com': 'TIME', 'latimes.com': 'Los Angeles Times', 'independent.co.uk': 'The Independent', 'news.sky.com': 'Sky News',
  'euronews.com': 'Euronews', 'ft.com': 'Financial Times', 'economist.com': 'The Economist', 'theverge.com': 'The Verge',
  'espn.com': 'ESPN', 'pbs.org': 'PBS', 'cbc.ca': 'CBC News', 'abc.net.au': 'ABC News (Australia)', 'scmp.com': 'South China Morning Post',
  'japantimes.co.jp': 'The Japan Times', 'timesofindia.indiatimes.com': 'The Times of India', 'thehill.com': 'The Hill', 'vox.com': 'Vox',
};
function outletName(host) {
  host = String(host || '').replace(/^www\./, '').toLowerCase();
  for (const [domain, name] of Object.entries(OUTLETS)) if (host === domain || host.endsWith('.' + domain)) return name;
  return '';
}

// "a.jpg 240w, b.jpg 480w" -> [{ url, w, x }], the way browsers read it: some sites (like the BBC) put no space
// after the commas, and some image links have commas inside them
function parseSrcset(srcset) {
  const s = String(srcset || ''), out = [];
  let i = 0;
  while (i < s.length) {
    while (i < s.length && /[\s,]/.test(s[i])) i++;
    if (i >= s.length) break;
    let j = i;
    while (j < s.length && !/\s/.test(s[j])) j++;
    let url = s.slice(i, j), desc = '';
    if (/,$/.test(url)) { url = url.replace(/,+$/, ''); i = j; }
    else {
      let k = j, depth = 0;
      while (k < s.length && !(s[k] === ',' && depth <= 0)) { if (s[k] === '(') depth++; else if (s[k] === ')') depth--; k++; }
      desc = s.slice(j, k); i = k + 1;
    }
    out.push({ url, w: parseInt((desc.match(/(\d+)w\b/) || [])[1], 10) || 0, x: parseFloat((desc.match(/([\d.]+)x\b/) || [])[1]) || 0 });
  }
  return out;
}

// photos inside the article (not logos, icons or ads): the biggest size of each, in page order
function articleImages(html, base) {
  const art = (html.match(/<article\b[\s\S]*?<\/article>/gi) || []).join(' ') || html;
  const out = [], seen = new Set();
  const add = (u) => {
    if (!u) return;
    try { u = new URL(decode(u).trim(), base).href; } catch (_) { return; }
    if (!/^https:\/\//.test(u) || /\.(svg|gif)(\?|$)/i.test(u) || /(logo|icon|avatar|sprite|placeholder|blank|pixel|badge|headshot|byline|author|profile|1x1|spacer)/i.test(u)) return;
    if (/\.png(\.webp)?(\?|$)/i.test(u)) return; // PNGs in news articles are almost always charts, maps or graphics, not photos
    const key = u.split('?')[0].split('/').pop().replace(/\.(webp|jpe?g|png)(\.webp)?$/i, '').toLowerCase(); // same photo in another size
    if (!key || seen.has(key)) return;
    seen.add(key); out.push(u);
  };
  const biggest = (srcset) => {
    let best = '', bw = 0;
    for (const { url, w, x } of parseSrcset(srcset)) {
      const n = w || (x ? x * 1000 : 1);
      if (url && n >= bw && n <= 2400) { best = url; bw = n; }
    }
    return best;
  };
  for (const m of art.matchAll(/<(figure|picture)\b[\s\S]*?<\/\1>/gi)) {
    const block = m[0];
    const set = (block.match(/\bsrcset\s*=\s*"([^"]+)"/i) || block.match(/\bdata-srcset\s*=\s*"([^"]+)"/i) || [])[1];
    const one = (block.match(/<img\b[^>]*?\b(?:data-src|src)\s*=\s*"([^"]+)"/i) || [])[1];
    add(biggest(set) || one);
    if (out.length >= 6) break;
  }
  return out;
}

const BOT_UA = 'BriefNewsBot/1.0 (https://www.instagram.com/brief_world_news/)';
async function get(url, accept, ms = 15000) {
  // Wikimedia asks bots to say who they are, and slows down ones that pretend to be a browser
  const ua = /(^|\.)(wikimedia|wikipedia)\.org$/i.test(new URL(url).hostname) ? BOT_UA : UA;
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, {
      headers: { 'User-Agent': ua, Accept: accept, 'Accept-Language': 'en-US,en;q=0.9' },
      redirect: 'follow', signal: AbortSignal.timeout(ms),
    });
    if (r.status === 429 && attempt < 2) { // too many requests: wait a moment and try again
      await new Promise(res => setTimeout(res, Math.min(10, Number(r.headers.get('retry-after')) || 3 * (attempt + 1)) * 1000));
      continue;
    }
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r;
  }
}

async function readArticle(url) {
  const r = await get(url, 'text/html,application/xhtml+xml');
  const html = await r.text();
  const meta = metaTags(html);
  let text = paragraphs(html).join('\n');
  const ld = ldArticleBody(html);
  if (ld.length > text.length) text = ld;
  let image = meta['og:image'] || meta['og:image:url'] || meta['og:image:secure_url'] || meta['twitter:image'] || meta['twitter:image:src'] || '';
  try { if (image) image = new URL(image, r.url || url).href; } catch (_) { image = ''; }
  const key = (u) => u.split('?')[0].split('/').pop().replace(/\.(webp|jpe?g|png)(\.webp)?$/i, '').toLowerCase();
  const images = [image, ...articleImages(html, r.url || url).filter(u => !image || key(u) !== key(image))].filter(Boolean).slice(0, 6);
  return {
    url: r.url || url,
    site: meta['og:site_name'] || '',
    title: meta['og:title'] || clean((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]),
    description: meta['og:description'] || meta.description || '',
    image,
    images,
    text: text.slice(0, 9000),
  };
}

// Reads up to `max` articles (one per outlet). Skips pages that block us or are too short.
async function gatherSources(links, { max = 3, minChars = 700 } = {}) {
  const got = [], seen = new Set();
  for (const l of links) {
    if (got.length >= max) break;
    if (seen.has(l.outlet)) continue;
    try {
      const a = await readArticle(l.link);
      // use the site's own name ("NPR") when we only have a web address ("npr.org")
      a.outlet = (l.outlet && !/^[\w-]+(\.[\w-]+)+$/.test(l.outlet) ? l.outlet : '') || a.site || outletName(new URL(a.url).hostname) || l.outlet || new URL(a.url).hostname.replace(/^www\./, '');
      if (a.text.length >= minChars) { got.push(a); seen.add(l.outlet); log(`  read ${a.outlet} (${a.text.length} characters)`); }
      else log(`  ${a.outlet}: page had too little text (${a.text.length} characters)`);
    } catch (e) { log(`  could not read ${l.outlet || ''} ${l.link}: ${e.message}`); }
  }
  return got;
}

// width/height of a JPEG or PNG (null for other types)
function imageSize(buf) {
  if (buf[0] === 0x89 && buf[1] === 0x50) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  if (buf.length > 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const kind = buf.toString('ascii', 12, 16);
    if (kind === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
    if (kind === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
    if (kind === 'VP8L') { const b = buf.readUInt32LE(21); return { w: 1 + (b & 0x3fff), h: 1 + ((b >> 14) & 0x3fff) }; }
  }
  if (buf.length > 40 && buf.toString('ascii', 4, 8) === 'ftyp') { // AVIF: the size is in the 'ispe' box
    const at = buf.indexOf('ispe');
    if (at > 0 && at + 16 <= buf.length) return { w: buf.readUInt32BE(at + 8), h: buf.readUInt32BE(at + 12) };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i < buf.length - 9) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
      i += 2 + buf.readUInt16BE(i + 2);
    }
  }
  return null;
}

// Downloads a photo and returns it as a data: URL the slide maker can use
async function fetchImage(url) {
  const r = await get(url, 'image/avif,image/webp,image/jpeg,image/png,*/*');
  const type = (r.headers.get('content-type') || '').split(';')[0].trim();
  if (!/^image\/(jpeg|jpg|png|webp|avif)$/.test(type)) throw new Error('not a photo (' + type + ')');
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > 15e6) throw new Error(`photo file is too big (${buf.length} bytes)`);
  const dim = imageSize(buf);
  if (dim && (dim.w < 500 || dim.h < 300)) throw new Error(`photo too small (${dim.w}x${dim.h})`);
  // WebP and AVIF photos can be small files; when the size can't be read, a tiny file is usually a placeholder
  if (buf.length < (dim ? 4000 : 12000)) throw new Error(`photo file size looks wrong (${buf.length} bytes)`);
  return `data:${type === 'image/jpg' ? 'image/jpeg' : type};base64,${buf.toString('base64')}`;
}

// Free-to-use photos of a place, person or thing from Wikimedia Commons, for picture spots the articles can't fill.
// They need a credit line (author + license), which goes in the caption.
const plain = (t) => String(t || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const SKIP_WORDS = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'near', 'over', 'its', 'their', 'this', 'that', 'after', 'during', 'about']);
// "File:Sea temperature anomaly 2015-10.png" -> "sea temperature anomaly": the same kind of picture, just another month
const photoKey = (title) => plain(title).replace(/^file:/, '').replace(/\.[a-z0-9]+$/, '').replace(/[^\p{L}]+/gu, ' ').trim();
// the words a photo's name (or tags) must have: "flooding" also finds "flood"
const searchWords = (term) => [...new Set(plain(term).split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2 && !SKIP_WORDS.has(w)).map(w => (w.length > 5 ? w.replace(/(ing|ed|es|s)$/, '') : w)))];
// photos of a dramatic event (a riot, an attack, a protest) only when the search is about one: "United States Capitol" shouldn't bring back January 6
const EVENT = /\b(riots?|rioters?|attacks?|storming|insurrection|protests?|protesters?|clash(es)?|shootings?|bomb(ing)?s?|explosions?|massacres?|violence|mobs?|war|warfare|wounded|dead|corpses?|funerals?)\b/i;
const offTopicEvent = (title, term) => EVENT.test(title || '') && !EVENT.test(term || '');
// maps, charts, satellite images and other pictures that aren't photos of the story
const NOT_PHOTO = /\b(maps?|logo|flag|coat of arms|emblem|seal|diagram|chart|graph|icon|symbol|signature|locator|banknote|stamp|satellite|landsat|modis|sentinel|iss-?\d+|anomal(y|ies)|temperatures?|precipitation|rainfall|forecast|projection|simulation|render(ing)?|infographic|poster|screenshot|plot)\b/i;
async function commonsPhotos(term, n = 2) {
  const u = new URL('https://commons.wikimedia.org/w/api.php');
  const q = { action: 'query', format: 'json', generator: 'search', gsrnamespace: '6', gsrsearch: `${term} filetype:bitmap`, gsrlimit: '15', prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiurlwidth: '1280' };
  for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
  const r = await fetch(u, { headers: { 'User-Agent': BOT_UA }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('Wikimedia Commons said ' + r.status);
  const d = await r.json();
  // the file's name has to be about the search (at least half the words), not just its long description,
  // so a search for a flood doesn't bring back a random mountain photo
  const want = searchWords(term);
  const need = Math.max(1, Math.ceil(want.length / 2));
  const score = (pg) => want.filter(w => plain(pg.title).includes(w)).length;
  const out = [], keys = new Set();
  for (const pg of Object.values((d.query && d.query.pages) || {}).sort((a, b) => score(b) - score(a) || (a.index || 0) - (b.index || 0))) {
    if (score(pg) < need) continue;
    const ii = (pg.imageinfo || [])[0];
    // real photos are JPEGs; PNGs on Commons are mostly maps, charts and computer images
    if (!ii || ii.mime !== 'image/jpeg' || ii.width < 900 || ii.height < 500) continue;
    if (NOT_PHOTO.test(pg.title || '') || offTopicEvent(pg.title, term)) continue;
    const key = photoKey(pg.title);
    if (keys.has(key)) continue;
    const meta = ii.extmetadata || {};
    const license = clean((meta.LicenseShortName || {}).value || '');
    if (!license || /fair use|non-free/i.test(license)) continue;
    const artist = clean((meta.Artist || {}).value || '').slice(0, 60) || 'Unknown author';
    keys.add(key);
    out.push({ url: ii.thumburl || ii.url, credit: 'Wikimedia Commons', attribution: `${artist} (${license})`, key });
    if (out.length >= n) break;
  }
  return out;
}

// One Wikimedia Commons file picked by name ("File:VisionTek GeForce 256.jpg"), with its credit line
async function commonsFile(title) {
  const name = String(title || '').replace(/^file:/i, '').trim();
  const u = new URL('https://commons.wikimedia.org/w/api.php');
  const q = { action: 'query', format: 'json', titles: 'File:' + name, prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiurlwidth: '1280' };
  for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
  const r = await fetch(u, { headers: { 'User-Agent': BOT_UA }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('Wikimedia Commons said ' + r.status);
  const d = await r.json();
  const pg = Object.values((d.query && d.query.pages) || {})[0];
  const ii = pg && (pg.imageinfo || [])[0];
  if (!ii) throw new Error(`there's no Wikimedia Commons file called "${name}"`);
  const meta = ii.extmetadata || {};
  const license = clean((meta.LicenseShortName || {}).value || '');
  if (!license || /fair use|non-free/i.test(license)) throw new Error(`"${name}" isn't free to use`);
  const artist = clean((meta.Artist || {}).value || '').slice(0, 60) || 'Unknown author';
  return { url: ii.thumburl || ii.url, credit: 'Wikimedia Commons', attribution: `${artist} (${license})`, key: photoKey(pg.title) };
}

// Free-to-use photos from Openverse (Flickr and other open photo collections). Only licenses that allow reuse
// with a credit (CC BY, CC BY-SA, CC0, public domain), and only photos whose title or tags match the search.
const SOURCE_NAMES = { flickr: 'Flickr', wikimedia: 'Wikimedia Commons', stocksnap: 'StockSnap', rawpixel: 'rawpixel', nappy: 'nappy' };
async function openversePhotos(term, n = 2) {
  const u = new URL('https://api.openverse.org/v1/images/');
  const q = { q: term, license_type: 'commercial,modification', page_size: '20', mature: 'false' };
  for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
  const r = await fetch(u, { headers: { 'User-Agent': BOT_UA, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('Openverse said ' + r.status);
  const d = await r.json();
  const want = searchWords(term);
  const need = Math.max(1, Math.ceil(want.length / 2));
  const out = [], keys = new Set();
  for (const it of (d && d.results) || []) {
    const words = plain([it.title, ...(it.tags || []).map(t => t && t.name)].join(' '));
    if (!it.url || want.filter(w => words.includes(w)).length < need) continue;
    if ((it.filetype && !/^jpe?g$/i.test(it.filetype)) || (it.width && it.width < 900) || (it.height && it.height < 500)) continue;
    if (NOT_PHOTO.test(it.title || '') || offTopicEvent([it.title, ...(it.tags || []).map(t => t && t.name)].join(' '), term)) continue;
    const key = photoKey(it.title || it.id);
    if (keys.has(key)) continue;
    keys.add(key);
    const license = it.license === 'cc0' ? 'CC0' : it.license === 'pdm' ? 'public domain' : `CC ${String(it.license || '').toUpperCase()} ${it.license_version || ''}`.trim();
    out.push({ url: it.url, credit: SOURCE_NAMES[it.source] || SOURCE_NAMES[it.provider] || 'Openverse', attribution: `${clean(it.creator || '').slice(0, 60) || 'Unknown author'} (${license})`, key });
    if (out.length >= n) break;
  }
  return out;
}

module.exports = { readArticle, gatherSources, fetchImage, clean, articleImages, parseSrcset, imageSize, outletName, commonsPhotos, commonsFile, openversePhotos };
