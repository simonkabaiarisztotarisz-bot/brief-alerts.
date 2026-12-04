// Writes the slide text + caption with Groq, then checks it against the articles.
'use strict';
const { groqJSON } = require('./groq');
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
// how much article text the AI gets (free Groq accounts allow about 8,000 tokens per request)
const SRC_CHARS = Number(process.env.SOURCE_CHARS) || 7500;

// what each slide is for, in order, so the post reads like a short explainer
const SLIDE_PLAN = {
  A: `Slide 1 (title, sub): the hook: the most surprising fact, said so the reader wants to know more.
Slide 2 (s2_title, s2_sub, s2_points): the story in order: what happened, who, where, when, then what caused it. Each point leads into the next.
Slide 3 (stats): 4 numbers that show how big this is. Each label says what the number means (out of how many, compared to what, or what it led to). Don't reuse a number from slide 2.
Slide 4 (next): where the story goes from here: the next dates, votes, deadlines or decisions in the sources.
Unused keys (kicker, kicker_text, s4_title, s4_points, two, unknown) can be empty.`,
  B: `Slide 1 (title, kicker, kicker_text): the hook, then kicker_text answers the kicker question: what happened, who, where, when.
Slide 2 (s2_title, s2_points): how it happened and why: the cause and the background that makes it make sense. Nothing already said on slide 1.
Slide 3 (stats): 4 numbers that show how big this is. Each label says what the number means (out of how many, compared to what, or what it led to). Don't reuse a number from slides 1-2.
Slide 4 (s4_title, s4_points): why it matters: who is affected and what changes for them.
Unused keys (sub, s2_sub, two, next, unknown) can be empty.`,
  C: `Slide 1 (title, sub): the hook. The title can be a little longer (max 9 words), like "Washington, D.C. Shooting: What Happened in Logan Circle?".
Slide 2 (s2_title, s2_points, max 3): the story in order: what happened, who, where, when, then how or why. Each point leads into the next.
Slide 3 (two): the two sides of what slide 2 described: two key players, cause and effect, or "The good news" / "The catch". New facts only: what each side said, did or wants, and why.
Slide 4 (unknown): the open questions that follow from slides 2-3 (what investigators, officials or experts still don't know).
Unused keys (kicker, kicker_text, s2_sub, stats, s4_title, s4_points, next) can be empty.`,
  D: `SERIOUS NEWS, newspaper front-page style: one photo and one calm, clear headline. The title is the whole story in one plain sentence (what happened and why it matters). No hype words, no exclamation marks. The caption tells the rest.`,
  E: `THE SHOCKER: one photo, a label (like NEWS) and a huge all-caps headline that makes people stop scrolling. The title is the single most jaw-dropping TRUE fact of the story, said bluntly: short words, strong verbs, no filler (like "Japan scientists delete the chromosome linked to Down syndrome in lab cells"). Dramatic but 100% accurate: never claim more than the sources say. The caption tells the rest.`,
  F: `THE TWIST: one big photo, a second photo in a circle, an all-caps headline and a short gray line under it. The title is the ironic or surprising part of the story told as a curiosity hook (like "The man who smashed the star was bailed out by the guy who did it the year before"); sub hints at the twist or the connection (like "One act unexpectedly connected them both"). The caption tells the rest.`,
  G: `WHAT JUST HAPPENED: slide 1 (title, sub) is a hook that promises the story (like "What just happened with ...?" or "How ... in 24 hours"). Then one slide per step (steps): the story told in order, one moment per slide, each a punchy sentence with the most interesting detail, each with a photo that shows it. Each step leads into the next, so swiping feels like watching it happen. Hype energy for fun or big stories; calm and respectful for serious or sad ones.`,
  H: `THE MEME, made from real quotes: one slide per exchange (exchanges), two photos each, subtitle-style text. Each exchange is a setup and a punchline: on top, the setup (a question someone asked, a claim, or the person's own earlier words read back to them); below, the person's real reply, as short and blunt as possible (a one-word or one-line comeback like "True." is best). Pick the exchanges from the sources that are funny, blunt or jaw-dropping. Exact quotes only. Never make fun of victims, deaths or tragedies. Keep the joke on the public moment (the questions, the dodges, the slip-ups), never on anyone's sex life, affair or private life, and never on private people.`,
};
// templates with one long headline instead of a short title
const LONG_TITLE = new Set(['D', 'E', 'F']);
const LABELS = ['NEWS', 'BREAKING', 'WORLD', 'POLITICS', 'SCIENCE', 'TECH', 'HEALTH', 'CLIMATE', 'SPORTS', 'MONEY', 'CULTURE'];

const SYSTEM = `You write Instagram carousel posts for Brief (@brief_world_news), a world news account run by high school students for teens.
The goal: posts people share because they actually learn something from them. Accurate, specific and easy to follow.
VOICE: plain everyday words a 9th grader knows and short sentences, but with real substance: who did what, where, when, how many, why it happened and what it changes. Explain a hard term in a few plain words the first time it comes up. Clear and engaging, not meme-y.
HOOKS: hook phrases like "BREAKING", "JUST IN", "Here's what you need to know", "explained" or "for the first time ever" are good, but only when they are TRUE for this story ("for the first time ever" only if the sources say so; "BREAKING"/"JUST IN" only for news from the last 24 hours).
Use the exact words people are searching for (the trending keywords you are given) on the slides and in the caption, because Instagram ranks posts by those words.

WHAT MAKES A GOOD POST:
- It tells ONE story. First write "angle": the story in one sentence (what happened and why it matters). Every slide moves that story forward, and each slide answers the question a reader would have after the one before (What happened? How? Why? So what? What now?). Read together, the slides feel like one short explainer, not a list of separate facts.
- Facts in context: every number or fact comes with what it means, from the sources: out of how many, compared to what, what caused it or what it led to. "8% inflation" means little alone; "8% inflation, the highest in 40 years" tells the reader why it matters.
- Every line gives the reader something specific from the sources: a name, place, number, date, what someone said, a cause or a consequence. Never write empty lines like "This is a big deal", "Tensions are rising", "The world is watching", "Experts are concerned" or "Only time will tell".
- No repeats. Each fact or idea appears ONCE on the slides. Don't restate the title or the first slide later, don't reuse a number or a quote, and don't say the same thing again in different words.

STRICT RULES:
- Use ONLY facts stated in the SOURCES. Never add facts, names, numbers or background from your own memory.
- Every number you write must appear in the sources exactly (same number). Don't do math to make new numbers.
- Stay on this story. Background is fine only when it helps explain this story; skip side topics the article mentions in passing (like a different mission, program or old record).
- Say who claims something when it isn't confirmed ("police say", "officials said").
- Crimes and violence: no graphic details; don't name a suspect unless the sources say police or prosecutors named them; never name a minor.
- No opinions and no jokes about tragedies. Be fair to every side.
- If the sources don't have enough for a section, return an empty list for it. A shorter post with real information beats a longer one with filler.
Return JSON only.`;

// what D-H ask for (they use far fewer keys than A-C)
const NEW_KEYS = {
  D: ` "title": "the whole story in one plain sentence, 10-18 words, max 120 characters, sentence case like a newspaper headline, e.g. \\"U.S. population expected to shrink for the first time in history as immigration falls\\"",`,
  E: ` "label": "one word for the corner tag: ${LABELS.join(', ')} (BREAKING only for news from the last 24 hours)",
 "title": "the whole story in one punchy sentence, 8-16 words, max 100 characters, with *asterisks* around the 1-2 words that matter most (they turn blue), e.g. \\"Japan scientists remove the extra chromosome linked to *Down syndrome* in lab cells\\"",`,
  F: ` "title": "the surprising heart of the story in one sentence, 8-16 words, max 100 characters, e.g. \\"The man who smashed the statue was bailed out by the guy who did it the year before\\"",
 "sub": "a short line under it, 4-8 words, max 48 characters: the twist or what connects it, e.g. \\"One act unexpectedly connected them both\\"",`,
  G: ` "title": "cover headline, 4-9 words, max 60 characters, with *asterisks* around 1-2 key words, e.g. \\"How one street went *car-free* in 2 years\\"",
 "sub": "2-5 words under it, e.g. \\"Here's what happened\\"",
 "steps": [{"text": "one sentence, max 22 words, one moment or fact of the story, with *asterisks* around 1-3 key words", "photo": "search term for a real photo that shows this step: a person's full name, a place, a building or an object, no extra words"}],`,
  H: ` "exchanges": [{"q_by": "who asked or said the setup, with their role, e.g. \\"NPR host Leila Fadel\\". Empty if it isn't a quote", "q": "the setup: a question or claim, word for word from the sources if it is quoted there; otherwise a short neutral lead-in that isn't a quote, e.g. \\"Asked if that was fair:\\" (max 25 words)", "q_photo": "only when q_by is empty: what the top photo should show instead (a place or thing, e.g. \\"United States Capitol\\"), else empty", "a_by": "who answered, with their role, e.g. \\"Senator-elect Abdul El-Sayed\\"", "a": "the punchline: their answer, copied word for word from a direct quote in the sources, as short as the quote allows (max 40 words). Never reword a quote."}],`,
};
function newPrompt(template, head) {
  const single = LONG_TITLE.has(template);
  return `${head}
Write the text for a ${single ? 'single-photo' : 'swipeable'} Instagram post about this story that people will want to share.
POST PLAN:
${SLIDE_PLAN[template]}

Return JSON with exactly these keys:
{
 "angle": "the story in one sentence: what happened and why it matters. It isn't shown; everything in the post should serve it",
${NEW_KEYS[template]}
 "caption": "Instagram caption, see below",
 "hashtags": ["5 hashtags: 2 broad like #worldnews #news and 3 specific to this story"],
 "photo_ideas": ["2-3 search terms for real camera photos of the people, places, buildings or objects in this story: just a person's full name or a place's name, with no extra words like portrait or speaking. Not charts, maps, satellite views or abstract ideas."]
}
${template === 'G' ? 'steps: 3-6 steps in the order they happened. Every step is a NEW fact (who, what, where, when, how many, why), and together they tell the whole story.\n' : ''}${template === 'H' ? 'exchanges: 2-4, all about this story, funniest or most striking first. "a" must be a direct quote that appears word for word in the sources (same words, same order); skip any you can\'t copy exactly. Use the same person\'s answers when you can.\n' : ''}
CAPTION (no hashtags, no links):
Line 1: ${template === 'D' ? 'a clear, calm first line under 14 words with the main keyword (no hype words)' : template === 'H' ? 'a playful hook under 12 words with the main keyword (e.g. "He really said that.", "No hesitation."), still true to the story' : 'a scroll-stopping hook under 12 words with the main keyword and a buzz phrase (e.g. "JUST IN: ...", "This is huge: ...")'}.
Blank line, then ${single ? '3-5 short sentences that tell the story with specific facts from the sources: what happened, who, why, and what happens next. The photo only has the headline, so the caption carries the details.' : '2-3 short sentences that sum up the story in new words (not copied from the slides), using the keywords people search for.'}
Blank line, then one easy question people can answer in the comments (opinion questions get the most comments, e.g. "Good move or bad move?").
Blank line, then a share line like "Send this to someone who needs to see this."
No emojis anywhere in the caption.
HASHTAGS: exactly 5 (Instagram's limit): 1-2 for the trending keywords (no spaces, e.g. #jensenhuang), 2 specific to the topic, 1 broad like #news or #worldnews. No generic tags like #viral #fyp #explore.`;
}

function writePrompt(story, sources, template, today) {
  const src = sources.map((s, i) => `SOURCE ${i + 1}: ${s.outlet}\nHeadline: ${s.title}\n${s.text.slice(0, Math.floor(SRC_CHARS / sources.length))}`).join('\n\n---\n\n');
  const trend = (story.trending || []).slice(0, 3).map(t => `"${t.term}"${t.traffic ? ` (${t.traffic.toLocaleString('en-US')}+ searches)` : ''}`);
  const keys = [...new Set([...(story.trending || []).map(t => t.term), ...(story.keywords || [])])].slice(0, 5);
  if (NEW_KEYS[template]) return newPrompt(template, `Today is ${today}.
Story: ${story.headline}
${story.summary ? 'Summary: ' + story.summary : ''}
${trend.length ? `TRENDING RIGHT NOW: people are searching ${trend.join(', ')}. Put the top search term word-for-word in the headline, in the first line of the caption, and as one of the hashtags.` : ''}
${keys.length ? `KEYWORDS to work in naturally (headline + caption): ${keys.join(', ')}` : ''}

SOURCES:
${src}`);
  return `Today is ${today}.
Story: ${story.headline}
${story.summary ? 'Summary: ' + story.summary : ''}
${trend.length ? `TRENDING RIGHT NOW: people are searching ${trend.join(', ')}. Put the top search term word-for-word in the cover title or the line under it, in the first line of the caption, and as one of the hashtags.` : ''}
${keys.length ? `KEYWORDS to work in naturally (slides + caption): ${keys.join(', ')}` : ''}

SOURCES:
${src}

Write the text for a swipeable Instagram post about this story that people will want to share.
SLIDE PLAN (each slide adds NEW information, in this order):
${SLIDE_PLAN[template] || SLIDE_PLAN.A}
In titles, put *asterisks* around the 1-2 words that should be yellow. In bullet points, put *asterisks* around 1-3 key words.

Return JSON with exactly these keys:
{
 "angle": "the story in one sentence: what happened and why it matters. It isn't shown; every slide should serve it",
 "title": "scroll-stopping cover headline, 2-5 words, max 32 characters, with the main keyword, e.g. \\"Hundreds Coming *Home*\\", \\"Jensen Huang Is *Back*\\", \\"TikTok Just *Changed*\\"",
 "sub": "one short hook line under the title, max 12 words, e.g. \\"Here's what you need to know\\" style or the key fact",
 "kicker": "1-2 words ending in ? that the first card answers, e.g. \\"HOW?\\", \\"WHAT HAPPENED?\\", \\"WHY?\\"",
 "kicker_text": ["2-3 short paragraphs, max 30 words each, answering the kicker with specific facts"],
 "s2_title": "2-4 word title for the main facts slide, e.g. \\"The *Swap*\\"",
 "s2_sub": "one short line under it, max 10 words, e.g. \\"what came out of today's talks in *Abu Dhabi*\\"",
 "s2_points": ["3-4 bullet points, max 26 words each, each one a different specific fact (with its why or which-means when the sources give it)"],
 "stats": [{"value": "a number about this story from the sources, max 8 characters, e.g. \\"1,000\\", \\"98.3%\\", \\"$165.05\\"", "label": "what the number means for this story (out of how many, compared to what, or what it caused), max 10 words, saying exactly what the sources say"}],
 "s4_title": "2-4 word title, e.g. \\"Why It *Matters*\\"",
 "s4_points": ["2-3 bullet points on who it affects and what it changes, max 26 words each, with specifics from the sources"],
 "two": [{"title": "2-4 words", "text": "1-2 sentences, max 35 words, with what this side said, did or wants"}, {"title": "...", "text": "..."}],
 "next": [{"label": "1-3 words", "text": "what happens next, max 25 words"}],
 "unknown": ["2-3 things still unknown or unconfirmed, max 20 words each"],
 "caption": "Instagram caption, see below",
 "hashtags": ["5 hashtags: 2 broad like #worldnews #news and 3 specific to this story"],
 "photo_ideas": ["2-3 search terms for real camera photos of the people, places, buildings or objects in this story: just a person's full name or a place's name, with no extra words like portrait or speaking, e.g. \\"Embassy of Germany in Kyiv\\", \\"Atacama geoglyphs\\", \\"The Pentagon\\". Not charts, maps, satellite views or abstract ideas."]
}
stats: exactly 4 numbers about this story itself (how many, how much, how far, how long). Each label must match what the sources say about that number (same names, same mission, same place). Numbers that show this story's scale are good (like a country's total when part of it was hit), but never use numbers about a different event, mission or old record the article mentions in passing, and skip years unless the year itself is the news. If the sources don't have 4 numbers like that, return []. The post then skips the numbers slide, which is better than filler.
two: two sides, two key people or groups, or "The good news" / "The catch". [] if it doesn't fit.
next: 2-3 items, only if the sources say what happens next. unknown: only what the sources say is unclear, or obvious open questions.

CAPTION (no hashtags, no links):
Line 1: a scroll-stopping hook under 12 words with the main keyword and a buzz phrase (e.g. "JUST IN: ...", "This is huge: ...", "Wait, ... is back?!").
Blank line, then 2-3 short sentences that sum up the story in new words (not copied from the slides), using the keywords people search for.
Blank line, then one easy question people can answer in the comments (opinion questions get the most comments, e.g. "Good move or bad move?").
Blank line, then a share line like "Send this to someone who needs to see this."
No emojis anywhere in the caption.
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
    if (k === 'hashtags' || k === 'photo_ideas' || k === 'angle') return;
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
function normalize(c, template) {
  c = c || {};
  const label = str(c.label, 20).toUpperCase();
  const out = {
    angle: str(c.angle, 240),
    title: str(c.title, LONG_TITLE.has(template) ? 130 : 70), sub: str(c.sub, 120), kicker: str(c.kicker, 20) || 'HOW?',
    label: LABELS.includes(label) ? label : 'NEWS',
    kicker_text: list(c.kicker_text, 3, 220),
    s2_title: str(c.s2_title, 50) || 'What *Happened*', s2_sub: str(c.s2_sub, 90), s2_points: list(c.s2_points, 4),
    stats: (Array.isArray(c.stats) ? c.stats : []).map(s => ({ value: str(s && s.value, 10), label: str(s && s.label, 80) })).filter(s => s.value && s.label && /\d/.test(s.value)),
    s4_title: str(c.s4_title, 50) || 'Why It *Matters*', s4_points: list(c.s4_points, 3),
    two: (Array.isArray(c.two) ? c.two : []).map(s => ({ title: str(s && s.title, 40), text: str(s && s.text, 260) })).filter(s => s.title && s.text).slice(0, 2),
    next_title: "What's Next?",
    next: (Array.isArray(c.next) ? c.next : []).map(s => ({ label: str(s && s.label, 30), text: str(s && s.text, 200) })).filter(s => s.label && s.text).slice(0, 3),
    unknown: list(c.unknown, 3, 180),
    steps: (Array.isArray(c.steps) ? c.steps : []).map(x => ({ text: str(x && typeof x === 'object' ? x.text : x, 200), photo: str(x && x.photo, 60) })).filter(x => x.text).slice(0, 6),
    exchanges: (Array.isArray(c.exchanges) ? c.exchanges : []).map(x => ({ q_by: str(x && x.q_by, 60), q: str(x && x.q, 220), q_photo: str(x && x.q_photo, 60), a_by: str(x && x.a_by, 60), a: str(x && x.a, 360) })).filter(x => x.q && x.a && x.a_by).slice(0, 4),
    caption: String(c.caption || '').trim().slice(0, 1600),
    hashtags: list(c.hashtags, 6, 40).map(h => '#' + h.replace(/^#+/, '').replace(/[^a-z0-9_]/gi, '').toLowerCase()).filter(h => h.length > 2).slice(0, 5),
    photo_ideas: list(c.photo_ideas, 3, 60),
  };
  out.stats = out.stats.length >= 4 ? out.stats.slice(0, 4) : [];
  if (out.two.length < 2) out.two = [];
  if (Number(c.max_slides) >= 1) out.max_slides = Math.min(10, Math.floor(Number(c.max_slides)));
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
  c.steps = (c.steps || []).filter(s => !has(s.text));
  c.exchanges = (c.exchanges || []).filter(x => !has(x.q) && !has(x.a));
  for (const k of ['sub', 's2_sub']) if (has(c[k])) c[k] = '';
  // D-F show one long headline, so the article's own headline replaces one with a wrong number
  const long = c.title && c.title.length > 40;
  for (const k of ['title', 's2_title', 's4_title']) if (has(c[k])) c[k] = k === 'title' ? (long ? story.headline : story.headline.split(/\s+/).slice(0, 5).join(' ')) : k === 's2_title' ? 'What *Happened*' : 'Why It *Matters*';
  c.caption = c.caption.split(/\n/).map(line => line.split(/(?<=[.!?])\s+/).filter(s => !has(s)).join(' ')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return c;
}

// ── quotes (template H) ───────────────────────────────────────────
// a quote counts when its words appear in the sources in the same order (quote marks, dashes and case don't matter)
const quoteWords = (t) => String(t || '').toLowerCase().replace(/[\u2018\u2019\u201b\u2032]/g, "'").replace(/[^\p{L}\p{N}'\s]/gu, ' ').split(/\s+/).filter(Boolean).join(' ');
// short answers ("True.", "Absolutely not.") must be a whole quote of their own in the sources, not just words that appear somewhere
const quotedParts = (t) => (String(t || '').match(/[\u201c"]([^\u201c\u201d"]{1,400})[\u201d"]/g) || []).map(x => quoteWords(x));
function isQuoted(q, srcWords, parts = []) {
  const w = quoteWords(q);
  if (!w) return false;
  return w.split(' ').length >= 3 ? srcWords.includes(' ' + w + ' ') || srcWords.includes(w) : parts.includes(w);
}
// keeps the exchanges whose answer is a real quote; a lead-in that isn't word for word loses its speaker (so it isn't put in their mouth)
function checkQuotes(c, sourceText) {
  const srcWords = ' ' + quoteWords(sourceText) + ' ', parts = quotedParts(sourceText);
  const before = (c.exchanges || []).length;
  c.exchanges = (c.exchanges || []).filter(x => isQuoted(x.a, srcWords, parts)).map(x => (x.q_by && !isQuoted(x.q, srcWords, parts) ? { ...x, q_by: '' } : x));
  return before - c.exchanges.length;
}
// does the post have what its template needs?
function complete(c, template) {
  if (template === 'G') return !!c.title && (c.steps || []).length >= 3;
  if (template === 'H') return (c.exchanges || []).length >= (Number(c.max_slides) >= 1 ? 1 : 2); // with a slide limit, one good exchange is enough
  if (LONG_TITLE.has(template)) return !!c.title;
  return !!c.title;
}

// ── repeated ideas ────────────────────────────────────────────────
// the slide text each template shows and which slide it's on (slide headings and the caption are left out: the caption sums up on purpose)
const SLIDE_FIELDS = {
  A: { title: 1, sub: 1, s2_sub: 2, s2_points: 2, stats: 3, next: 4 },
  B: { title: 1, kicker_text: 1, s2_points: 2, stats: 3, s4_points: 4 },
  C: { title: 1, sub: 1, s2_points: 2, two: 3, unknown: 4 },
  D: { title: 1 }, E: { title: 1 }, F: { title: 1, sub: 1 },
  G: { title: 1, sub: 1, steps: 2 },
  H: { exchanges: 1 },
};
const STOP = new Set(('a an the and or but nor of to in on at for from by with as into onto over under about after before during since until while ' +
  'is are was were be been being am it its this that these those there here he she they them his her their we you i our your my ' +
  'not no so than then too very just also only more most less many much some any all each every other such ' +
  'what which who whom whose how why when where will would can could should may might must has have had do does did ' +
  'said says say told according new now one').split(' '));
const stem = (w) => w.length > 4 ? w.replace(/ies$/, 'y').replace(/(ing|ed|es|s)$/, '') : w;
const idea = (s) => new Set((String(s || '').toLowerCase().replace(/\*/g, '').match(/[a-z0-9]+(?:[.,][0-9]+)*/g) || [])
  .filter(w => !STOP.has(w) && (w.length > 2 || /\d/.test(w))).map(stem));

function slideLines(copy, template) {
  const out = [];
  for (const [k, slide] of Object.entries(SLIDE_FIELDS[template] || SLIDE_FIELDS.A)) {
    const v = copy[k];
    if (typeof v === 'string') { if (v) out.push({ k, i: 0, slide, text: v }); }
    else if (Array.isArray(v)) v.forEach((x, i) => {
      const text = typeof x === 'string' ? x : [x.value, x.label, x.title, x.text, x.a].filter(Boolean).join(' ');
      if (text) out.push({ k, i, slide, text });
    });
  }
  return out;
}

// pairs of slide lines that say the same thing: lots of the same key words, or the same number with the same words
function findRepeats(copy, template) {
  const lines = slideLines(copy, template).map(l => ({ ...l, set: idea(l.text), nums: numbersIn(l.text) }));
  const out = [];
  for (let x = 0; x < lines.length; x++) for (let y = x + 1; y < lines.length; y++) {
    const a = lines[x], b = lines[y];
    if (a.k === 'title' && b.slide === 1) continue; // the first slide is supposed to explain the headline
    const shared = [...a.set].filter(w => b.set.has(w)).length;
    if (!shared) continue;
    const jac = shared / (a.set.size + b.set.size - shared), part = shared / Math.min(a.set.size, b.set.size);
    const sameNum = [...a.nums].some(n => b.nums.has(n) && !/^(19|20)\d\d$/.test(n));
    // a short headline shares words with lots of lines, so it's flagged for the AI but never cut on its own
    if (jac >= 0.4 || (shared >= 3 && part >= 0.6) || (sameNum && shared >= 2)) out.push({ a, b, strong: a.k !== 'title' && (jac >= 0.5 || (shared >= 3 && part >= 0.75)) });
  }
  return out;
}

// last resort after the fix step: a line that still clearly repeats another one is taken out.
// Only from bullet lists (cutting a stat or one of the two sides would cut the whole slide); the later one goes first.
const CUTTABLE = ['kicker_text', 's2_points', 's4_points', 'unknown', 'next', 'steps'];
function dropRepeats(copy, template) {
  const gone = [];
  for (let round = 0; round < 6; round++) {
    const hit = findRepeats(copy, template).filter(p => p.strong)
      .map(p => [p.b, p.a].find(l => CUTTABLE.includes(l.k) && copy[l.k].length > (l.k === 'steps' ? 3 : 1))).find(Boolean);
    if (!hit) break;
    copy[hit.k] = copy[hit.k].filter((_, n) => n !== hit.i);
    gone.push(str(hit.text, 80));
  }
  return gone;
}

// story = { headline, summary }, sources = [{ outlet, title, text }]
async function writePost(key, story, sources, template, opts = {}) {
  const today = new Date().toLocaleDateString('en-US', { timeZone: 'America/New_York', dateStyle: 'long' });
  const ok = numbersIn(sources.map(s => s.title + '\n' + s.text).join('\n') + '\n' + story.headline + '\n' + (story.summary || ''));
  const max = Math.floor(Number(opts.maxSlides) || 0); // the slides box on the Run workflow form
  const note = str(opts.note, 600); // the note box on the Run workflow form: what the post should be about or which quote to use
  const short = max > 0 ? `\nKEEP IT SHORT: this post can have at most ${max} slide${max === 1 ? '' : 's'}.${template === 'H' ? ` Write at most ${max} exchange${max === 1 ? '' : 's'}: only the funniest.` : template === 'G' ? ` Write at most ${Math.max(1, max - 1)} step${max <= 2 ? '' : 's'}.` : ''}` : '';
  const messages = [{ role: 'system', content: SYSTEM }, { role: 'user', content: writePrompt(story, sources, template, today) + short + (note ? `\nEDITOR'S NOTE (do this, using only facts and quotes from the sources): ${note}` : '') }];
  let copy = normalize(await groqJSON(key, messages, { maxTokens: 3600, temperature: 0.4 }), template);

  // 1) numbers that aren't in the articles  2) a second AI read-through against the sources (facts, repeats, vague lines, order)
  const problems = [], style = [];
  const bad = badNumbers(allText(copy), ok);
  if (bad.length) problems.push(`These numbers are not in the sources: ${bad.join(', ')}. Remove them or use the exact numbers from the sources.`);
  const srcShort = sources.map((s, i) => `SOURCE ${i + 1}: ${s.outlet}\n${s.text.slice(0, Math.floor(8000 / sources.length))}`).join('\n\n');
  let noStats = '';
  try {
    const review = await groqJSON(key, [
      { role: 'system', content: 'You are a careful fact-checker for a teen news account. Return JSON only.' },
      { role: 'user', content: `STORY: ${story.headline}\n\nSOURCES:\n${srcShort}\n\nPOST (JSON):\n${JSON.stringify(copy)}\n\nCheck every statement in the post against the sources. List each statement that is wrong, not supported by the sources, misleading, unfair, or names someone the sources don't name. Ignore style.
Then check each item in "stats": find the sentence in the sources with that number. A stat is bad if its label says something different from that sentence (a different name, mission, place or date), or if it is about a different event instead of this story (numbers that show this story's scale are fine).
Then check the writing (only these slide keys are shown: ${Object.keys(SLIDE_FIELDS[template] || SLIDE_FIELDS.A).join(', ')}):
- "repeats": every line that repeats a fact or idea already said earlier on the slides, even in different words. Quote the later line exactly.
- "vague": every line with no specific fact in it (general statements like "this raises tensions" or "experts are watching"). Quote it exactly.
- "flow": one short note if the post reads like a list of separate facts instead of one story (each slide should follow from the one before), or if numbers are given without saying what they mean. "" if it reads well.
Return {"problems": ["short description", ...], "bad_stats": ["the value of each bad stat"], "repeats": ["..."], "vague": ["..."], "flow": ""}. Use [] for an empty list.` },
    ], { maxTokens: 3200, temperature: 0, effort: 'medium' }); // it thinks before answering, so it needs room
    for (const p of (Array.isArray(review.problems) ? review.problems : []).slice(0, 8)) problems.push(str(p, 300));
    const quotes = (v) => (Array.isArray(v) ? v : []).map(x => str(x, 200)).filter(Boolean).slice(0, 6);
    const meme = template === 'H'; // in a meme the quotes are the post: rewriting them for style breaks the word-for-word quotes
    const rep = meme ? [] : quotes(review.repeats), vague = meme ? [] : quotes(review.vague), flow = meme ? '' : str(review.flow || review.order, 200);
    if (rep.length) style.push(`These lines repeat something already said on the slides: ${rep.map(x => `"${x}"`).join('; ')}. Replace each with a NEW specific fact from the sources that isn't anywhere else in the post, or remove it.`);
    if (vague.length) style.push(`These lines are too general: ${vague.map(x => `"${x}"`).join('; ')}. Replace each with a specific fact from the sources (who, what, where, when, how many, why), or remove it.`);
    if (flow) style.push(`Flow: ${flow}. Make the slides tell one story: each slide answers what the reader would ask after the one before (what happened, how, why, so what, what now), and each number says what it means, using the sources.`);
    // one wrong or off-topic number takes out the whole numbers slide (it needs 4 good ones)
    const flagged = (Array.isArray(review.bad_stats) ? review.bad_stats : []).map(v => str(v && typeof v === 'object' ? v.value : v, 40)).filter(Boolean);
    if (flagged.length && copy.stats.length) {
      const hit = copy.stats.filter(s => flagged.some(f => f === s.value || [...numbersIn(f)].some(n => numbersIn(s.value).has(n)))).map(s => s.value);
      noStats = `Left out the numbers slide: ${hit.length ? hit.join(', ') : 'some numbers'} ${hit.length === 1 ? "wasn't" : "weren't"} about this story or didn't match the article`;
      copy.stats = [];
    }
  } catch (e) { log('  fact check step failed: ' + e.message); }

  if (template !== 'H') for (const p of findRepeats(copy, template).slice(0, 5)) style.push(`These two lines say the same thing: "${str(p.a.text, 160)}" / "${str(p.b.text, 160)}". Keep the first and replace the second with a different fact from the sources.`);
  const ideas = copy.photo_ideas;
  if (problems.length || style.length) {
    log(`  fixing ${problems.length} fact problem(s) and ${style.length} writing problem(s): ${[...problems, ...style].join(' | ').slice(0, 300)}`);
    try {
      copy = normalize(await groqJSON(key, [{ role: 'system', content: SYSTEM },
        { role: 'user', content: `SOURCES:\n${srcShort}\n\nPOST (JSON):\n${JSON.stringify(copy)}\n\nSLIDE PLAN:\n${SLIDE_PLAN[template] || SLIDE_PLAN.A}\n\nFix these problems and return the full corrected post as JSON with exactly the same keys. Only use facts from the sources. Every line must add something new, and the slides must read as one story.\n- ${[...problems, ...style].join('\n- ')}` }],
      { maxTokens: 2800, temperature: 0.2 }), template);
    } catch (e) { log('  could not fix: ' + e.message); }
  }
  if (!copy.photo_ideas.length) copy.photo_ideas = ideas;
  const dropped = template === 'H' ? [] : dropRepeats(copy, template);
  if (dropped.length) { problems.push(`Took out ${dropped.length} line(s) that repeated an earlier slide`); log('  took out repeats: ' + dropped.join(' | ')); }
  if (noStats) { copy.stats = []; problems.unshift(noStats); log('  ' + noStats); } // the fix step must not bring them back
  const stillBad = badNumbers(allText(copy), ok);
  copy = dropUnsupported(copy, ok, story);
  if (template === 'H') {
    const cut = checkQuotes(copy, sources.map(s => s.text).join('\n'));
    if (cut) { problems.push(`Took out ${cut} quote(s) that weren't word for word in the articles`); log(`  took out ${cut} quote(s) that weren't word for word in the articles`); }
  }
  // the top trending search always goes in as a hashtag (Instagram allows 5)
  const top = (story.trending || [])[0];
  if (top) {
    const tagged = '#' + top.term.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (tagged.length > 2 && !copy.hashtags.includes(tagged)) copy.hashtags = [tagged, ...copy.hashtags].slice(0, 5);
  }
  if (max > 0) copy.max_slides = max;
  return { copy, problems, removedNumbers: stillBad };
}

// Someone on the team replied to a draft in Discord asking for a change: the AI makes it, still using only the articles
async function editPost(key, story, sources, copy, request, template) {
  const ok = numbersIn(sources.map(s => s.title + '\n' + s.text).join('\n') + '\n' + story.headline);
  const src = sources.map((s, i) => `SOURCE ${i + 1}: ${s.outlet}\n${s.text}`).join('\n\n');
  const { sources: _outlets, ...post } = copy;
  const out = await groqJSON(key, [{ role: 'system', content: SYSTEM }, { role: 'user', content: `SOURCES:\n${src}\n\nPOST (JSON):\n${JSON.stringify(post)}\n\nSomeone on the Brief team checked this post and asked for this change:\n"""\n${String(request).slice(0, 1500)}\n"""\n\nMake that change and keep everything else the same, unless the change needs more edits. Facts still have to come from the SOURCES: if they ask for something the sources don't support, leave it out and say so in the note. Keep the *asterisks* around the yellow words. stats stays exactly 4 items or []. Don't repeat a fact that's already on another slide.
Pictures, photos and icons are handled outside of this text: if the request is only about pictures, return the post unchanged.\nReturn the full post as JSON with exactly the same keys, plus "note": "one short sentence saying what you changed"` }],
  { maxTokens: 2800, temperature: 0.2 });
  const note = str(out && out.note, 200);
  let c = normalize(out, template);
  if (copy.max_slides) c.max_slides = copy.max_slides; // a slide limit set when the draft was made stays
  if (!complete(c, template) || (!c.s2_points.length && (copy.s2_points || []).length)) throw new Error('the AI sent back an incomplete post');
  const removedNumbers = badNumbers(allText(c), ok);
  c = dropUnsupported(c, ok, story);
  if (template === 'H') { checkQuotes(c, sources.map(s => s.text).join('\n')); if (!complete(c, template)) throw new Error("the new version's quotes weren't word for word in the articles"); }
  return { copy: c, note, removedNumbers };
}

// new search words for real photos that fit the story (for "find pics" in Discord), different from ones already tried
async function photoSearchTerms(key, story, copy, tried = []) {
  const c = copy || {};
  const facts = [c.title, c.sub, ...(c.s2_points || []), ...(c.kicker_text || []), ...(c.two || []).map(x => x && x.text), ...(c.steps || []).map(x => x && x.text), ...(c.exchanges || []).flatMap(x => [x.q_by, x.a_by])].filter(Boolean).join('\n').replace(/\*/g, '').slice(0, 1500);
  const out = await groqJSON(key, [{ role: 'user', content: `Story: ${story.headline}\n${facts}\n\nGive 4 short search terms (2-4 words each) for finding real photos that fit this story on Wikimedia Commons and Flickr: the people (full names), named places, buildings, animals or objects in it. Just the name, with no extra words like portrait or speaking. Not charts, maps or abstract ideas.${tried.length ? ` Use different terms from these, which were already tried: ${tried.join('; ')}.` : ''}\nReturn JSON: {"terms": ["...", "..."]}` }],
  { maxTokens: 900, temperature: 0.3 });
  return list(out && out.terms, 4, 60);
}

// Brief's captions never have emojis: this takes them out and tidies the spaces they leave behind
const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\u{FE0E}\u{FE0F}\u{200D}\u{20E3}]/gu;
function noEmoji(text) {
  return String(text || '').replace(EMOJI, '')
    .replace(/[ \t]+([.,!?;:])/g, '$1').replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n').trim();
}

function buildCaption(copy, template, outlets, photoCredits = [], opts = {}) {
  // *stars* mark yellow words on the slides; Instagram would show them as real stars
  const parts = [String(copy.caption || '').replace(/\*+([^*\n]+)\*+/g, '$1').replace(/\*/g, '')];
  parts.push('Follow @brief_world_news for news that actually makes sense. Full story: link in bio');
  if (opts.recruit !== undefined ? opts.recruit : ['B', 'C', 'G', 'H'].includes(template)) parts.push("Swipe until the end if you're interested in joining us.");
  if (outlets.length) parts.push(`Original reporting: ${outlets.join(', ')}`);
  if (photoCredits.length) parts.push(`Photos: ${[...new Set(photoCredits)].join('; ')}`);
  parts.push(copy.hashtags.join(' '));
  return noEmoji(parts.filter(Boolean).join('\n\n')).slice(0, 2100);
}

module.exports = { writePost, editPost, buildCaption, groqJSON, numbersIn, badNumbers, normalize, dropUnsupported, allText, findRepeats, dropRepeats, SLIDE_PLAN, photoSearchTerms, noEmoji, checkQuotes, complete, LONG_TITLE };
