// Reads the news articles behind an alert: the article text (so the AI only
// uses real facts) and the main photo.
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

async function get(url, accept, ms = 15000) {
  const r = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: accept, 'Accept-Language': 'en-US,en;q=0.9' },
    redirect: 'follow', signal: AbortSignal.timeout(ms),
  });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r;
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
  return {
    url: r.url || url,
    site: meta['og:site_name'] || '',
    title: meta['og:title'] || clean((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]),
    description: meta['og:description'] || meta.description || '',
    image,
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
      a.outlet = (l.outlet && !/^[\w-]+(\.[\w-]+)+$/.test(l.outlet) ? l.outlet : '') || a.site || l.outlet || new URL(a.url).hostname.replace(/^www\./, '');
      if (a.text.length >= minChars) { got.push(a); seen.add(l.outlet); log(`  read ${a.outlet} (${a.text.length} characters)`); }
      else log(`  ${a.outlet}: page had too little text (${a.text.length} characters)`);
    } catch (e) { log(`  could not read ${l.outlet || ''} ${l.link}: ${e.message}`); }
  }
  return got;
}

// width/height of a JPEG or PNG (null for other types)
function imageSize(buf) {
  if (buf[0] === 0x89 && buf[1] === 0x50) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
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
  if (buf.length < 12000 || buf.length > 15e6) throw new Error('photo file size looks wrong');
  const dim = imageSize(buf);
  if (dim && (dim.w < 500 || dim.h < 300)) throw new Error(`photo too small (${dim.w}x${dim.h})`);
  return `data:${type === 'image/jpg' ? 'image/jpeg' : type};base64,${buf.toString('base64')}`;
}

module.exports = { readArticle, gatherSources, fetchImage, clean };
