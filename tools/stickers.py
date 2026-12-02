"""Extra halftone cutout stickers used by the Brief templates (hands, camera,
alarm clock, laptop, notebook scrap, hand-drawn arrows)."""
from render import *


def _cap(dark, alpha, a, b, R, alb=0.78, light=(-0.45, -0.6, 0.66)):
    h, w = dark.shape
    ins, lam, spec, tt = capsule_layers(h, w, a[0], a[1], b[0], b[1], R, light)
    dk = np.clip(1 - alb * (0.38 + 0.62 * lam) - spec * 0.25, 0, 1)
    dark[:] = dark * (1 - ins) + dk * ins
    alpha[:] = np.maximum(alpha, ins)
    return ins


def _line(dark, alpha, pts, width, d, k):
    h, w = dark.shape
    m = Image.new("L", (w, h), 0)
    ImageDraw.Draw(m).line([(x * k, y * k) for x, y in pts], fill=255, width=max(1, int(width * k)), joint="curve")
    m = np.asarray(m.filter(ImageFilter.GaussianBlur(0.6)), np.float32) / 255
    dark[:] = dark * (1 - m) + d * m


def hand_sticker(w, h, seed, flip=False):
    """Hand gripping the left edge of a sign, fingers pointing right."""
    W2, H2 = int(w * S), int(h * S)
    dark = np.zeros((H2, W2), np.float32); alpha = np.zeros((H2, W2), np.float32)
    k = W2 / 220.0
    P = lambda pts: [(x * k, y * k) for x, y in pts]
    shaded_poly(dark, alpha, P([(0, 150), (70, 128), (118, 205), (96, 300), (0, 300)]), 0.3, 0.62, 30)
    shaded_poly(dark, alpha, P([(30, 70), (118, 58), (140, 120), (132, 238), (60, 250), (28, 170)]), 0.22, 0.5, 20)
    fingers = [((112, 80), (192, 76), 19), ((116, 120), (204, 120), 20), ((114, 160), (198, 166), 19), ((108, 199), (176, 210), 16)]
    for (a, b, R) in reversed(fingers):
        _cap(dark, alpha, (a[0] * k, a[1] * k), (b[0] * k, b[1] * k), R * k, alb=0.8)
    for (a, b, R) in fingers:
        mx = a[0] + (b[0] - a[0]) * 0.55; my = a[1] + (b[1] - a[1]) * 0.55
        _line(dark, alpha, [(mx - 2, my - R * 0.7), (mx + 3, my), (mx - 2, my + R * 0.7)], 2.2, 0.85, k)
        nx = b[0] - 6; ny = b[1]
        m = Image.new("L", (W2, H2), 0)
        ImageDraw.Draw(m).rounded_rectangle([(nx - 12) * k, (ny - R * 0.55) * k, (nx + 9) * k, (ny + R * 0.55) * k], int(7 * k), fill=255)
        m = np.asarray(m.filter(ImageFilter.GaussianBlur(0.8)), np.float32) / 255
        dark[:] = dark * (1 - m * 0.75) + 0.08 * m * 0.75
    _line(dark, alpha, [(70, 128), (96, 160), (104, 205)], 2.0, 0.7, k)
    if flip:
        dark = dark[:, ::-1].copy(); alpha = alpha[:, ::-1].copy()
    return sticker_from(dark, alpha, seed, outline=9)


def open_hand_sticker(w, h, seed):
    """Forearm coming in from the right, palm up, fingers pointing left."""
    W2, H2 = int(w * S), int(h * S)
    dark = np.zeros((H2, W2), np.float32); alpha = np.zeros((H2, W2), np.float32)
    k = W2 / 520.0
    P = lambda pts: [(x * k, y * k) for x, y in pts]
    shaded_poly(dark, alpha, P([(330, 92), (520, 80), (520, 180), (330, 176)]), 0.18, 0.5, 90)
    shaded_poly(dark, alpha, P([(150, 104), (345, 88), (350, 178), (170, 176)]), 0.12, 0.42, 90)
    for i, (y0, y1, ln, R) in enumerate([(112, 106, 118, 15), (132, 130, 128, 15), (151, 152, 122, 14), (168, 172, 104, 13)]):
        _cap(dark, alpha, (160 * k, y0 * k), ((160 - ln) * k, y1 * k), R * k, alb=0.82, light=(-0.2, -0.8, 0.55))
    _cap(dark, alpha, (250 * k, 96 * k), (205 * k, 50 * k), 17 * k, alb=0.8)
    _line(dark, alpha, [(185, 120), (240, 150), (300, 150)], 2.2, 0.7, k)
    return sticker_from(dark, alpha, seed, outline=9)


def camera_sticker(w, h, seed):
    W2, H2 = int(w * S), int(h * S)
    dark = np.zeros((H2, W2), np.float32); alpha = np.zeros((H2, W2), np.float32)
    k = W2 / 320.0
    P = lambda pts: [(x * k, y * k) for x, y in pts]
    shaded_poly(dark, alpha, P([(92, 40), (192, 40), (210, 76), (74, 76)]), 0.55, 0.9, 90)
    m = Image.new("L", (W2, H2), 0)
    ImageDraw.Draw(m).rounded_rectangle([18 * k, 70 * k, 302 * k, 236 * k], int(24 * k), fill=255)
    pts_body = np.asarray(m, np.float32) / 255
    ys, xs = np.mgrid[0:H2, 0:W2].astype(np.float32)
    g = 0.5 + 0.38 * (ys / H2) + 0.08 * fbm(H2, W2, 6 * S, 2, seed)
    dark[:] = dark * (1 - pts_body) + np.clip(g, 0, 1) * pts_body
    alpha[:] = np.maximum(alpha, pts_body)
    shaded_ellipse(dark, alpha, [96 * k, 72 * k, 254 * k, 230 * k], 0.12, 0.45, 45)
    shaded_ellipse(dark, alpha, [114 * k, 90 * k, 236 * k, 212 * k], 0.5, 0.75, 45)
    shaded_ellipse(dark, alpha, [128 * k, 104 * k, 222 * k, 198 * k], 0.82, 0.97, 45)
    shaded_ellipse(dark, alpha, [148 * k, 120 * k, 178 * k, 146 * k], 0.0, 0.1, 45)
    shaded_poly(dark, alpha, P([(30, 84), (76, 84), (76, 112), (30, 112)]), 0.05, 0.2, 90)
    shaded_ellipse(dark, alpha, [236 * k, 52 * k, 276 * k, 74 * k], 0.3, 0.7, 90)
    st = sticker_from(dark, alpha, seed, outline=9)
    # tint the lens ring + flash yellow like the reference
    ring = Image.new("L", (W2, H2), 0); d = ImageDraw.Draw(ring)
    d.ellipse([96 * k, 72 * k, 254 * k, 230 * k], fill=255); d.ellipse([116 * k, 92 * k, 234 * k, 210 * k], fill=0)
    d.rectangle([30 * k, 84 * k, 76 * k, 112 * k], fill=255)
    return tint(st, ring, (247, 212, 70))


def tint(st, mask_img, col):
    arr = np.asarray(st, np.float32)
    m = np.asarray(mask_img.filter(ImageFilter.GaussianBlur(1)), np.float32)[..., None] / 255
    lum = arr[..., :3].mean(axis=2, keepdims=True) / 255
    yel = np.array(col, np.float32) * (0.45 + 0.55 * lum)
    arr[..., :3] = arr[..., :3] * (1 - m) + yel * m
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGBA")


def clock_sticker(w, h, seed):
    W2, H2 = int(w * S), int(h * S)
    dark = np.zeros((H2, W2), np.float32); alpha = np.zeros((H2, W2), np.float32)
    k = W2 / 300.0
    shaded_poly(dark, alpha, [(70 * k, 262 * k), (96 * k, 250 * k), (70 * k, 300 * k), (48 * k, 300 * k)], 0.6, 0.9, 0)
    shaded_poly(dark, alpha, [(204 * k, 250 * k), (230 * k, 262 * k), (252 * k, 300 * k), (230 * k, 300 * k)], 0.6, 0.9, 0)
    shaded_ellipse(dark, alpha, [28 * k, 18 * k, 112 * k, 92 * k], 0.15, 0.75, 45)
    shaded_ellipse(dark, alpha, [188 * k, 18 * k, 272 * k, 92 * k], 0.15, 0.75, 45)
    _cap(dark, alpha, (150 * k, 20 * k), (150 * k, 52 * k), 9 * k, alb=0.6)
    shaded_ellipse(dark, alpha, [28 * k, 48 * k, 272 * k, 292 * k], 0.35, 0.85, 45)
    shaded_ellipse(dark, alpha, [50 * k, 70 * k, 250 * k, 270 * k], 0.02, 0.18, 45)
    cx, cy = 150 * k, 170 * k
    for i in range(12):
        a = i * math.pi / 6
        r0, r1 = (78 if i % 3 else 70) * k, 90 * k
        _line(dark, alpha, [((cx + r0 * math.cos(a)) / k, (cy + r0 * math.sin(a)) / k), ((cx + r1 * math.cos(a)) / k, (cy + r1 * math.sin(a)) / k)], 4 if i % 3 == 0 else 2.5, 0.9, k)
    _line(dark, alpha, [(150, 170), (112, 130)], 7, 0.95, k)
    _line(dark, alpha, [(150, 170), (205, 118)], 5, 0.95, k)
    shaded_ellipse(dark, alpha, [141 * k, 161 * k, 159 * k, 179 * k], 0.8, 0.95, 0)
    return sticker_from(dark, alpha, seed, outline=9)


def laptop_sticker(w, h, seed):
    W2, H2 = int(w * S), int(h * S)
    dark = np.zeros((H2, W2), np.float32); alpha = np.zeros((H2, W2), np.float32)
    k = W2 / 380.0
    P = lambda pts: [(x * k, y * k) for x, y in pts]
    shaded_poly(dark, alpha, P([(70, 18), (318, 4), (346, 200), (96, 222)]), 0.55, 0.85, 0)
    shaded_poly(dark, alpha, P([(86, 32), (306, 20), (330, 188), (108, 206)]), 0.05, 0.25, 0)
    shaded_poly(dark, alpha, P([(96, 222), (346, 200), (380, 262), (20, 296)]), 0.12, 0.42, 90)
    for i in range(5):
        t = i / 5
        y0 = 228 + 12 * i
        _line(dark, alpha, [(90 - 12 * i, y0 + 2), (344 + 6 * i, y0 - 18 + 2 * i)], 1.6, 0.7, k)
    for j in range(9):
        x0 = 110 + j * 26
        _line(dark, alpha, [(x0, 224), (x0 - 18, 286)], 1.4, 0.65, k)
    st = sticker_from(dark, alpha, seed, outline=9)
    scr = Image.new("L", (W2, H2), 0)
    ImageDraw.Draw(scr).polygon(P([(86, 32), (306, 20), (330, 188), (108, 206)]), fill=255)
    return tint(st, scr, (247, 212, 70))


def notebook_scrap(w, h, seed, rot=0):
    W2, H2 = int(w * S), int(h * S)
    pap = paper_tex(H2, W2, (250, 250, 247), seed, crum=0.05, fiber=3)
    im = rgba(pap, np.ones((H2, W2)))
    d = ImageDraw.Draw(im)
    for y in range(int(28 * S), H2, int(17 * S)):
        d.line([(0, y), (W2, y)], fill=(150, 175, 215, 255), width=max(1, int(1.2 * S)))
    d.line([(int(30 * S), 0), (int(30 * S), H2)], fill=(225, 120, 120, 255), width=max(1, int(1.4 * S)))
    outer, inner = torn_masks(H2, W2, seed, amp=6, rim=3)
    im.putalpha(Image.fromarray((outer * 255).astype(np.uint8)))
    return im


def arrows_drawn(w, h, seed):
    """Three hand-drawn grey outline arrows pointing down (recruit slide)."""
    r = random.Random(seed)
    W2, H2 = int(w * S), int(h * S)
    im = Image.new("RGBA", (W2, H2), (0, 0, 0, 0))
    k = W2 / 180.0
    for cx, rot in [(36, 18), (90, 0), (144, -18)]:
        pts = [(cx - 10, 4), (cx + 10, 4), (cx + 10, 44), (cx + 24, 44), (cx, 80), (cx - 24, 44), (cx - 10, 44)]
        pts = rot_pts([(x * k, y * k) for x, y in pts], cx * k, 40 * k, rot)
        layer = Image.new("RGBA", (W2, H2), (0, 0, 0, 0)); d = ImageDraw.Draw(layer)
        d.polygon(pts, fill=(236, 236, 236, 255))
        jit = [(x + r.uniform(-1, 1) * S, y + r.uniform(-1, 1) * S) for x, y in pts]
        d.line(jit + [jit[0]], fill=(55, 55, 58, 255), width=int(3.2 * S), joint="curve")
        im.alpha_composite(layer)
    return im


def skin_from(dark, alpha, seed, rim=2.5):
    """colour a shading map with skin tones (photo-cutout look, thin light edge)"""
    h, w = dark.shape
    b = np.clip(1 - dark, 0, 1)
    sh, md, hi = np.array([112, 70, 52.]), np.array([200, 146, 116.]), np.array([246, 208, 182.])
    col = np.where(b[..., None] < 0.55, sh + (md - sh) * (b[..., None] / 0.55), md + (hi - md) * ((b[..., None] - 0.55) / 0.45))
    n = fbm(h, w, 5 * S, 2, seed)
    col = col * (0.95 + 0.08 * n[..., None])
    col = grain(col, 3, seed)
    o = max(1, int(rim * S))
    big = ndi.binary_dilation(alpha > 0.5, iterations=o).astype(np.float32)
    big = np.clip(blur(big, 0.7 * S) * 1.4, 0, 1)
    edge = np.zeros((h, w, 3), np.float32) + np.array([236, 226, 214.])
    out = edge * (1 - alpha[..., None]) + col * alpha[..., None]
    return rgba(out, np.maximum(big * 0.9, alpha))


def _seg_finger(dark, alpha, pts, radii, k, alb=0.86):
    for (a, b), R in zip(zip(pts[:-1], pts[1:]), radii):
        _cap(dark, alpha, (a[0] * k, a[1] * k), (b[0] * k, b[1] * k), R * k, alb=alb, light=(-0.5, -0.65, 0.6))


def chaikin(pts, n=3):
    for _ in range(n):
        out = []
        for i in range(len(pts)):
            (x0, y0), (x1, y1) = pts[i], pts[(i + 1) % len(pts)]
            out += [(0.75 * x0 + 0.25 * x1, 0.75 * y0 + 0.25 * y1), (0.25 * x0 + 0.75 * x1, 0.25 * y0 + 0.75 * y1)]
        pts = out
    return pts


def hand_grip2(w, h, seed, flip=False):
    """skin-toned hand gripping the left edge of a sign, fingers curled over the front"""
    W2, H2 = int(w * S), int(h * S)
    dark = np.zeros((H2, W2), np.float32); alpha = np.zeros((H2, W2), np.float32)
    k = W2 / 220.0
    P = lambda pts: [(x * k, y * k) for x, y in pts]
    shaded_poly(dark, alpha, P([(-30, 190), (58, 146), (114, 196), (104, 330), (-30, 330)]), 0.28, 0.58, 20, 1.2)
    hand = chaikin([(40, 74), (86, 50), (130, 56), (152, 104), (150, 196), (126, 238), (76, 240), (40, 176)], 3)
    shaded_poly(dark, alpha, P(hand), 0.18, 0.46, 30, 1.1)
    fingers = [([(126, 78), (176, 70), (198, 92)], [18, 15]),
               ([(132, 116), (190, 112), (208, 136)], [19, 16]),
               ([(130, 154), (184, 156), (198, 176)], [18, 15]),
               ([(122, 192), (164, 198), (176, 214)], [15, 13])]
    for pts, radii in reversed(fingers):
        _seg_finger(dark, alpha, pts, radii, k)
    for pts, radii in fingers:
        jx, jy = pts[1]
        _line(dark, alpha, [(jx - 3, jy - radii[0] * 0.75), (jx + 2, jy), (jx - 3, jy + radii[0] * 0.75)], 1.8, 0.62, k)
        (ax, ay), (bx, by) = pts[1], pts[2]
        L = math.hypot(bx - ax, by - ay); ux, uy = (bx - ax) / L, (by - ay) / L
        cx, cy = bx - ux * 7, by - uy * 7
        m = Image.new("L", (W2, H2), 0)
        nail = [(cx + ux * 6 - uy * 8, cy + uy * 6 + ux * 8), (cx + ux * 6 + uy * 8, cy + uy * 6 - ux * 8),
                (cx - ux * 9 + uy * 8, cy - uy * 9 - ux * 8), (cx - ux * 9 - uy * 8, cy - uy * 9 + ux * 8)]
        ImageDraw.Draw(m).polygon([(x * k, y * k) for x, y in nail], fill=255)
        m = np.asarray(m.filter(ImageFilter.GaussianBlur(2)), np.float32) / 255
        dark[:] = dark * (1 - m * 0.6) + 0.12 * m * 0.6
    _line(dark, alpha, [(64, 136), (92, 170), (100, 214)], 1.6, 0.5, k)
    if flip:
        dark = dark[:, ::-1].copy(); alpha = alpha[:, ::-1].copy()
    return skin_from(dark, alpha, seed)
