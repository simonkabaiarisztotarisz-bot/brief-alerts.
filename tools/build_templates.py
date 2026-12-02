"""Builds the background art for Brief's 3 Instagram templates.
A = prisoner-swap style (fine dots, kraft paper, hands, megaphones)
B = Jensen style (newspaper collage, stars/stripes, kraft + cream cards)
C = D.C. style (big edge dots, white cards with lavender frames)
Text and photos are added later by insta/render.js using layouts.json."""
import json, os, sys, qrcode
from render import *
from stickers import *

OUT = os.environ.get("TEMPLATE_OUT", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "insta", "templates"))
os.makedirs(OUT, exist_ok=True)
FORM_URL = "https://docs.google.com/forms/d/e/1FAIpQLSdaA_1Ytq_DgpDanq5ggchEXAun2Hme744X7TamljtOdu7wMg/viewform?usp=publish-editor"
LAV = (172, 182, 236)


# ---------- backgrounds ----------
def bgA2(seed):
    """blue with a fine, even dark dot screen and soft mottling"""
    base = np.zeros((H, W, 3), np.float32) + np.array([55, 90, 216], np.float32)
    I = 0.40 + 0.30 * (fbm(H, W, 380, 3, seed) - 0.5) * 2
    I = np.clip(I * (0.8 + 0.4 * fbm(H, W, 120, 2, seed + 1)), 0, 1)
    cov = halftone(I, 11 * S, 45, 0.5)
    img = mix(base, (33, 56, 176), cov * 0.85)
    img = img * (0.95 + 0.08 * fbm(H, W, 500, 3, seed + 2)[..., None])
    return grain(img, 4, seed)


def bgC(seed):
    """blue with a square-grid halftone; dots grow toward the edges and in patches"""
    base = np.zeros((H, W, 3), np.float32) + np.array([58, 91, 224], np.float32)
    ys, xs = np.mgrid[0:H, 0:W].astype(np.float32)
    ex = np.minimum(xs, W - xs) / W
    ey = np.minimum(ys, H - ys) / H
    edge = np.clip(1 - np.minimum(ex * 7, ey * 6), 0, 1)
    n = fbm(H, W, 260, 3, seed)
    I = np.clip(0.08 + 0.75 * edge ** 1.3 + (n - 0.5) * 0.7, 0, 1)
    I = np.where(n > 0.72, np.maximum(I, (n - 0.6) * 1.8), I)
    cov = halftone(np.clip(I, 0, 1), 13 * S, 0, 0.62)
    img = mix(base, (26, 44, 150), cov * 0.9)
    return grain(img, 3, seed)


def newsprint_big(w, h, seed):
    r = random.Random(seed)
    W2, H2 = int(w * S), int(h * S)
    base = Image.new("RGB", (W2, H2), (236, 232, 222))
    fs = ImageFont.truetype(FONTDIR + "crimsontext/CrimsonText-Regular.ttf", int(11 * S))
    d = ImageDraw.Draw(base)
    cw = 115 * S
    for c in range(int(W2 / cw) + 1):
        y = 0
        while y < H2:
            line = " ".join(r.choice(WORDS) for _ in range(14))
            while d.textlength(line, font=fs) > cw - 8 * S: line = line.rsplit(" ", 1)[0]
            d.text((c * cw + 4 * S, y), line, font=fs, fill=(55, 52, 48)); y += 12.5 * S
        d.line([(c * cw, 0), (c * cw, H2)], fill=(120, 118, 110), width=1)
    words = ["You don't", "World", "Times", "Report", "WORLD", "to be", "Daily", "News", "Week", "T", "W", "a"]
    for i in range(16):
        wd = r.choice(words)
        size = int(r.randint(70, 190) * S)
        f = ImageFont.truetype(FONTDIR + ("crimsontext/CrimsonText-Bold.ttf" if r.random() < .5 else "crimsontext/CrimsonText-Italic.ttf"), size)
        tw = int(d.textlength(wd, font=f)) + 20; th = int(size * 1.3)
        t = Image.new("RGBA", (tw, th), (0, 0, 0, 0))
        ImageDraw.Draw(t).rectangle([0, 0, tw, th], fill=(236, 232, 222, 255))
        ImageDraw.Draw(t).text((10, 0), wd, font=f, fill=(20, 20, 20, 255))
        t = t.rotate(r.choice([0, 0, 60, -60, 90, -30, 30]), expand=True, resample=Image.BICUBIC)
        base.paste(t, (r.randint(-100, W2 - 100), r.randint(-100, H2 - 100)), t)
    arr = np.asarray(base, np.float32)
    sh = crumple(H2, W2, seed, folds=40)
    arr = arr * (0.84 + 0.22 * sh[..., None])
    arr = grain(arr, 6, seed)
    return to_canvas(arr)


def collage(c, seed, region):
    """newspaper collage over the blue: 'right', 'right_bottom' or 'edge'"""
    r = random.Random(seed)
    big = newsprint_big(1080, 1350, seed)
    m = Image.new("L", (W, H), 0); d = ImageDraw.Draw(m)
    def right_edge(x0, amp, per):
        pts = []
        for y in range(-20, 1380, 24):
            pts.append(((x0 + amp * math.sin(y / per + seed) + r.uniform(-10, 10)) * S, y * S))
        pts += [(1100 * S, 1380 * S), (1100 * S, -20 * S)]
        d.polygon(pts, fill=255)
    if region == "right":
        right_edge(900, 50, 150)
    elif region == "right_bottom":
        right_edge(760, 70, 170)
        pts = [(-20 * S, 1380 * S)]
        for x in range(-20, 1100, 24):
            pts.append((x * S, (1160 + 50 * math.sin(x / 140 + seed) + r.uniform(-10, 10)) * S))
        pts.append((1100 * S, 1380 * S)); d.polygon(pts, fill=255)
    else:
        right_edge(990, 30, 120)
        pts = [(-20 * S, 1380 * S)]
        for x in range(-20, 420, 24):
            pts.append((x * S, (1240 + 40 * math.sin(x / 90 + seed) + r.uniform(-8, 8)) * S))
        pts += [(420 * S, 1380 * S)]; d.polygon(pts, fill=255)
    m = m.filter(ImageFilter.GaussianBlur(1.2))
    rim = m.filter(ImageFilter.MaxFilter(11))
    rim_im = Image.new("RGBA", (W, H), (247, 245, 240, 0)); rim_im.putalpha(rim)
    sh = rim.filter(ImageFilter.GaussianBlur(10 * S)).point(lambda v: int(v * 0.35))
    shim = Image.new("RGBA", (W, H), (8, 14, 40, 0)); shim.putalpha(sh)
    c.alpha_composite(shim, (-int(6 * S), int(6 * S)))
    big.putalpha(m)
    c.alpha_composite(rim_im); c.alpha_composite(big)


# ---------- card pieces ----------
def round_mask(im, r_):
    m = Image.new("L", im.size, 0); ImageDraw.Draw(m).rounded_rectangle([0, 0, im.width - 1, im.height - 1], int(r_ * S), fill=255)
    a = np.minimum(np.asarray(im.split()[3]), np.asarray(m)); im.putalpha(Image.fromarray(a))
    return im


def card_framed(w, h, fill, border, bcol, seed, radius=0):
    im = framed_paper(w, h, fill, seed, border, bcol)
    return round_mask(im, radius) if radius else im


def white_round(w, h, r_, seed):
    return card_framed(w, h, (252, 252, 250), 0, (0, 0, 0), seed, r_)


def stat_card(w, h, seed, box_h=300):
    im = white_round(w, h, 42, seed)
    pan = paper_tex(int(box_h * S), int((w - 40) * S), (66, 88, 214), seed + 9, crum=0.05, fiber=3)
    pan = round_mask(rgba(pan, np.ones(pan.shape[:2])), 28)
    im.alpha_composite(pan, (int(20 * S), int(22 * S)))
    return im


def yellow_panel(w, h, seed):
    W2, H2 = int(w * S), int(h * S)
    cov = halftone(np.full((H2, W2), 0.42, np.float32), 12 * S, 45, 0.7)
    pan = mix(np.zeros((H2, W2, 3), np.float32) + np.array([247, 212, 75]), (228, 182, 40), cov)
    return rgba(grain(pan, 4, seed), np.ones((H2, W2)))


def photo_fallback(c, x, y, w, h, r_, sticker, seed, ring=None):
    """yellow halftone panel + sticker; the real photo is laid over this when there is one"""
    place(c, round_mask(yellow_panel(w, h, seed), r_) if r_ else yellow_panel(w, h, seed), x, y, shadow=None)
    sw, sh_ = sticker.size
    sc = min(w * S * 0.62 / sw, h * S * 0.78 / sh_)
    st = sticker.resize((int(sw * sc), int(sh_ * sc)), Image.LANCZOS)
    place(c, st, x + (w - st.width / S) / 2, y + (h - st.height / S) / 2, shadow=(4, 8, 8, 0.35))
    if ring:
        rim = Image.new("RGBA", (int(w * S), int(h * S)), (0, 0, 0, 0))
        ImageDraw.Draw(rim).rounded_rectangle([0, 0, rim.width - 1, rim.height - 1], int(r_ * S), outline=ring, width=int(5 * S))
        place(c, rim, x, y, shadow=None)


def yellow_circle(d, seed):
    s = int(d * S)
    m = Image.new("L", (s, s), 0); ImageDraw.Draw(m).ellipse([0, 0, s - 1, s - 1], fill=255)
    pap = paper_tex(s, s, (247, 214, 78), seed, crum=0.14)
    return rgba(pap, np.asarray(m.filter(ImageFilter.GaussianBlur(1)), np.float32) / 255)


def globe_sticker(w, seed):
    W2 = int(w * S)
    ys, xs = np.mgrid[0:W2, 0:W2].astype(np.float32)
    R = W2 * 0.42; cx = cy = W2 / 2
    dx, dy = (xs - cx) / R, (ys - cy) / R
    d2 = dx * dx + dy * dy
    ins = np.clip((1 - np.sqrt(d2)) * R + 0.5, 0, 1)
    z = np.sqrt(np.clip(1 - d2, 0, 1))
    lam = np.clip(-0.45 * dx - 0.6 * dy + 0.66 * z, 0, 1)
    lon = np.arctan2(dx, z + 1e-6); lat = np.arcsin(np.clip(dy, -1, 1))
    land = fbm(W2, W2, 60 * S, 4, seed)
    u = ((lon / math.pi + 1) / 2 * (W2 - 1)).astype(int); v = ((lat / math.pi + .5) * (W2 - 1)).astype(int)
    L = land[np.clip(v, 0, W2 - 1), np.clip(u, 0, W2 - 1)] > 0.55
    alb = np.where(L, 0.42, 0.9)
    grid = (np.abs(np.sin(lon * 6)) < 0.035) | (np.abs(np.sin(lat * 6)) < 0.035)
    alb = np.where(grid, 0.3, alb)
    dark = np.clip(1 - alb * (0.35 + 0.65 * lam), 0, 1)
    return sticker_from(dark * ins, ins, seed)


def magnifier_sticker(w, seed):
    W2 = int(w * S)
    dark = np.zeros((W2, W2), np.float32); alpha = np.zeros((W2, W2), np.float32)
    k = W2 / 300
    pts = rot_pts([(196 * k, 170 * k), (232 * k, 170 * k), (232 * k, 300 * k), (196 * k, 300 * k)], 214 * k, 200 * k, -45)
    shaded_poly(dark, alpha, pts, 0.3, 0.9, 45)
    shaded_ellipse(dark, alpha, [20 * k, 20 * k, 220 * k, 220 * k], 0.2, 0.85, 45)
    shaded_ellipse(dark, alpha, [42 * k, 42 * k, 198 * k, 198 * k], 0.05, 0.35, 45)
    shaded_ellipse(dark, alpha, [70 * k, 60 * k, 110 * k, 100 * k], 0.0, 0.02, 45)
    return sticker_from(dark, alpha, seed)


def qr_image(size):
    q = qrcode.QRCode(border=1, box_size=10, error_correction=qrcode.constants.ERROR_CORRECT_M)
    q.add_data(FORM_URL); q.make(fit=True)
    im = q.make_image(fill_color="black", back_color="white").convert("RGBA")
    return im.resize((int(size * S), int(size * S)), Image.NEAREST)


def speech_blocks(c, blocks):
    m = Image.new("RGBA", (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(m)
    for (x, y, w, h) in blocks:
        d.rounded_rectangle([x * S, y * S, (x + w) * S, (y + h) * S], int(30 * S), fill=(255, 255, 255, 255))
    sh = m.split()[3].filter(ImageFilter.GaussianBlur(8 * S)).point(lambda v: int(v * 0.25))
    shim = Image.new("RGBA", (W, H), (8, 14, 40, 0)); shim.putalpha(sh)
    c.alpha_composite(shim, (int(3 * S), int(6 * S)))
    c.alpha_composite(m)


def lav_card(w, h, seed):
    return card_framed(w, h, (250, 250, 248), 13, LAV, seed)


# ---------- slides ----------
LAYOUTS = {}
def save_slide(c, t, n, layout):
    os.makedirs(f"{OUT}/{t}", exist_ok=True)
    c.convert("RGB").resize((1080, 1350), Image.LANCZOS).save(f"{OUT}/{t}/{n}.jpg", quality=90)
    LAYOUTS.setdefault(t, {})[n] = layout
    print("  saved", t, n, flush=True)


def recruit(c, t):
    speech_blocks(c, [(33, 181, 792, 281), (33, 478, 742, 198)])
    place(c, arrows_drawn(170, 86, 3), 445, 712, shadow=None)
    q = qr_image(480)
    pad = Image.new("RGBA", (int(516 * S), int(516 * S)), (255, 255, 255, 255)); pad.alpha_composite(q, (int(18 * S), int(18 * S)))
    place(c, pad, 290, 808, shadow=(4, 8, 12, 0.35))
    save_slide(c, t, "recruit", {"kind": "recruit", "title": [30, 28, 1000, 130], "t1": [62, 200, 735, 245], "t2": [62, 496, 690, 165], "tag": [578, 660]})


def A_cover():
    c = to_canvas(bgA2(101))
    place(c, starburst(330, 11), -50, 40, shadow=None)
    place(c, starburst(330, 12), 790, 960, shadow=None)
    place(c, torn_paper(880, 1010, (186, 178, 163), 21, amp=16, rim=10), 112, 212, shadow=(8, 14, 18, 0.45))
    place(c, white_round(680, 600, 34, 22), 200, 512, shadow=(4, 8, 12, 0.3))
    photo_fallback(c, 222, 535, 636, 500, 14, globe_sticker(330, 5), 1, ring=(46, 79, 214, 255))
    place(c, hand_grip2(200, 274, 13), 14, 630, shadow=(5, 8, 10, 0.35))
    place(c, hand_grip2(200, 274, 14, flip=True), 866, 646, shadow=(5, 8, 10, 0.35))
    place(c, megaphone_sticker(300, 240, 7, flip=True, ang=15), 716, 66, shadow=(6, 10, 10, 0.4))
    place(c, bolts(130, 150, [[(20, 20), (62, 48), (36, 74), (96, 100)], [(16, 100), (56, 116), (34, 136), (92, 146)]], 9, width=9), 628, 118, shadow=None)
    save_slide(c, "A", "cover", {"kind": "cover", "tag": [130, 158], "title": [150, 240, 590, 210], "sub": [150, 452, 780, 54],
        "photo": [222, 535, 636, 500, 14], "credit": [200, 1050, 680, 52], "swipe": [612, 1158],
        "title_color": "#FFFFFF", "accent": "#F2D45C", "sub_color": "#FFFFFF", "shadow": "dark", "credit_color": "#2E4FD6"})


def A_bullets():
    c = to_canvas(bgA2(102))
    place(c, card_framed(965, 1085, (241, 238, 232), 30, (196, 187, 172), 31), 60, 150, shadow=(6, 10, 16, 0.4))
    place(c, megaphone_sticker(400, 320, 17, flip=True, ang=12), 668, -6, shadow=(6, 10, 10, 0.4))
    place(c, bolts(150, 190, [[(20, 30), (80, 60), (40, 100), (120, 120)], [(30, 120), (90, 140), (50, 170), (130, 186)]], 19, width=11), 612, 70, shadow=None)
    save_slide(c, "A", "bullets", {"kind": "bullets", "box": [112, 190, 862, 1010], "head_w": 540,
        "title_color": "#2E4FD6", "accent": "#F2D45C", "sub_color": "#2E4FD6", "body_color": "#2E4FD6", "body_font": "anton", "shadow": "none", "justify": True})


def stats(t, bg):
    c = to_canvas(bg)
    if t == "B":
        collage(c, 3, "right")
    cards = [[75, 75, 415, 555], [590, 75, 415, 555], [75, 700, 415, 555], [590, 700, 415, 555]]
    for i, (x, y, w, h) in enumerate(cards):
        place(c, stat_card(w, h, 40 + i), x, y, shadow=(4, 8, 12, 0.3))
    if t == "A":
        place(c, megaphone_sticker(400, 320, 27, flip=False, ang=-25), 790, -150, shadow=(6, 10, 10, 0.4))
        place(c, hand_grip2(230, 316, 28), -60, 1080, rot=-30, shadow=(6, 10, 10, 0.35))
    else:
        place(c, megaphone_sticker(300, 240, 29, flip=True, ang=-10), -40, 560, shadow=(6, 10, 10, 0.4))
    save_slide(c, t, "stats", {"kind": "stats", "cards": cards, "box_h": 300, "label_color": "#111111"})


def A_next():
    c = to_canvas(bgA2(104))
    place(c, card_framed(965, 1085, (241, 238, 232), 30, (196, 187, 172), 32), 60, 150, shadow=(6, 10, 16, 0.4))
    place(c, megaphone_sticker(470, 376, 37, flip=False, ang=-32), -40, 905, shadow=(6, 10, 10, 0.4))
    place(c, bolts(160, 230, [[(20, 40), (90, 70), (40, 110), (130, 140)], [(30, 140), (100, 165), (55, 195), (140, 224)]], 39, width=11), 318, 846, shadow=None)
    save_slide(c, "A", "next", {"kind": "next", "box": [112, 190, 862, 660], "tag": [737, 1152],
        "title_color": "#2E4FD6", "label_color": "#D9B441", "body_color": "#2E4FD6", "shadow": "none"})


def B_cover():
    c = to_canvas(bgB(201)); collage(c, 1, "right_bottom")
    place(c, framed_paper(760, 690, (236, 232, 222), 51, 18, (252, 252, 250)), 33, 396, shadow=(8, 14, 18, 0.4))
    fb = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    place(fb, card_framed(420, 540, (252, 252, 250), 0, (0, 0, 0), 52), 630, 690, shadow=None)
    photo_fallback(fb, 648, 708, 384, 504, 6, magnifier_sticker(300, 6), 2)
    fb = fb.rotate(-4, resample=Image.BICUBIC, center=((630 + 210) * S, (690 + 270) * S))
    sh = fb.split()[3].filter(ImageFilter.GaussianBlur(14 * S)).point(lambda v: int(v * 0.45))
    shim = Image.new("RGBA", (W, H), (8, 14, 40, 0)); shim.putalpha(sh)
    c.alpha_composite(shim, (int(8 * S), int(14 * S))); c.alpha_composite(fb)
    save_slide(c, "B", "cover", {"kind": "cover_b", "tag": [50, 70], "title": [40, 120, 760, 260], "kicker": [82, 428], "kicker_text": [82, 520, 545, 545],
        "photo": [648, 708, 384, 504, 6], "photo_rot": 4, "photo_frame": [630, 690, 420, 540], "credit": [630, 1250, 420, 36], "swipe": [181, 1109], "watermark": True,
        "title_color": "#FFFFFF", "accent": "#F6D44B", "shadow": "dark", "body_color": "#25327A", "credit_color": "#FFFFFF"})


def B_bullets():
    c = to_canvas(bgB(202)); collage(c, 4, "edge")
    place(c, newsprint(240, 700, 61, "Daily"), -90, 760, rot=6, shadow=(4, 8, 10, 0.35))
    place(c, torn_paper(960, 1100, (205, 194, 172), 62, amp=18, rim=12), 33, 190, shadow=(8, 14, 18, 0.45))
    place(c, megaphone_sticker(270, 216, 47, flip=True, ang=-12), 806, 8, shadow=(6, 10, 10, 0.4))
    place(c, bolts(120, 150, [[(14, 20), (60, 44), (30, 72), (90, 96)], [(20, 96), (66, 116), (40, 136), (100, 146)]], 49, width=9), 720, 70, shadow=None)
    save_slide(c, "B", "bullets", {"kind": "bullets", "tag": [50, 70], "box": [112, 240, 800, 990], "head_w": 760, "watermark": True,
        "title_color": "#FFFFFF", "accent": "#F6D44B", "body_color": "#25327A", "body_font": "archivo", "shadow": "dark", "justify": False})


def B_matters():
    c = to_canvas(bgB(204)); collage(c, 5, "edge")
    place(c, card_framed(990, 1056, (241, 238, 232), 22, (205, 196, 182), 71), 45, 181, shadow=(6, 10, 16, 0.4))
    place(c, megaphone_sticker(380, 304, 57, flip=False, ang=-35), 10, 920, shadow=(6, 10, 10, 0.4))
    place(c, bolts(220, 210, [[(20, 60), (110, 26), (80, 86), (200, 50)], [(40, 150), (130, 118), (100, 176), (210, 150)]], 19, width=12), 262, 960, shadow=None)
    save_slide(c, "B", "matters", {"kind": "bullets", "tag": [50, 70], "box": [100, 228, 890, 690], "head_w": 880, "watermark": True, "sources": True,
        "title_color": "#FFFFFF", "accent": "#F6D44B", "body_color": "#25327A", "body_font": "archivo", "shadow": "dark", "justify": False})


def C_cover():
    c = to_canvas(bgC(301))
    place(c, lav_card(998, 646, 81), 41, 110, shadow=None)
    photo_fallback(c, 96, 448, 899, 281, 24, globe_sticker(300, 8), 3)
    place(c, lav_card(385, 536, 82), 41, 784, shadow=None)
    place(c, notebook_scrap(210, 250, 93), 470, 880, rot=-10, shadow=(4, 8, 10, 0.3))
    place(c, newsprint(300, 190, 91, "Times"), 430, 1110, rot=-6, shadow=(4, 8, 10, 0.3))
    place(c, laptop_sticker(410, 324, 95), 640, 1010, shadow=(6, 10, 10, 0.4))
    place(c, bolts(260, 260, [[(250, 118), (40, 20)], [(250, 128), (10, 132)], [(250, 138), (44, 246)]], 29, width=22), 456, 742, shadow=None)
    place(c, megaphone_sticker(360, 288, 67, flip=True, ang=6), 690, 770, shadow=(6, 10, 10, 0.4))
    save_slide(c, "C", "cover", {"kind": "cover_c", "tag": [82, 52], "title": [76, 136, 930, 300],
        "photo": [96, 448, 899, 281, 24], "credit": [96, 733, 899, 22], "know": [62, 806, 343, 420], "swipe": [69, 1251],
        "title_color": "#111111", "accent": "#D9B441", "sub_color": "#111111", "shadow": "none", "credit_color": "#666666"})


def C_bullets():
    c = to_canvas(bgC(302))
    place(c, lav_card(1017, 1169, 83), 32, 110, shadow=None)
    place(c, Image.new("RGBA", (int(790 * S), int(530 * S)), (240, 205, 70, 255)), 145, 668, shadow=None)
    photo_fallback(c, 152, 675, 776, 516, 0, magnifier_sticker(300, 9), 4)
    place(c, camera_sticker(310, 252, 9), 716, 8, rot=-8, shadow=(6, 10, 10, 0.4))
    save_slide(c, "C", "bullets", {"kind": "bullets_c", "box": [88, 138, 900, 512], "head_w": 620,
        "photo": [152, 675, 776, 516, 0], "photo2": True, "credit": [152, 1198, 776, 30],
        "title_color": "#111111", "accent": "#D9B441", "body_color": "#111111", "body_font": "anton", "shadow": "none", "credit_color": "#666666"})


def C_two():
    c = to_canvas(bgC(303))
    place(c, lav_card(980, 520, 84), 50, 110, shadow=None)
    place(c, lav_card(980, 545, 85), 50, 735, shadow=None)
    photo_fallback(c, 660, 140, 340, 460, 16, globe_sticker(300, 11), 5)
    photo_fallback(c, 80, 768, 340, 480, 16, magnifier_sticker(300, 12), 6)
    save_slide(c, "C", "two", {"kind": "two", "top": [88, 140, 552, 460], "bottom": [446, 770, 556, 478],
        "top_color": "#2E4FD6", "bottom_color": "#D9B441", "body_color": "#111111"})


def C_next():
    c = to_canvas(bgC(304))
    place(c, lav_card(980, 1172, 86), 50, 110, shadow=None)
    place(c, yellow_circle(600, 5), 136, 690, shadow=None)
    place(c, clock_sticker(340, 362, 16), 266, 806, rot=-10, shadow=(6, 10, 10, 0.4))
    save_slide(c, "C", "next", {"kind": "next_c", "box": [92, 140, 900, 540],
        "title_color": "#111111", "label_color": "#D9B441", "body_color": "#111111", "shadow": "none"})


BUILD = {
    "A": {"cover": A_cover, "bullets": A_bullets, "stats": lambda: stats("A", bgA2(103)), "next": A_next},
    "B": {"cover": B_cover, "bullets": B_bullets, "stats": lambda: stats("B", bgB(203)), "matters": B_matters,
          "recruit": lambda: recruit(to_canvas(bgB(205)), "B")},
    "C": {"cover": C_cover, "bullets": C_bullets, "two": C_two, "next": C_next,
          "recruit": lambda: recruit(to_canvas(bgC(305)), "C")},
}

if __name__ == "__main__":
    # usage: python build_templates.py [A] [B:cover] ...
    which = sys.argv[1:] or ["A", "B", "C"]
    for wch in which:
        t, _, only = wch.partition(":")
        for name, fn in BUILD[t].items():
            if only and only != name: continue
            fn()
    import fcntl
    lk = open(f"{OUT}/.lock", "w"); fcntl.flock(lk, fcntl.LOCK_EX)
    p = f"{OUT}/layouts.json"
    old = json.load(open(p)) if os.path.exists(p) else {}
    for t, v in LAYOUTS.items():
        old.setdefault(t, {}).update(v)
    old["order"] = {t: list(v.keys()) for t, v in BUILD.items()}
    json.dump(old, open(p, "w"), indent=1)
    print("done")
