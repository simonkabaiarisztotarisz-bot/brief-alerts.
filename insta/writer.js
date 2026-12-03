// Writes the slide text + caption with Groq, then checks it against the articles.
'use strict';
const { groqJSON } = require('./groq');
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
// how much article text the AI gets (free Groq accounts allow about 8,000 tokens per request)
const SRC_CHARS = Number(process.env.SOURCE_CHARS) || 10500;

const TEMPLATE_NOTES = {
  A: 'This post uses: title, sub, s2_title, s2_sub, s2_points, stats, next. (Other keys are still required but unused.)',
  B: 'This post uses: title, kicker, kicker_text, s2_title, s2_points, stats, s4_title, s4_points.',
  C: 'This post uses: title, sub, s2_title, s2_points (max 3), two, unknown. The title can be a little longer (max 9 words), like "Washington, D.C. Shooting: What Happened in Logan Circle?".',
};

const SYSTEM = `You write Instagram carousel posts for Brief (@brief_world_news), a world news account run by high school students for teens.
Your job is to make posts that get shared and go viral, while staying 100% accurate.
Style: punchy and scroll-stopping, like the biggest news meme pages, but clear enough for a 9th grader. Short sentences. Everyday words. Explain any hard term in a few plain words.
Use buzz words and hook phrases that make people stop scrolling, like "BREAKING", "JUST IN", "This is huge", "Wait, what?", "Here's what you need to know", "explained", "everyone is talking about", "is back", "just changed", "for the first time ever" — but only when they are TRUE for this story (e.g. "for the first time ever" only if the sources say so; "BREAKING"/"JUST IN" only for news from the last 24 hours).
Use the exact words people are searching for (the trending keywords you are given) on the slides and in the caption, because Instagram ranks posts by the keywords in the caption and on the image.
STRICT RULES:
- Use ONLY facts stated in the SOURCES. Never add facts, names, numbers or background from your own memory.
- Every number you write must appear in the sources exactly (same number). Don't do math to make new numbers.
- Stay on this story. Background is fine only when it helps explain this story; skip side topics the article mentions in passing (like a different mission, program or old record).
- Say who claims something when it isn't confirmed ("police say", "officials said").
- Crimes and violence: no graphic details; don't name a suspect unless the sources say police or prosecutors named them; never name a minor.
- No opinions and no jokes about tragedies. Hype words are fine, false or exaggerated claims are not. Be fair to every side.
- If the sources don't have enough for a section, return an empty list for it.
Return JSON only.`;

function writePrompt(story, sources, template, today) {
  const src = sources.map((s, i) => `SOURCE ${i + 1}: ${s.outlet}\nHeadline: ${s.title}\n${s.text.slice(0, Math.floor(SRC_CHARS / sources.length))}`).join('\n\n---\n\n');
  const trend = (story.trending || []).slice(0, 3).map(t => `"${t.term}"${t.traffic ? ` (${t.traffic.toLocaleString('en-US')}+ searches)` : ''}`);
  const keys = [...new Set([...(story.trending || []).map(t => t.term), ...(story.keywords || [])])].slice(0, 5);
  return `Today is ${today}.
Story: ${story.headline}
${story.summary ? 'Summary: ' + story.summary : ''}
${trend.length ? `TRENDING RIGHT NOW: people are searching ${trend.join(', ')}. Put the top search term word-for-word in the cover title or the line under it, in the first line of the caption, and as one of the hashtags.` : ''}
${keys.length ? `KEYWORDS to work in naturally (slides + caption): ${keys.join(', ')}` : ''}

SOURCES:
${src}

Write the text for a swipeable Instagram post about this story that people will want to share. ${TEMPLATE_NOTES[template] || ''}
In titles, put *asterisks* around the 1-2 words that should be yellow. In bullet points, put *asterisks* around 1-3 key words.

Return JSON with exactly these keys:
{
 "title": "scroll-stopping cover headline, 2-5 words, max 32 characters, with the main keyword, e.g. \\"Hundreds Coming *Home*\\", \\"Jensen Huang Is *Back*\\", \\"TikTok Just *Changed*\\"",
 "sub": "one short hook line under the title, max 12 words, e.g. \\"Here's what you need to know\\" style or the key fact",
 "kicker": "1-2 words ending in ? that the first card answers, e.g. \\"HOW?\\", \\"WHAT HAPPENED?\\", \\"WHY?\\"",
 "kicker_text": ["2-3 short paragraphs, max 30 words each, answering the kicker"],
 "s2_title": "2-4 word title for the main facts slide, e.g. \\"The *Swap*\\"",
 "s2_sub": "one short line under it, max 10 words, e.g. \\"what came out of today's talks in *Abu Dhabi*\\"",
 "s2_points": ["3-4 bullet points on what happened, max 24 words each"],
 "stats": [{"value": "a number about this story from the sources, max 8 characters, e.g. \\"1,000\\", \\"98.3%\\", \\"$165.05\\"", "label": "what the number means, max 10 words, saying exactly what the sources say about it"}],
 "s4_title": "2-4 word title, e.g. \\"Why It *Matters*\\"",
 "s4_points": ["2-3 bullet points on why it matters or what it changes, max 24 words each"],
 "two": [{"title": "2-4 words", "text": "1-2 sentences, max 35 words"}, {"title": "...", "text": "..."}],
 "next": [{"label": "1-3 words", "text": "what happens next, max 25 words"}],
 "unknown": ["2-3 things still unknown or unconfirmed, max 20 words each"],
 "caption": "Instagram caption, see below",
 "hashtags": ["5 hashtags: 2 broad like #worldnews #news and 3 specific to this story"]
}
stats: exactly 4 numbers about this story itself (how many, how much, how far, how long). Each label must match what the sources say about that number (same names, same mission, same place). Never use numbers from side topics or background the article mentions in passing, and skip years unless the year itself is the news. If the sources don't have 4 numbers like that, return []. The post then skips the numbers slide, which is better than filler.
two: two sides, two key people or groups, or "The good news" / "The catch". [] if it doesn't fit.
next: 2-3 items, only if the sources say what happens next. unknown: only what the sources say is unclear, or obvious open questions.

CAPTION (no hashtags, no links):
Line 1: a scroll-stopping hook under 12 words with the main keyword and a buzz phrase (e.g. "JUST IN: ...", "This is huge: ...", "Wait, ... is back?!") plus 1-2 emojis.
Blank line, then 2-3 short sentences with the key facts, using the keywords people search for.
Blank line, then one easy question people can answer in the comments, with 👇 (opinion questions get the most comments, e.g. "Good move or bad move?").
Blank line, then a share line like "Send this to someone who needs to see this 🔁".
HASHTAGS: exactly 5 (Instagram's limit): 1-2 for the trending keywords (no spaces, e.g. #jensenhuang), 2 specific to the topic, 1 broad like #news or #worldnews. No generic tags like #viral #fyp #explore.`;
}

// ── number check ──────────────────────────────────────────────────
const WORDNUM = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40,
  fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, dozen: 12 };
function numbersIn(text) {
  let t = String(text || '').toLowerCase();
  t = t.replace(/\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[- ](one|two|three|four|five|six|seven|eight|nine)\b/g, (_, a, b) => String(WORDNUM[a] + WORDNUM[b]));
  t = t.replace(new RegExp('\\b(' + Object.keys(WORDNUM).join('|') + ')\\b', 'g'), (w) => String(WORDNUM[w]));
  while (/(\d),(\d{3})(?!\d)/.test(t)) t = t.replace(/(\d),(\d{3})(?!\d)/g, '$1$2');
  const out = new Set();
  for (const m of t.matchAll(/\d+(?:\.\d+)?/g)) out.add(String(parseFloat(m[0])));
  return out;
}
const badNumbers = (text, ok) => [...numbersIn(text)].filter(n => !ok.has(n));

function allText(copy) {
  const parts = [];
  const walk = (v, k) => {
    if (k === 'hashtags') return;
    if (typeof v === 'string') parts.push(v);
    else if (Array.isArray(v)) v.forEach(x => walk(x));
    else if (v && typeof v === 'object') Object.entries(v).forEach(([kk, vv]) => walk(vv, kk));
  };
  walk(copy);
  return parts.join('\n');
}

// ── tidy the AI's answer into the shape the slides expect ─────────
// slide text: no emoji (the slide fonts don't have them), single spaces
const str = (v, max = 400) => String(v == null ? '' : v).replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, max);
const list = (v, max = 4, len = 260) => (Array.isArray(v) ? v : []).map(x => str(x, len)).filter(Boolean).slice(0, max);
function normalize(c) {
  c = c || {};
  const out = {
    title: str(c.title, 70), sub: str(c.sub, 120), kicker: str(c.kicker, 20) || 'HOW?',
    kicker_text: list(c.kicker_text, 3, 220),
    s2_title: str(c.s2_title, 50) || 'What *Happened*', s2_sub: str(c.s2_sub, 90), s2_points: list(c.s2_points, 4),
    stats: (Array.isArray(c.stats) ? c.stats : []).map(s => ({ value: str(s && s.value, 10), label: str(s && s.label, 80) })).filter(s => s.value && s.label && /\d/.test(s.value)),
    s4_title: str(c.s4_title, 50) || 'Why It *Matters*', s4_points: list(c.s4_points, 3),
    two: (Array.isArray(c.two) ? c.two : []).map(s => ({ title: str(s && s.title, 40), text: str(s && s.text, 260) })).filter(s => s.title && s.text).slice(0, 2),
    next_title: "What's Next?",
    next: (Array.isArray(c.next) ? c.next : []).map(s => ({ label: str(s && s.label, 30), text: str(s && s.text, 200) })).filter(s => s.label && s.text).slice(0, 3),
    unknown: list(c.unknown, 3, 180),
    caption: String(c.caption || '').trim().slice(0, 1600),
    hashtags: list(c.hashtags, 6, 40).map(h => '#' + h.replace(/^#+/, '').replace(/[^a-z0-9_]/gi, '').toLowerCase()).filter(h => h.length > 2).slice(0, 5),
  };
  out.stats = out.stats.length >= 4 ? out.stats.slice(0, 4) : [];
  if (out.two.length < 2) out.two = [];
  return out;
}

// last line of defence: anything still holding a number that isn't in the sources is removed
function dropUnsupported(c, ok, story) {
  const has = (t) => badNumbers(t, ok).length > 0;
  for (const k of ['kicker_text', 's2_points', 's4_points', 'unknown']) c[k] = c[k].filter(t => !has(t));
  c.stats = c.stats.filter(s => !has(s.value) && !has(s.label));
  if (c.stats.length < 4) c.stats = [];
  c.two = c.two.filter(s => !has(s.title) && !has(s.text)); if (c.two.length < 2) c.two = [];
  c.next = c.next.filter(s => !has(s.label) && !has(s.text));
  for (const k of ['sub', 's2_sub']) if (has(c[k])) c[k] = '';
  for (const k of ['title', 's2_title', 's4_title']) if (has(c[k])) c[k] = k === 'title' ? story.headline.split(/\s+/).slice(0, 5).join(' ') : k === 's2_title' ? 'What *Happened*' : 'Why It *Matters*';
  c.caption = c.caption.split(/\n/).map(line => line.split(/(?<=[.!?])\s+/).filter(s => !has(s)).join(' ')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return c;
}

// story = { headline, summary }, sources = [{ outlet, title, text }]
async function writePost(key, story, sources, template) {
  const today = new Date().toLocaleDateString('en-US', { timeZone: 'America/New_York', dateStyle: 'long' });
  const ok = numbersIn(sources.map(s => s.title + '\n' + s.text).join('\n') + '\n' + story.headline + '\n' + (story.summary || ''));
  const messages = [{ role: 'system', content: SYSTEM }, { role: 'user', content: writePrompt(story, sources, template, today) }];
  let copy = normalize(await groqJSON(key, messages, { maxTokens: 2800, temperature: 0.4 }));

  // 1) numbers that aren't in the articles  2) a second AI read-through against the sources
  const problems = [];
  const bad = badNumbers(allText(copy), ok);
  if (bad.length) problems.push(`These numbers are not in the sources: ${bad.join(', ')}. Remove them or use the exact numbers from the sources.`);
  const srcShort = sources.map((s, i) => `SOURCE ${i + 1}: ${s.outlet}\n${s.text.slice(0, Math.floor(8000 / sources.length))}`).join('\n\n');
  let noStats = '';
  try {
    const review = await groqJSON(key, [
      { role: 'system', content: 'You are a careful fact-checker for a teen news account. Return JSON only.' },
      { role: 'user', content: `STORY: ${story.headline}\n\nSOURCES:\n${srcShort}\n\nPOST (JSON):\n${JSON.stringify(copy)}\n\nCheck every statement in the post against the sources. List each statement that is wrong, not supported by the sources, misleading, unfair, or names someone the sources don't name. Ignore style.
Then check each item in "stats": find the sentence in the sources with that number. A stat is bad if its label says something different from that sentence (a different name, mission, place or date), or if it is about a side topic or background instead of the story itself.
Return {"problems": ["short description", ...], "bad_stats": ["the value of each bad stat"]}. Use [] for an empty list.` },
    ], { maxTokens: 1500, temperature: 0, effort: 'medium' });
    for (const p of (Array.isArray(review.problems) ? review.problems : []).slice(0, 8)) problems.push(str(p, 300));
    // one wrong or off-topic number takes out the whole numbers slide (it needs 4 good ones)
    const flagged = (Array.isArray(review.bad_stats) ? review.bad_stats : []).map(v => str(v && typeof v === 'object' ? v.value : v, 40)).filter(Boolean);
    if (flagged.length && copy.stats.length) {
      const hit = copy.stats.filter(s => flagged.some(f => f === s.value || [...numbersIn(f)].some(n => numbersIn(s.value).has(n)))).map(s => s.value);
      noStats = `Left out the numbers slide: ${hit.length ? hit.join(', ') : 'some numbers'} ${hit.length === 1 ? "wasn't" : "weren't"} about this story or didn't match the article`;
      copy.stats = [];
    }
  } catch (e) { log('  fact check step failed: ' + e.message); }

  if (problems.length) {
    log(`  fixing ${problems.length} problem(s): ${problems.join(' | ').slice(0, 300)}`);
    try {
      copy = normalize(await groqJSON(key, [{ role: 'system', content: SYSTEM },
        { role: 'user', content: `SOURCES:\n${srcShort}\n\nPOST (JSON):\n${JSON.stringify(copy)}\n\nFix these problems and return the full corrected post as JSON with exactly the same keys. Only use facts from the sources.\n- ${problems.join('\n- ')}` }],
      { maxTokens: 2800, temperature: 0.2 }));
    } catch (e) { log('  could not fix: ' + e.message); }
  }
  if (noStats) { copy.stats = []; problems.unshift(noStats); log('  ' + noStats); } // the fix step must not bring them back
  const stillBad = badNumbers(allText(copy), ok);
  copy = dropUnsupported(copy, ok, story);
  // the top trending search always goes in as a hashtag (Instagram allows 5)
  const top = (story.trending || [])[0];
  if (top) {
    const tagged = '#' + top.term.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (tagged.length > 2 && !copy.hashtags.includes(tagged)) copy.hashtags = [tagged, ...copy.hashtags].slice(0, 5);
  }
  return { copy, problems, removedNumbers: stillBad };
}

// Someone on the team replied to a draft in Discord asking for a change: the AI makes it, still using only the articles
async function editPost(key, story, sources, copy, request) {
  const ok = numbersIn(sources.map(s => s.title + '\n' + s.text).join('\n') + '\n' + story.headline);
  const src = sources.map((s, i) => `SOURCE ${i + 1}: ${s.outlet}\n${s.text}`).join('\n\n');
  const { sources: _outlets, ...post } = copy;
  const out = await groqJSON(key, [{ role: 'system', content: SYSTEM }, { role: 'user', content: `SOURCES:\n${src}\n\nPOST (JSON):\n${JSON.stringify(post)}\n\nSomeone on the Brief team checked this post and asked for this change:\n"""\n${String(request).slice(0, 1500)}\n"""\n\nMake that change and keep everything else the same, unless the change needs more edits. Facts still have to come from the SOURCES: if they ask for something the sources don't support, leave it out and say so in the note. Keep the *asterisks* around the yellow words. stats stays exactly 4 items or [].\nReturn the full post as JSON with exactly the same keys, plus "note": "one short sentence saying what you changed"` }],
  { maxTokens: 2800, temperature: 0.2 });
  const note = str(out && out.note, 200);
  let c = normalize(out);
  if (!c.title || (!c.s2_points.length && (copy.s2_points || []).length)) throw new Error('the AI sent back an incomplete post');
  const removedNumbers = badNumbers(allText(c), ok);
  c = dropUnsupported(c, ok, story);
  return { copy: c, note, removedNumbers };
}

function buildCaption(copy, template, outlets) {
  // *stars* mark yellow words on the slides; Instagram would show them as real stars
  const parts = [String(copy.caption || '').replace(/\*+([^*\n]+)\*+/g, '$1').replace(/\*/g, '')];
  parts.push('Follow @brief_world_news for news that actually makes sense 🌍 Full story: link in bio');
  if (template !== 'A') parts.push("Swipe until the end if you're interested in joining us 👀");
  if (outlets.length) parts.push(`Original reporting: ${outlets.join(', ')}`);
  parts.push(copy.hashtags.join(' '));
  return parts.filter(Boolean).join('\n\n').slice(0, 2100);
}

module.exports = { writePost, editPost, buildCaption, groqJSON, numbersIn, badNumbers, normalize, dropUnsupported, allText };
