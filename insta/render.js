// Brief — turns post text (copy) into Instagram slides (1080x1350 JPGs).
// Templates A, B and C draw on background pictures made ahead of time (templates/A, B, C).
// Templates D-H are drawn from scratch: photo cards and photo carousels on a dark background.
// This file writes the words and the photos on top, then takes a screenshot
// with Chrome (GitHub's Ubuntu machines already have Google Chrome installed).
'use strict';
const fs = require('fs');
const path = require('path');

const DIR = __dirname;
const TPL = path.join(DIR, 'templates');
const LAYOUTS = JSON.parse(fs.readFileSync(path.join(TPL, 'layouts.json'), 'utf8'));
const b64 = (f) => fs.readFileSync(f).toString('base64');

const FONTS = `
@font-face{font-family:'Anton';src:url(data:font/woff2;base64,${b64(path.join(DIR, 'fonts/anton-400.woff2'))}) format('woff2')}
@font-face{font-family:'Archivo Black';src:url(data:font/woff2;base64,${b64(path.join(DIR, 'fonts/archivo-black-400.woff2'))}) format('woff2')}
@font-face{font-family:'Archivo';font-weight:700;src:url(data:font/woff2;base64,${b64(path.join(DIR, 'fonts/archivo-700.woff2'))}) format('woff2')}
@font-face{font-family:'Oswald';font-weight:600;src:url(data:font/woff2;base64,${b64(path.join(DIR, 'fonts/oswald-600.woff2'))}) format('woff2')}
@font-face{font-family:'Newsreader';font-weight:600;src:url(data:font/woff2;base64,${b64(path.join(DIR, 'fonts/newsreader-600.woff2'))}) format('woff2')}
@font-face{font-family:'Inter';font-weight:800;src:url(data:font/woff2;base64,${b64(path.join(DIR, 'fonts/inter-800.woff2'))}) format('woff2')}`;

const CSS = `${FONTS}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:1080px;height:1350px;overflow:hidden}
body{position:relative;background:#3a5bd6;-webkit-font-smoothing:antialiased}
.bg{position:absolute;left:0;top:0;width:1080px;height:1350px}
.abs{position:absolute}
.fit{overflow:hidden}
.tag{position:absolute;background:#111;color:#fff;font:600 21px/1 'Oswald';letter-spacing:3.4px;padding:8px 13px 9px;white-space:nowrap}
.wm{position:absolute;right:24px;bottom:16px;color:#fff;font:700 20px 'Archivo';text-shadow:0 1px 4px rgba(0,0,0,.6)}
.arch{font-family:'Archivo Black';line-height:1.06}
.anton{font-family:'Anton';line-height:1.24}
.archivo{font-family:'Archivo';font-weight:700;line-height:1.3}
.dark{text-shadow:0 3px 0 rgba(14,22,66,.45),0 6px 16px rgba(0,0,0,.35)}
.soft{text-shadow:0 2px 0 rgba(0,0,0,.18)}
.pts p{margin-top:.62em}
.pts p:first-child{margin-top:0}
ul{padding-left:1.05em}
li{margin-top:.6em}
li:first-child{margin-top:0}
li::marker{font-size:.9em}
.photo{position:absolute;overflow:hidden;background:#ddd}
.photo img{width:100%;height:100%;object-fit:cover;object-position:center 30%;display:block}
.pcred{position:absolute;right:10px;bottom:10px;max-width:calc(100% - 20px);padding:4px 9px;border-radius:6px;background:rgba(0,0,0,.6);color:#fff;font:700 15px/1.25 'Archivo';white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pcred.mid{right:auto;left:50%;transform:translateX(-50%);bottom:46px}
.serif{font-family:'Newsreader';font-weight:600;line-height:1.12}
.inter{font-family:'Inter';font-weight:800}
.up{text-transform:uppercase}
.shade{position:absolute;left:0;right:0;bottom:0}
.nophoto{position:absolute;background:linear-gradient(160deg,#2a3350 0%,#11141d 60%,#0a0a0c 100%)}
.mark{position:absolute;color:#fff;font:400 30px 'Archivo Black';letter-spacing:7px;text-shadow:0 2px 8px rgba(0,0,0,.55)}
.logo{position:absolute;width:104px;height:104px;border-radius:50%;background:#fff;color:#111;font:400 25px/104px 'Archivo Black';text-align:center;box-shadow:0 4px 14px rgba(0,0,0,.35)}
.label{display:inline-block;background:#fff;color:#111;font-family:'Anton';font-size:.5em;line-height:1.1;padding:.06em .16em .02em;border-bottom:.09em solid #E0262B;margin-bottom:.28em}
.subt{text-align:center;line-height:1.36}
.subt span{background:#fff;color:#111;padding:.04em .3em;-webkit-box-decoration-break:clone;box-decoration-break:clone}
.who{position:absolute;color:#fff;font:800 20px/1 'Inter';letter-spacing:1.5px;text-transform:uppercase;background:rgba(0,0,0,.58);padding:8px 12px;border-radius:6px}
.fcred{position:absolute;color:rgba(255,255,255,.62);font:700 19px/1.2 'Archivo';white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
`;

// ── text helpers ──────────────────────────────────────────────────
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// *words* in the copy become the yellow highlight
const rich = (s, color) => esc(s).replace(/\*([^*]+)\*/g, (_, w) => color ? `<span style="color:${color}">${w}</span>` : w);
const plain = (s) => String(s == null ? '' : s).replace(/\*/g, '');
function richTitle(s, color) {
  if (/\*[^*]+\*/.test(s || '')) return rich(s, color);
  // no highlight marked: highlight the last word
  return esc(s).replace(/(\S+)\s*$/, `<span style="color:${color}">$1</span>`);
}
const box = ([x, y, w, h]) => `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
const fit = (max, min, extra = '') => `class="abs fit ${extra}" data-max="${max}" data-min="${min}"`;
const tag = (xy, text = 'BRIEF · WORLD NEWS') => xy ? `<div class="tag" style="left:${xy[0]}px;top:${xy[1]}px">${text}</div>` : '';
const SWIPE = 'SWIPE FOR THE FULL STORY →';
// a title that shrinks on its own until it fits in `lines` lines (sizes in px, not tied to the body text)
const ttl = (html, max, min, lines, style) => `<div class="ttl arch" data-max="${max}" data-min="${min}" data-lines="${lines}" style="${style}">${html}</div>`;

// a photo in one of the template's picture spots, with a small "Photo via ..." label on it
function photoSpot(L, p, circle) {
  if (!L || !p || !p.src) return '';
  const [x, y, w, h, r] = L;
  const label = p.credit ? `<div class="pcred${circle ? ' mid' : ''}">Photo via ${esc(p.credit)}</div>` : '';
  return `<div class="photo" style="${box([x, y, w, h])};border-radius:${circle ? '50%' : (r || 0) + 'px'}"><img src="${p.src}">${label}</div>`;
}

function photoBox(L, src, ring) {
  if (!src) return '';
  const [x, y, w, h, r] = L;
  const border = ring ? `border:5px solid ${ring};` : '';
  return `<div class="photo" style="${box([x, y, w, h])};border-radius:${r || 0}px;${border}"><img src="${src}"></div>`;
}

// the dark templates (D-H): Brief blue for the highlighted words
const BLUE = '#4E8BFF';
// a photo filling a box with no label on it (the credit goes elsewhere); a dark gradient when there's no photo
function fillPhoto(p, [x, y, w, h, r] = [0, 0, 1080, 1350, 0], pos = 'center 30%') {
  if (!p || !p.src) return `<div class="nophoto" style="${box([x, y, w, h])};border-radius:${r || 0}px"></div>`;
  return `<div class="photo" style="${box([x, y, w, h])};border-radius:${r || 0}px;background:#111"><img src="${p.src}" style="object-position:${pos}"></div>`;
}
const credits = (list) => { const names = [...new Set(list.filter(p => p && p.src && p.credit).map(p => p.credit))]; return names.length ? `Photo${names.length > 1 ? 's' : ''} via ${esc(names.join(', '))}` : ''; };
const highlight = (s, color = BLUE) => (/\*[^*]+\*/.test(s || '') ? rich(s, color) : esc(s).replace(/(\S+)\s*$/, `<span style="color:${color}">$1</span>`));
// text that sits on the bottom of its box: fit() shrinks it, then it's pushed down (see FIT)
const bottomFit = (max, min, extra, xywh, style, html) => `<div ${fit(max, min, extra)} data-bottom="1" style="${box(xywh)};${style}"><div>${html}</div></div>`;

// ── one slide ─────────────────────────────────────────────────────
function slideBody(t, name, L, c, ctx) {
  const out = [];
  const idx = repeatIndex(name); // for slides made once per item (a story step, a quote pair)
  const credit = ctx.credit ? `Photo via ${esc(ctx.credit)}` : '';
  const sources = `Sources: ${esc(c.sources || ctx.sources || '')}${ctx.date ? ' · ' + esc(ctx.date) : ''}`;
  switch (L.kind) {
    case 'cover': {
      out.push(tag(L.tag));
      out.push(`<div ${fit(80, 44, 'arch dark')} style="${box(L.title)};color:${L.title_color}">${richTitle(c.title, L.accent)}</div>`);
      out.push(`<div ${fit(36, 22, 'anton dark')} style="${box(L.sub)};color:${L.sub_color}">${rich(c.sub, L.accent)}</div>`);
      out.push(photoBox(L.photo, ctx.photo, '#2E4FD6'));
      if (ctx.photo && credit) out.push(`<div ${fit(30, 18, 'anton')} style="${box(L.credit)};color:${L.credit_color};text-align:center">${credit}</div>`);
      out.push(tag(L.swipe, SWIPE));
      break;
    }
    case 'cover_b': {
      out.push(tag(L.tag));
      out.push(`<div ${fit(104, 56, 'arch dark')} style="${box(L.title)};color:${L.title_color}">${richTitle(c.title, L.accent)}</div>`);
      out.push(`<div class="abs arch soft" style="left:${L.kicker[0]}px;top:${L.kicker[1]}px;font-size:76px;color:${L.accent}">${esc(plain(c.kicker || 'HOW?')).toUpperCase()}</div>`);
      const paras = (c.kicker_text || []).map(p => `<p>${rich(p, '#C9A22E')}</p>`).join('');
      out.push(`<div ${fit(34, 20, 'anton pts')} style="${box(L.kicker_text)};color:${L.body_color}">${paras}</div>`);
      if (ctx.photo) {
        const [fx, fy, fw, fh] = L.photo_frame; const [px, py, pw, ph] = L.photo;
        out.push(`<div class="abs" style="${box([fx, fy, fw, fh])};background:#fbfbf8;transform:rotate(${L.photo_rot}deg);box-shadow:8px 14px 26px rgba(8,14,40,.45)">
          <div class="photo" style="${box([px - fx, py - fy, pw, ph])}"><img src="${ctx.photo}"></div></div>`);
        if (credit) out.push(`<div class="abs archivo" style="${box(L.credit)};color:#fff;font-size:19px;text-align:center;text-shadow:0 1px 4px rgba(0,0,0,.8)">${credit}</div>`);
      }
      out.push(tag(L.swipe, SWIPE));
      break;
    }
    case 'cover_c': {
      out.push(tag(L.tag));
      out.push(`<div ${fit(34, 20)} style="${box(L.title)}">
        ${ttl(esc(plain(c.title)), 66, 40, 3, `color:${L.title_color};line-height:1.16`)}
        <div class="anton" style="margin-top:.3em;color:${L.sub_color}">${rich(c.sub, L.accent)}</div></div>`);
      out.push(photoBox(L.photo, ctx.photo));
      if (ctx.photo && credit) out.push(`<div class="abs archivo" style="${box(L.credit)};color:${L.credit_color};font-size:16px;text-align:right">${credit}</div>`);
      out.push(`<div ${fit(74, 36, 'arch')} data-vcenter="1" style="${box(L.know)};color:#111;text-align:center;line-height:1.18"><span>${esc(c.know_title || "Here's what we know so far")}</span></div>`);
      out.push(tag(L.swipe, SWIPE));
      break;
    }
    case 'bullets': case 'bullets_c': {
      const isB4 = !!L.sources;
      const title = isB4 ? c.s4_title : c.s2_title;
      const points = (isB4 ? c.s4_points : c.s2_points) || [];
      const font = L.body_font === 'archivo' ? 'archivo' : 'anton';
      const hl = L.kind === 'bullets_c' ? null : '#B8901F'; // darker gold, readable on the light paper
      const shadow = L.shadow === 'dark' ? 'dark' : '';
      const head = L.kind === 'bullets_c' ? esc(plain(title)) : richTitle(title, L.accent);
      const tmax = L.kind === 'bullets_c' ? 92 : t === 'A' ? 100 : 92;
      let inner = ttl(head, tmax, 54, L.kind === 'bullets_c' ? 2 : 3, `width:${L.head_w}px;color:${L.title_color}`).replace('class="ttl arch"', `class="ttl arch ${shadow}"`);
      const pts = L.kind === 'bullets_c' ? points.slice(0, 3) : points;
      if (!isB4 && t === 'A' && c.s2_sub) inner += `<div class="anton" style="width:${L.head_w}px;font-size:min(1.5em, 64px);color:${L.sub_color};margin-top:.15em;line-height:1.18">${rich(c.s2_sub, L.accent)}</div>`;
      if (L.justify) {
        inner += `<div class="${font} pts" style="margin-top:.75em;color:${L.body_color};text-align:justify">${pts.map(p => `<p>• ${rich(p, hl)}</p>`).join('')}</div>`;
      } else {
        inner += `<ul class="${font}" style="margin-top:.75em;color:${L.body_color}">${pts.map(p => `<li>${rich(p, L.kind === 'bullets_c' ? L.accent : '#B8901F')}</li>`).join('')}</ul>`;
      }
      if (isB4) inner += `<div class="${font}" style="margin-top:1em;color:#111;font-size:.82em">${sources}</div>`;
      const bmax = L.body_font === 'archivo' ? 50 : t === 'A' ? 52 : 48; // short text grows to fill the card, long text shrinks
      out.push(`<div ${fit(bmax, 19)} style="${box(L.box)}">${inner}</div>`);
      if (L.kind === 'bullets_c') out.push(photoSpot(L.photo, ctx.photos[1] || (ctx.photo2 && { src: ctx.photo2 })));
      out.push(tag(L.tag));
      break;
    }
    case 'stats': {
      (c.stats || []).slice(0, 4).forEach((s, i) => {
        const [x, y, w, h] = L.cards[i];
        out.push(`<div ${fit(124, 36, 'arch')} style="${box([x + 22, y + 22, w - 44, L.box_h])};color:#fff;white-space:nowrap;display:flex;align-items:center;justify-content:center">${esc(s.value)}</div>`);
        out.push(`<div ${fit(34, 18, 'anton')} data-vcenter="1" style="${box([x + 24, y + 22 + L.box_h + 12, w - 48, h - L.box_h - 58])};color:${L.label_color};text-align:center;line-height:1.2"><span>${esc(plain(s.label))}</span></div>`);
      });
      break;
    }
    case 'next': {
      const items = (c.next || []).map(n => `<p><span style="color:${L.label_color}">${esc(plain(n.label))}</span>: ${rich(n.text, L.label_color)}</p>`).join('');
      out.push(`<div ${fit(52, 20)} style="${box(L.box)}">
        ${ttl(esc(plain(c.next_title || "What's Next?")), 100, 56, 1, `color:${L.title_color}`)}
        <div class="anton pts" style="margin-top:.6em;color:${L.body_color};text-align:center">${items}</div>
        <div class="anton" style="margin-top:.8em;color:#111;font-size:.86em">${sources}</div></div>`);
      out.push(tag(L.tag));
      break;
    }
    case 'next_c': {
      const items = (c.unknown || []).map(u => `<li>${rich(u, L.label_color)}</li>`).join('');
      out.push(`<div ${fit(46, 19)} style="${box(L.box)}">
        ${ttl(esc(plain(c.unknown_title || "What we don't know")), 86, 50, 1, `color:${L.title_color}`)}
        <ul class="anton" style="margin-top:.7em;color:${L.body_color}">${items}</ul>
        <div class="anton" style="margin-top:1.1em;color:#111">We'll update as more comes out.</div>
        <div class="anton" style="color:#111"><span style="color:${L.label_color}">Sources</span>: ${esc(c.sources || ctx.sources || '')}</div></div>`);
      out.push(photoSpot(L.photo_circle, ctx.photos[4], true));
      break;
    }
    case 'two': {
      const [a, b] = c.two || [];
      const part = (p, col) => `${ttl(esc(plain(p.title)), 60, 36, 2, `color:${col};line-height:1.05`)}
        <div class="anton pts" style="margin-top:.5em;color:${L.body_color}">${String(p.text || '').split(/\n+/).map(x => `<p>${rich(x, '#D9B441')}</p>`).join('')}</div>`;
      out.push(`<div ${fit(50, 16)} style="${box(L.top)}">${part(a, L.top_color)}</div>`);
      out.push(`<div ${fit(50, 16)} style="${box(L.bottom)}">${part(b, L.bottom_color)}</div>`);
      out.push(photoSpot(L.photo_top, ctx.photos[2]));
      out.push(photoSpot(L.photo_bottom, ctx.photos[3]));
      break;
    }
    // D: one photo with a newspaper-style serif headline at the bottom
    case 'photo_serif': {
      out.push(fillPhoto(ctx.photos[0]));
      out.push(`<div class="shade" style="height:800px;background:linear-gradient(to top,rgba(0,0,0,.94) 0%,rgba(0,0,0,.78) 40%,rgba(0,0,0,0) 100%)"></div>`);
      out.push(bottomFit(88, 50, 'serif', L.title, 'color:#fff', esc(plain(c.title))));
      out.push(`<div class="fcred" style="${box(L.credit)}">${credits([ctx.photos[0]])}</div>`);
      break;
    }
    // E: one photo, a label like NEWS and a big all-caps headline with blue words
    case 'photo_flash': {
      out.push(fillPhoto(ctx.photos[0]));
      out.push(`<div class="shade" style="height:860px;background:linear-gradient(to top,#000 0%,rgba(0,0,0,.86) 36%,rgba(0,0,0,0) 100%)"></div>`);
      out.push(`<div class="mark" style="left:${L.mark[0]}px;top:${L.mark[1]}px">BRIEF</div>`);
      out.push(bottomFit(108, 58, 'anton up', L.title, 'color:#fff;line-height:1.02', `<div class="label">${esc(plain(c.label || 'NEWS'))}</div><br>${highlight(c.title)}`));
      out.push(`<div class="fcred" style="${box(L.credit)};text-align:right">${credits([ctx.photos[0]])}</div>`);
      break;
    }
    // F: a big photo with a second one in a circle, an all-caps headline and a gray line under it
    case 'photo_inset': {
      out.push(fillPhoto(ctx.photos[0]));
      out.push(`<div class="shade" style="height:820px;background:linear-gradient(to top,#000 0%,rgba(0,0,0,.9) 34%,rgba(0,0,0,0) 100%)"></div>`);
      const [cx, cy, cw] = L.circle;
      if (ctx.photos[1] && ctx.photos[1].src) out.push(`<div class="photo" style="${box([cx, cy, cw, cw])};border-radius:50%;border:9px solid #fff;box-shadow:0 8px 26px rgba(0,0,0,.45)"><img src="${ctx.photos[1].src}"></div>`);
      out.push(`<div class="logo" style="left:${L.logo[0]}px;top:${L.logo[1]}px">Brief</div>`);
      out.push(bottomFit(96, 54, 'anton up', L.title, 'color:#fff;text-align:center;line-height:1.05', esc(plain(c.title))));
      out.push(`<div ${fit(32, 20, 'archivo up')} style="${box(L.sub)};color:#9c9c9c;text-align:center;letter-spacing:1.5px;white-space:nowrap">${esc(plain(c.sub))}</div>`);
      out.push(`<div class="fcred" style="${box(L.credit)};text-align:center">${credits([ctx.photos[0], ctx.photos[1]])}</div>`);
      break;
    }
    // G cover: a photo fading into black, a big all-caps headline with blue words
    case 'story_cover': {
      out.push(`<div class="bg" style="background:#0a0a0c"></div>`);
      out.push(fillPhoto(ctx.photos[0], L.photo));
      out.push(`<div class="abs" style="${box(L.photo)};background:linear-gradient(to bottom,rgba(10,10,12,0) 45%,#0a0a0c 100%)"></div>`);
      out.push(`<div class="mark" style="left:0;width:1080px;text-align:center;top:${L.mark[1]}px">BRIEF</div>`);
      out.push(bottomFit(128, 64, 'anton up', L.title, 'color:#fff;text-align:center;line-height:1.02', highlight(c.title)));
      out.push(`<div ${fit(44, 26, 'anton up')} style="${box(L.sub)};color:#fff;text-align:center;white-space:nowrap">${esc(plain(c.sub))}</div>`);
      out.push(`<div class="abs archivo" style="left:0;width:1080px;top:${L.swipe[1]}px;text-align:center;color:#8d93a3;font-size:22px;letter-spacing:3px">SWIPE FOR MORE →</div>`);
      out.push(`<div class="fcred" style="${box(L.credit)};text-align:right">${credits([ctx.photos[0]])}</div>`);
      break;
    }
    // G: one step of the story: a photo and one all-caps sentence
    case 'story_step': {
      const step = (c.steps || [])[idx] || {};
      const p = ctx.photos[1 + idx];
      out.push(`<div class="bg" style="background:#0a0a0c"></div>`);
      out.push(fillPhoto(p, L.photo));
      if (p && p.src && p.credit) { const [x, y, w, h] = L.photo; out.push(`<div class="pcred" style="left:${x + w - 12}px;top:${y + h - 12}px;right:auto;bottom:auto;transform:translate(-100%,-100%)">Photo via ${esc(p.credit)}</div>`); }
      out.push(`<div class="mark" style="right:44px;top:${L.mark[1]}px;font-size:22px;letter-spacing:5px">BRIEF</div>`);
      out.push(`<div ${fit(80, 42, 'anton up')} data-vcenter="1" style="${box(L.text)};color:#fff;text-align:center;line-height:1.06"><span>${highlight(step.text)}</span></div>`);
      break;
    }
    // H: what was asked or said (top photo) and the answer (bottom photo), in subtitle boxes
    case 'quote_pair': {
      const x = (c.exchanges || [])[idx] || {};
      const [top, bottom] = [ctx.photos[2 * idx], ctx.photos[2 * idx + 1]];
      out.push(`<div class="bg" style="background:#000"></div>`);
      out.push(fillPhoto(top, L.top, 'center 25%'));
      out.push(fillPhoto(bottom, L.bottom, 'center 25%'));
      out.push(`<div class="abs inter" style="right:40px;top:26px;font-size:64px;color:#fff;letter-spacing:-1px;text-shadow:0 2px 12px rgba(0,0,0,.5)">Brief</div>`);
      if (x.q_by) out.push(`<div class="who" style="left:36px;top:${L.top[1] + 34}px">${esc(plain(x.q_by))}</div>`);
      if (x.a_by) out.push(`<div class="who" style="left:36px;top:${L.bottom[1] + 28}px">${esc(plain(x.a_by))}</div>`);
      out.push(bottomFit(40, 24, 'inter subt', L.q, '', `<span>${esc(plain(x.q))}</span>`));
      out.push(bottomFit(40, 24, 'inter subt', L.a, '', `<span>${esc(plain(x.a))}</span>`));
      const names = credits([top, bottom]);
      if (names) out.push(`<div class="fcred" style="left:36px;bottom:14px;width:700px;font-size:16px">${names}</div>`);
      break;
    }
    case 'recruit': {
      out.push(`<div class="abs arch" style="${box(L.title)};font-size:104px;color:#fff;text-shadow:0 3px 0 rgba(14,22,66,.3)">Opportunities!</div>`);
      out.push(`<div ${fit(48, 28, 'anton')} style="${box(L.t1)};color:#111;line-height:1.2">${rich("We're currently looking for *student reporters* in countries around the world to help make news clearer and more engaging for teens.", '#F2CC3D')}</div>`);
      out.push(`<div ${fit(48, 28, 'anton')} style="${box(L.t2)};color:#111;line-height:1.2">If you're interested in reporting, writing, or explaining current events fill out this google form!</div>`);
      out.push(tag(L.tag));
      break;
    }
  }
  if (L.watermark) out.push('<div class="wm">@brief_world_news</div>');
  return out.join('\n');
}

// shrinks text until it fits its box (runs inside the page)
function FIT() {
  for (const el of document.querySelectorAll('.ttl')) {
    let fs = Number(el.dataset.max); const min = Number(el.dataset.min), lines = Number(el.dataset.lines);
    el.style.fontSize = fs + 'px';
    const lh = () => parseFloat(getComputedStyle(el).lineHeight) || fs * 1.06;
    const over = () => el.getBoundingClientRect().height > lines * lh() + 2 || el.scrollWidth > el.clientWidth + 1;
    while (over() && fs > min) { fs -= 1; el.style.fontSize = fs + 'px'; }
  }
  for (const el of document.querySelectorAll('.fit')) {
    let fs = Number(el.dataset.max); const min = Number(el.dataset.min);
    el.style.fontSize = fs + 'px';
    const over = () => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;
    while (over() && fs > min) { fs -= 1; el.style.fontSize = fs + 'px'; }
    el.dataset.final = fs;
    if (over()) el.dataset.overflow = '1';
    if ((el.dataset.vcenter || el.dataset.bottom) && el.firstElementChild) {
      const h = el.firstElementChild.getBoundingClientRect().height;
      el.style.paddingTop = Math.max(0, (el.clientHeight - h) / (el.dataset.bottom ? 1 : 2)) + 'px';
    }
  }
  return [...document.querySelectorAll('[data-overflow]')].length;
}

// which slides this story gets
// slides made once per item are named "steps:0", "steps:1", ...
const baseName = (name) => String(name).split(':')[0];
const repeatIndex = (name) => Number(String(name).split(':')[1]) || 0;
const layoutOf = (t, name) => LAYOUTS[t][baseName(name)];
function slidesFor(t, c) {
  const out = [];
  for (const name of LAYOUTS.order[t]) {
    const L = LAYOUTS[t][name], k = L.kind;
    if (L.repeat) { const n = Math.min(L.max || 6, Array.isArray(c[L.repeat]) ? c[L.repeat].length : 0); for (let i = 0; i < n; i++) out.push(`${name}:${i}`); continue; }
    if (k === 'stats' && !(Array.isArray(c.stats) && c.stats.length >= 4)) continue;
    if (k === 'two' && !(Array.isArray(c.two) && c.two.length >= 2)) continue;
    if (k === 'next' && !(Array.isArray(c.next) && c.next.length > 0)) continue;
    if (k === 'next_c' && !(Array.isArray(c.unknown) && c.unknown.length > 0)) continue;
    if (name === 'matters' && !(Array.isArray(c.s4_points) && c.s4_points.length > 0)) continue;
    out.push(name);
  }
  // a slide limit (the slides box on the Run workflow form): the closing "follow us" slide goes first, then the last repeated slides
  const max = Math.floor(Number(c && c.max_slides) || 0);
  while (max > 0 && out.length > max) {
    const end = out.lastIndexOf('recruit'), rep = out.map((n, i) => (n.includes(':') && i > 0 ? i : -1)).filter(i => i >= 0).pop();
    out.splice(end > 0 ? end : rep !== undefined ? rep : out.length - 1, 1);
  }
  return out;
}

// with a slide limit, drop the repeated items (exchanges, steps) that no longer get a slide, so no photos are found for them
function trimToSlides(t, c) {
  if (!(Number(c && c.max_slides) >= 1)) return c;
  const shown = slidesFor(t, c);
  for (const name of LAYOUTS.order[t] || []) {
    const L = LAYOUTS[t][name];
    if (L.repeat && Array.isArray(c[L.repeat])) c[L.repeat] = c[L.repeat].slice(0, shown.filter(s => s.startsWith(name + ':')).length);
  }
  return c;
}

// which picture spots are on a slide, and on slide n (counting from 1) of this post
const SPOT_INDEX = { cover: [0], cover_b: [0], cover_c: [0], bullets_c: [1], two: [2, 3], next_c: [4], photo_serif: [0], photo_flash: [0], photo_inset: [0, 1], story_cover: [0] };
function spotsOfSlide(t, name) {
  const k = layoutOf(t, name).kind, i = repeatIndex(name);
  if (k === 'story_step') return [1 + i];
  if (k === 'quote_pair') return [2 * i, 2 * i + 1];
  return SPOT_INDEX[k] || [];
}
function spotsOnSlide(template, copy, n) {
  const name = slidesFor(template, copy)[n - 1];
  return name ? spotsOfSlide(template, name).filter(i => i < photoSpots(template, copy)) : [];
}
// how many picture spots a post has (G and H have one or two per story step or quote)
function photoSpots(t, c) {
  if (PHOTO_SPOTS[t]) return PHOTO_SPOTS[t];
  const all = slidesFor(t, c || {}).flatMap(n => spotsOfSlide(t, n));
  return all.length ? Math.max(...all) + 1 : 1;
}
// what kind of slide each one is, for code that needs to know (like finding "the page that says ...")
const slideKinds = (t, c) => slidesFor(t, c).map(name => ({ name, kind: layoutOf(t, name).kind, index: repeatIndex(name) }));

function chromePath() {
  const tries = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'];
  for (const p of tries) if (p && fs.existsSync(p)) return p;
  throw new Error('Could not find Chrome. Set CHROME_PATH to your Chrome or Chromium program.');
}

function dateET(d = new Date()) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'numeric', day: 'numeric', year: 'numeric' }).formatToParts(d);
  const g = (t) => p.find(x => x.type === t).value;
  const M = ['Jan.', 'Feb.', 'March', 'April', 'May', 'June', 'July', 'Aug.', 'Sept.', 'Oct.', 'Nov.', 'Dec.'];
  return `${M[Number(g('month')) - 1]} ${g('day')}, ${g('year')}`;
}

// copy = the post text, ctx = { photo (data: URL), credit, photos: [{ src, credit }] for the other picture spots, sources, date }
// Template C has 5 picture spots (cover, slide 2, two on the "two sides" slide, the circle on the last slide); A and B have 1 (the cover).
const PHOTO_SPOTS = { A: 1, B: 1, C: 5, D: 1, E: 1, F: 2 };
async function renderPost(template, copy, ctx, outDir) {
  const { chromium } = require('playwright-core');
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({ executablePath: chromePath(), args: ['--no-sandbox', '--font-render-hinting=none'] });
  const files = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1350 }, deviceScaleFactor: 1 });
    const names = slidesFor(template, copy);
    for (let i = 0; i < names.length; i++) {
      const L = layoutOf(template, names[i]);
      // a background picture made ahead of time (or another template's, like the recruiting slide), else plain dark
      const file = path.join(TPL, L.bg_from || template, baseName(names[i]) + '.jpg');
      const bg = fs.existsSync(file) ? `<img class="bg" src="data:image/jpeg;base64,${b64(file)}">` : `<div class="bg" style="background:${L.bg || '#0a0a0c'}"></div>`;
      const html = `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body>
        ${bg}${slideBody(template, names[i], L, copy, { date: dateET(), photos: [], ...ctx })}</body></html>`;
      await page.setContent(html, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);
      const overflow = await page.evaluate(FIT);
      if (overflow) console.log(`  note: some text on ${template}/${names[i]} is at its smallest size`);
      const out = path.join(outDir, `${i + 1}.jpg`);
      await page.screenshot({ path: out, type: 'jpeg', quality: 88 });
      files.push(out);
    }
  } finally { await browser.close(); }
  return files;
}

// a small fingerprint of each photo (64-bit difference hash). The same photo saved twice under different
// names (like BBC's copy for link previews) gets nearly the same fingerprint. '' when a photo can't be read.
async function photoPrints(srcs) {
  if (!srcs.length) return [];
  const { chromium } = require('playwright-core');
  const browser = await chromium.launch({ executablePath: chromePath(), args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    return await page.evaluate(async (list) => {
      const out = [];
      for (const src of list) {
        try {
          const img = new Image();
          img.src = src;
          await img.decode();
          const c = document.createElement('canvas');
          c.width = 9; c.height = 8;
          const g = c.getContext('2d');
          g.drawImage(img, 0, 0, 9, 8);
          const d = g.getImageData(0, 0, 9, 8).data;
          const lum = (i) => d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
          let bits = '';
          for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const i = (y * 9 + x) * 4; bits += lum(i) > lum(i + 4) ? '1' : '0'; }
          out.push(bits);
        } catch (e) { out.push(''); }
      }
      return out;
    }, srcs);
  } finally { await browser.close(); }
}
// two fingerprints that differ in only a few of their 64 bits are the same photo
const samePhoto = (a, b) => { if (!a || !b || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++; return d <= 10; };

// is the slide maker installed in this run? (GitHub only installs it when there's something to draw)
function canRender() { try { require.resolve('playwright-core'); return true; } catch (_) { return false; } }

module.exports = { renderPost, slidesFor, trimToSlides, slideKinds, spotsOnSlide, photoSpots, dateET, canRender, photoPrints, samePhoto, PHOTO_SPOTS, TEMPLATES: Object.keys(LAYOUTS.order) };

// Try it:  node insta/render.js insta/fixtures/sample-copy.json A out/
if (require.main === module) {
  const [copyFile, t = 'A', out = 'out'] = process.argv.slice(2);
  const copy = JSON.parse(fs.readFileSync(copyFile, 'utf8'));
  renderPost(t, copy, { sources: copy.sources, credit: '' }, out)
    .then(f => console.log('made', f.length, 'slides in', out))
    .catch(e => { console.error(e); process.exit(1); });
}
