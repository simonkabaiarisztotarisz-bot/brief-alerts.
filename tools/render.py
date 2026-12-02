import numpy as np, math, random
from PIL import Image, ImageDraw, ImageFilter, ImageFont
from scipy import ndimage as ndi

S = 2  # render scale
W, H = 1080 * S, 1350 * S
FONTDIR = "/usr/share/fonts/truetype/google-fonts/ofl/"


# ---------------- noise helpers ----------------
def fbm(h, w, base, octaves=4, seed=0, aniso=(1, 1)):
    rng = np.random.default_rng(seed)
    out = np.zeros((h, w), np.float32)
    amp, tot = 1.0, 0.0
    for o in range(octaves):
        sy = max(2, int(h / (base * aniso[0]) * 2 ** o))
        sx = max(2, int(w / (base * aniso[1]) * 2 ** o))
        small = rng.random((sy, sx)).astype(np.float32)
        im = Image.fromarray((small * 255).astype(np.uint8)).resize((w, h), Image.BICUBIC)
        out += amp * (np.asarray(im, np.float32) / 255)
        tot += amp
        amp *= 0.5
    out /= tot
    out = (out - out.min()) / (out.max() - out.min() + 1e-6)
    return out


def blur(a, r):
    return ndi.gaussian_filter(a, r)


def halftone(I, sp, ang_deg, frac=0.72, offset=(0, 0)):
    """I: 2D intensity 0..1 (dot size). returns antialiased coverage."""
    h, w = I.shape
    a = math.radians(ang_deg)
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float32)
    xs += offset[0]; ys += offset[1]
    ca, sa = math.cos(a), math.sin(a)
    u = (xs * ca + ys * sa) / sp
    v = (-xs * sa + ys * ca) / sp
    cu = np.floor(u) + 0.5
    cv = np.floor(v) + 0.5
    xc = (cu * ca - cv * sa) * sp - offset[0]
    yc = (cu * sa + cv * ca) * sp - offset[1]
    xi = np.clip(xc.astype(np.int32), 0, w - 1)
    yi = np.clip(yc.astype(np.int32), 0, h - 1)
    Ic = I[yi, xi]
    r = np.sqrt(np.clip(Ic, 0, 1)) * sp * frac
    d = sp * np.sqrt((u - cu) ** 2 + (v - cv) ** 2)
    return np.clip(r - d + 0.5, 0, 1)


def mix(base, col, a):
    """base HxWx3 float, col rgb tuple or array, a HxW"""
    col = np.asarray(col, np.float32)
    return base * (1 - a[..., None]) + col * a[..., None]


def grain(img, amt, seed):
    rng = np.random.default_rng(seed)
    n = rng.normal(0, amt, img.shape[:2]).astype(np.float32)
    return img + n[..., None]


# ---------------- backgrounds ----------------
def bgA(seed):
    r = random.Random(seed)
    base = np.zeros((H, W, 3), np.float32) + np.array([50, 79, 217], np.float32)
    m = Image.new("L", (W, H), 0)
    d = ImageDraw.Draw(m)
    for i in range(12):
        x1, y1 = r.randint(-300, W), r.randint(-200, H + 200)
        pts = [(x1, y1)]
        ang = r.uniform(-0.8, -0.3)
        for k in range(r.randint(2, 4)):
            L = r.randint(250, 600) * S / 1.4
            x1 += L * math.cos(ang); y1 += L * math.sin(ang)
            pts.append((x1, y1))
            ang = -ang + r.uniform(-0.4, 0.4) if r.random() < 0.6 else ang
        d.line(pts, fill=255, width=int(r.randint(160, 300) * S / 1.2), joint="curve")
    M = np.asarray(m, np.float32) / 255
    M = blur(M, 28 * S)
    dry = fbm(H, W, 220, 4, seed + 1)
    streak = fbm(H, W, 60, 3, seed + 2, aniso=(0.25, 3))
    I = M * (0.55 + 0.9 * dry) * (0.6 + 0.6 * streak)
    I = np.clip((I - 0.34) * 1.7, 0, 1)
    cov = halftone(I, 17 * S, 45, 0.74)
    img = mix(base, (130, 153, 238), cov * 0.92)
    # second, finer & fainter halftone layer offset (like a double print)
    I2 = np.clip((blur(M, 40 * S) * fbm(H, W, 300, 3, seed + 3) - 0.18) * 1.6, 0, 1)
    cov2 = halftone(I2, 17 * S, 45, 0.5, offset=(8 * S, 8 * S))
    img = mix(img, (112, 136, 233), cov2 * 0.55)
    # mottled ink density
    mot = fbm(H, W, 500, 3, seed + 4)
    img = img * (0.94 + 0.1 * mot[..., None])
    img = grain(img, 5, seed)
    return img


def star_poly(cx, cy, R, rot, n=5, inner=0.42):
    pts = []
    for i in range(n * 2):
        a = math.radians(rot) - math.pi / 2 + i * math.pi / n
        rr = R if i % 2 == 0 else R * inner
        pts.append((cx + rr * math.cos(a), cy + rr * math.sin(a)))
    return pts


def bgB(seed):
    r = random.Random(seed)
    img = np.zeros((H, W, 3), np.float32) + np.array([52, 86, 203], np.float32)
    # stars (slightly lighter)
    m = Image.new("L", (W, H), 0); d = ImageDraw.Draw(m)
    for _ in range(7):
        d.polygon(star_poly(r.randint(0, W), r.randint(0, H), r.randint(70, 130) * S, r.randint(0, 70)), fill=255)
    img = mix(img, (66, 101, 216), np.asarray(m, np.float32) / 255)
    # circle grid
    m = Image.new("L", (W, H), 0); d = ImageDraw.Draw(m)
    for (cx0, cy0, ni, nj) in [(790, -20, 6, 9), (-30, 960, 4, 8)]:
        for i in range(ni):
            for j in range(nj):
                cx, cy = (cx0 + i * 62) * S, (cy0 + j * 62) * S
                d.ellipse([cx - 27 * S, cy - 27 * S, cx + 27 * S, cy + 27 * S], fill=255)
    img = mix(img, (92, 120, 223), np.asarray(m, np.float32) / 255)
    # big light diagonal bands + chevrons with fine dot screen
    m = Image.new("L", (W, H), 0); d = ImageDraw.Draw(m)
    for _ in range(5):
        cx, cy = r.randint(-100, W + 100), r.randint(-100, H + 100)
        L, wd = r.randint(900, 1500) * S, r.randint(200, 320) * S
        a = math.radians(r.choice([-38, -42, 48, 52]))
        dx, dy = math.cos(a) * L / 2, math.sin(a) * L / 2
        nx, ny = -math.sin(a) * wd / 2, math.cos(a) * wd / 2
        d.polygon([(cx - dx - nx, cy - dy - ny), (cx + dx - nx, cy + dy - ny), (cx + dx + nx, cy + dy + ny), (cx - dx + nx, cy - dy + ny)], fill=255)
    for _ in range(3):
        cx, cy = r.randint(0, W), r.randint(0, H); sc = r.uniform(2.4, 3.6) * S
        a = math.radians(r.choice([-30, 20, 60]))
        pts = [(0, 0), (90, 70), (0, 140), (-55, 140), (35, 70), (-55, 0)]
        rp = [(cx + (px * math.cos(a) - py * math.sin(a)) * sc, cy + (px * math.sin(a) + py * math.cos(a)) * sc) for px, py in pts]
        d.polygon(rp, fill=255)
    band = np.asarray(m, np.float32) / 255
    img = mix(img, (122, 143, 222), band)
    fine = halftone(np.full((H, W), 0.35, np.float32), 6 * S, 30, 0.75)
    img = mix(img, (90, 112, 205), fine * band * 0.6)
    # overall coarse print screen
    fine2 = halftone(np.full((H, W), 0.18, np.float32), 5 * S, 15, 0.7)
    img = mix(img, (30, 55, 170), fine2 * 0.25)
    mot = fbm(H, W, 400, 3, seed + 9)
    img = img * (0.92 + 0.12 * mot[..., None])
    img = grain(img, 6, seed)
    return img


# ---------------- paper ----------------
def crumple(h, w, seed, folds=55, strength=1.0):
    rng = np.random.default_rng(seed)
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float32)
    hgt = np.zeros((h, w), np.float32)
    for i in range(folds):
        px, py = rng.uniform(0, w), rng.uniform(0, h)
        th = rng.uniform(0, math.pi)
        nx, ny = math.cos(th), math.sin(th)
        dist = (xs - px) * nx + (ys - py) * ny
        L = rng.uniform(80, 360) * S
        sgn = rng.choice([-1, 1])
        hgt += sgn * rng.uniform(0.3, 1.0) * np.minimum(np.abs(dist), L)
    hgt += fbm(h, w, 30 * S, 4, seed + 7) * 60 * S
    gy, gx = np.gradient(blur(hgt, 1.2 * S))
    lx, ly, lz = -0.55, -0.65, 0.5
    nz = 1.0 / np.sqrt(gx ** 2 + gy ** 2 + 1)
    shade = (-gx * lx - gy * ly + lz) * nz
    shade = (shade - np.percentile(shade, 2)) / (np.percentile(shade, 98) - np.percentile(shade, 2) + 1e-6)
    return np.clip(shade, 0, 1) * strength


def paper_tex(h, w, color, seed, crum=0.075, fiber=5):
    sh = crumple(h, w, seed)
    img = np.zeros((h, w, 3), np.float32) + np.array(color, np.float32)
    img = img * (1 - crum + crum * 1.15 * sh[..., None])
    blot = fbm(h, w, 160 * S, 3, seed + 3)
    img = img * (0.96 + 0.06 * blot[..., None])
    img = grain(img, fiber, seed + 5)
    return img


def edge_profile(n, amp, seed):
    rng = np.random.default_rng(seed)
    x = np.arange(n, dtype=np.float32)
    p = np.zeros(n, np.float32)
    for period, a in [(400 * S, 1.0), (120 * S, 0.6), (35 * S, 0.45), (9 * S, 0.3), (3 * S, 0.15)]:
        k = max(2, int(n / period) + 2)
        pts = rng.random(k)
        p += a * np.interp(x, np.linspace(0, n, k), pts)
    p = (p - p.min()) / (p.max() - p.min() + 1e-6)
    return p * amp


def torn_masks(h, w, seed, amp=14, rim=10):
    """returns outer alpha (white rim) and inner alpha (paper)"""
    amp *= S; rim *= S
    def poly(extra, sd):
        pts = []
        top = edge_profile(w, amp, sd) + extra(w, sd + 10)
        right = edge_profile(h, amp * 0.7, sd + 1) + extra(h, sd + 11)
        bot = edge_profile(w, amp, sd + 2) + extra(w, sd + 12)
        left = edge_profile(h, amp * 0.7, sd + 3) + extra(h, sd + 13)
        step = 2
        for x in range(0, w, step): pts.append((x, top[x]))
        for y in range(0, h, step): pts.append((w - 1 - right[y], y))
        for x in range(w - 1, -1, -step): pts.append((x, h - 1 - bot[x]))
        for y in range(h - 1, -1, -step): pts.append((left[y], y))
        m = Image.new("L", (w, h), 0); ImageDraw.Draw(m).polygon(pts, fill=255)
        return np.asarray(m.filter(ImageFilter.GaussianBlur(0.7)), np.float32) / 255
    outer = poly(lambda n, sd: 0, seed)
    inner = poly(lambda n, sd: edge_profile(n, rim, sd + 50) + 2 * S, seed)
    return outer, inner


def torn_paper(w, h, color, seed, amp=14, rim=10):
    w, h = int(w * S), int(h * S)
    outer, inner = torn_masks(h, w, seed, amp, rim)
    pap = paper_tex(h, w, color, seed)
    rimc = paper_tex(h, w, (247, 245, 240), seed + 1, crum=0.08, fiber=10)
    # fibrous rim: speckle
    fib = fbm(h, w, 3 * S, 2, seed + 4)
    rim_a = np.clip(outer - inner, 0, 1) * (0.75 + 0.25 * fib)
    img = mix(pap * inner[..., None], rimc, rim_a)  # paper where inner, rim elsewhere
    img = np.where(inner[..., None] > 0, pap * inner[..., None] + rimc * (1 - inner[..., None]), rimc)
    alpha = np.clip(outer, 0, 1)
    return rgba(img, alpha)


def framed_paper(w, h, color, seed, border, bcolor, radius=0):
    w, h = int(w * S), int(h * S); b = int(border * S)
    pap = paper_tex(h, w, color, seed)
    img = pap.copy()
    if b:
        bc = paper_tex(h, w, bcolor, seed + 2, crum=0.1, fiber=4)
        m = np.ones((h, w), np.float32); m[b:-b, b:-b] = 0
        img = mix(img, (0, 0, 0), np.zeros((h, w), np.float32))
        img = img * (1 - m[..., None]) + bc * m[..., None]
    return rgba(img, np.ones((h, w), np.float32))


def rgba(img, alpha):
    a = np.clip(alpha, 0, 1)
    out = np.dstack([np.clip(img, 0, 255), a * 255]).astype(np.uint8)
    return Image.fromarray(out, "RGBA")


# ---------------- compositing ----------------
def place(canvas, im, x, y, rot=0, shadow=(10, 18, 22, 0.45)):
    """canvas: PIL RGBA; x,y = 1x coords of the unrotated top-left; rotation about center"""
    if rot:
        cx, cy = x * S + im.width / 2, y * S + im.height / 2
        im = im.rotate(-rot, resample=Image.BICUBIC, expand=True)
        px, py = int(cx - im.width / 2), int(cy - im.height / 2)
    else:
        px, py = int(x * S), int(y * S)
    if shadow:
        dx, dy, br, op = shadow
        a = im.split()[3]
        pad = int(br * S * 3)
        sh = Image.new("L", (im.width + pad * 2, im.height + pad * 2), 0)
        sh.paste(a, (pad, pad))
        sh = sh.filter(ImageFilter.GaussianBlur(br * S)).point(lambda v: int(v * op))
        blk = Image.new("RGBA", sh.size, (8, 14, 40, 0)); blk.putalpha(sh)
        canvas.alpha_composite(blk, (px - pad + int(dx * S), py - pad + int(dy * S)))
    canvas.alpha_composite(im, (px, py))


# ---------------- crayon starburst / bolts ----------------
def crayon_fill(mask, color, seed, streak_col=None):
    h, w = mask.shape
    n = fbm(h, w, 25 * S, 3, seed)
    soft = blur(mask, 2.5 * S)
    m = np.clip((soft + (n - 0.5) * 0.55 - 0.5) * 8 + 0.5, 0, 1)
    st = fbm(h, w, 14 * S, 2, seed + 1, aniso=(0.15, 4))
    holes = np.clip((st - 0.78) * 6, 0, 1)
    a = m * (1 - holes * 0.85)
    img = np.zeros((h, w, 3), np.float32) + np.array(color, np.float32)
    if streak_col:
        st2 = fbm(h, w, 10 * S, 2, seed + 2, aniso=(0.12, 5))
        img = mix(img, streak_col, np.clip((st2 - 0.55) * 3, 0, 1) * 0.8)
    img = grain(img, 5, seed)
    return rgba(img, a)


def starburst(size, seed, n=17):
    r = random.Random(seed)
    s = int(size * S)
    pts = []
    for i in range(n * 2):
        a = i * math.pi / n + r.uniform(-0.06, 0.06)
        rad = (r.uniform(0.6, 1.0) if i % 2 == 0 else r.uniform(0.27, 0.38)) * s / 2 * 0.95
        pts.append((s / 2 + rad * math.cos(a), s / 2 + rad * math.sin(a)))
    m = Image.new("L", (s, s), 0); ImageDraw.Draw(m).polygon(pts, fill=255)
    return crayon_fill(np.asarray(m, np.float32) / 255, (247, 214, 78), seed, (235, 193, 52))


def bolts(w, h, lines, seed, width=13):
    s = Image.new("L", (int(w * S), int(h * S)), 0); d = ImageDraw.Draw(s)
    for pl in lines:
        d.line([(x * S, y * S) for x, y in pl], fill=255, width=int(width * S), joint="curve")
    return crayon_fill(np.asarray(s, np.float32) / 255, (247, 214, 78), seed, (235, 193, 52))


# ---------------- halftone stickers ----------------
def sticker_from(dark, alpha, seed, sp=4.5, outline=11):
    """dark: 0..1 darkness map, alpha mask; returns RGBA sticker with white border"""
    h, w = dark.shape
    cov = halftone(np.clip(dark, 0, 1), sp * S, 45, 0.78)
    paperc = np.zeros((h, w, 3), np.float32) + np.array([238, 237, 233], np.float32)
    img = mix(paperc, (18, 18, 20), cov)
    img = mix(img, (120, 120, 120), np.clip(dark - 0.85, 0, 1) * 0)  # keep
    o = int(outline * S)
    big = ndi.binary_dilation(alpha > 0.5, iterations=o).astype(np.float32)
    big = np.clip(blur(big, 0.8 * S) * 1.6, 0, 1)
    # rough the white outline slightly
    n = fbm(h, w, 8 * S, 2, seed)
    big = np.clip(big * (0.9 + 0.2 * n) * 1.2, 0, 1)
    white = np.zeros((h, w, 3), np.float32) + 250
    out = mix(white, (0, 0, 0), np.zeros((h, w), np.float32))
    out = out * (1 - alpha[..., None]) + img * alpha[..., None]
    out = grain(out, 4, seed)
    return rgba(out, np.maximum(big, alpha))


def capsule_layers(h, w, ax, ay, bx, by, R, light=(-0.45, -0.6, 0.66)):
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float32)
    vx, vy = bx - ax, by - ay
    L2 = vx * vx + vy * vy
    t = np.clip(((xs - ax) * vx + (ys - ay) * vy) / L2, 0, 1)
    px, py = ax + t * vx, ay + t * vy
    dx, dy = xs - px, ys - py
    d = np.sqrt(dx * dx + dy * dy)
    inside = np.clip(R - d + 0.5, 0, 1)
    z = np.sqrt(np.clip(R * R - d * d, 0, None))
    nx, ny, nz = dx / R, dy / R, z / R
    lx, ly, lz = light
    ln = math.sqrt(lx * lx + ly * ly + lz * lz); lx, ly, lz = lx / ln, ly / ln, lz / ln
    lam = np.clip(nx * lx + ny * ly + nz * lz, 0, 1)
    spec = np.clip(lam, 0, 1) ** 40
    tt = ((xs - ax) * vx + (ys - ay) * vy) / L2
    return inside, lam, spec, tt


def pill_sticker(w, h, caps, seed):
    """caps: list of (ax,ay,bx,by,R) in 1x local coords"""
    W2, H2 = int(w * S), int(h * S)
    dark = np.zeros((H2, W2), np.float32); alpha = np.zeros((H2, W2), np.float32)
    for (ax, ay, bx, by, R) in caps:
        ins, lam, spec, tt = capsule_layers(H2, W2, ax * S, ay * S, bx * S, by * S, R * S)
        alb = np.where(tt < 0.5, 0.28, 0.92)
        bright = alb * (0.5 + 0.5 * lam) + spec * 0.9
        seam = np.clip(1 - np.abs(tt - 0.5) * 120, 0, 1) * 0.6
        dk = np.clip(1 - bright + seam, 0, 1)
        dark = dark * (1 - ins) + dk * ins
        alpha = np.maximum(alpha, ins)
    return sticker_from(dark, alpha, seed)


def shaded_poly(dark, alpha, pts, d0, d1, axis_ang, ss=1.0):
    """fill polygon with linear gradient darkness from d0 to d1 across axis"""
    h, w = dark.shape
    m = Image.new("L", (w, h), 0); ImageDraw.Draw(m).polygon(pts, fill=255)
    m = np.asarray(m.filter(ImageFilter.GaussianBlur(0.6)), np.float32) / 255
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float32)
    a = math.radians(axis_ang)
    proj = xs * math.cos(a) + ys * math.sin(a)
    sel = m > 0.5
    if sel.any():
        lo, hi = proj[sel].min(), proj[sel].max()
        t = np.clip((proj - lo) / (hi - lo + 1e-6), 0, 1) ** ss
    else:
        t = proj * 0
    g = d0 + (d1 - d0) * t
    dark[:] = dark * (1 - m) + g * m
    alpha[:] = np.maximum(alpha, m)


def shaded_ellipse(dark, alpha, box, d0, d1, axis_ang):
    h, w = dark.shape
    m = Image.new("L", (w, h), 0); ImageDraw.Draw(m).ellipse(box, fill=255)
    m = np.asarray(m.filter(ImageFilter.GaussianBlur(0.6)), np.float32) / 255
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float32)
    a = math.radians(axis_ang)
    proj = xs * math.cos(a) + ys * math.sin(a)
    sel = m > 0.5
    lo, hi = proj[sel].min(), proj[sel].max()
    t = np.clip((proj - lo) / (hi - lo + 1e-6), 0, 1)
    g = d0 + (d1 - d0) * t
    dark[:] = dark * (1 - m) + g * m
    alpha[:] = np.maximum(alpha, m)


def rot_pts(pts, cx, cy, ang):
    a = math.radians(ang); c, s = math.cos(a), math.sin(a)
    return [(cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c) for x, y in pts]


def megaphone_sticker(w, h, seed, flip=False, ang=-18):
    W2, H2 = int(w * S), int(h * S)
    dark = np.zeros((H2, W2), np.float32); alpha = np.zeros((H2, W2), np.float32)
    k = W2 / 420.0
    cx, cy = 210 * k, 160 * k
    def P(pts): return rot_pts([(x * k, y * k) for x, y in pts], cx, cy, ang)
    # handle
    shaded_poly(dark, alpha, P([(170, 190), (215, 190), (225, 290), (180, 292)]), 0.35, 0.8, ang)
    # back cap
    shaded_poly(dark, alpha, P([(40, 112), (122, 104), (122, 200), (40, 192)]), 0.25, 0.75, ang + 90)
    # cone with ribs
    shaded_poly(dark, alpha, P([(118, 104), (330, 30), (330, 290), (118, 200)]), 0.08, 0.62, ang + 90, 1.3)
    for i, xx in enumerate([170, 230, 285]):
        f = (xx - 118) / 212
        y0 = 104 - 74 * f; y1 = 200 + 90 * f
        shaded_poly(dark, alpha, P([(xx - 4, y0 + 2), (xx + 4, y0), (xx + 4, y1), (xx - 4, y1 - 2)]), 0.45, 0.85, ang + 90)
    # bell rim
    rim = P([(330, 160)])[0]
    rx, ry = 40 * k, 132 * k
    m = Image.new("L", (W2, H2), 0); d = ImageDraw.Draw(m)
    # rotated ellipse via polygon
    pts = []
    for t in np.linspace(0, 2 * math.pi, 120):
        ex, ey = rx * math.cos(t), ry * math.sin(t)
        a = math.radians(ang)
        pts.append((rim[0] + ex * math.cos(a) - ey * math.sin(a), rim[1] + ex * math.sin(a) + ey * math.cos(a)))
    shaded_poly(dark, alpha, pts, 0.2, 0.7, ang + 90)
    pts2 = []
    for t in np.linspace(0, 2 * math.pi, 120):
        ex, ey = rx * 0.62 * math.cos(t) + 6 * k, ry * 0.82 * math.sin(t)
        a = math.radians(ang)
        pts2.append((rim[0] + ex * math.cos(a) - ey * math.sin(a), rim[1] + ex * math.sin(a) + ey * math.cos(a)))
    shaded_poly(dark, alpha, pts2, 0.95, 0.65, ang)
    if flip:
        dark = dark[:, ::-1].copy(); alpha = alpha[:, ::-1].copy()
    return sticker_from(dark, alpha, seed)


def microscope_sticker(w, h, seed):
    W2, H2 = int(w * S), int(h * S)
    dark = np.zeros((H2, W2), np.float32); alpha = np.zeros((H2, W2), np.float32)
    k = W2 / 300.0
    def P(pts): return [(x * k, y * k) for x, y in pts]
    # base
    shaded_poly(dark, alpha, P([(30, 352), (270, 352), (276, 394), (24, 394)]), 0.55, 0.95, 90)
    # arm (curved) approximated by polygon
    arm = [(186, 360), (232, 360), (232, 220), (222, 160), (190, 110), (150, 84), (128, 118), (168, 148), (186, 200)]
    shaded_poly(dark, alpha, P(arm), 0.2, 0.75, 0)
    # stage
    shaded_poly(dark, alpha, P([(60, 262), (236, 262), (236, 290), (60, 290)]), 0.6, 0.9, 90)
    # tube (rotated)
    tube = rot_pts(P([(92, 50), (154, 50), (154, 240), (92, 240)]), 123 * k, 145 * k, -24)
    shaded_poly(dark, alpha, tube, 0.1, 0.6, -24)
    eye = rot_pts(P([(100, 8), (146, 8), (146, 60), (100, 60)]), 123 * k, 145 * k, -24)
    shaded_poly(dark, alpha, eye, 0.5, 0.95, -24)
    obj = rot_pts(P([(108, 236), (138, 236), (138, 280), (108, 280)]), 123 * k, 145 * k, -24)
    shaded_poly(dark, alpha, obj, 0.45, 0.9, -24)
    # knob
    shaded_ellipse(dark, alpha, [196 * k, 196 * k, 252 * k, 252 * k], 0.15, 0.85, 45)
    return sticker_from(dark, alpha, seed)


def tubes_sticker(w, h, seed):
    W2, H2 = int(w * S), int(h * S)
    dark = np.zeros((H2, W2), np.float32); alpha = np.zeros((H2, W2), np.float32)
    k = W2 / 360.0
    for (x0, rot) in [(70, -14), (210, 12)]:
        cx, cy = (x0 + 40) * k, 230 * k
        def P(pts): return rot_pts([((x0 + x) * k, (40 + y) * k) for x, y in pts], cx, cy, rot)
        body = [(0, 30), (80, 30), (80, 270)] + [(40 + 40 * math.cos(t), 270 + 40 * math.sin(t)) for t in np.linspace(0, math.pi, 20)] + [(0, 270)]
        shaded_poly(dark, alpha, P(body), 0.05, 0.4, rot, 0.6)
        liq = [(0, 150), (80, 150), (80, 270)] + [(40 + 40 * math.cos(t), 270 + 40 * math.sin(t)) for t in np.linspace(0, math.pi, 20)] + [(0, 270)]
        shaded_poly(dark, alpha, P(liq), 0.45, 0.85, rot)
        shaded_poly(dark, alpha, P([(-10, 0), (90, 0), (90, 40), (-10, 40)]), 0.6, 0.95, rot + 90)
        hl = [(14, 60), (24, 60), (24, 250), (14, 250)]
        shaded_poly(dark, alpha, P(hl), 0.0, 0.05, rot)
    return sticker_from(dark, alpha, seed)


# ---------------- newsprint ----------------
WORDS = ("the of and to in a was for on that with as by at from his her said new city council week after state "
         "would year two people will more than about this which their been were they have who also report officials "
         "local market price river street school board water morning night public season team record final plan "
         "history program center news national office village county support election weather road hall bridge").split()


def newsprint(w, h, seed, masthead="Daily", cols=None):
    r = random.Random(seed)
    W2, H2 = int(w * S), int(h * S)
    base = Image.new("RGB", (W2, H2), (238, 233, 222))
    d = ImageDraw.Draw(base)
    fb = ImageFont.truetype(FONTDIR + "crimsontext/CrimsonText-Bold.ttf", int(54 * S))
    fi = ImageFont.truetype(FONTDIR + "crimsontext/CrimsonText-Italic.ttf", int(54 * S))
    fs = ImageFont.truetype(FONTDIR + "crimsontext/CrimsonText-Regular.ttf", int(10.5 * S))
    fh = ImageFont.truetype(FONTDIR + "crimsontext/CrimsonText-Bold.ttf", int(22 * S))
    d.text((12 * S, 2 * S), masthead, font=fi, fill=(20, 20, 20))
    d.rectangle([10 * S, 70 * S, W2 - 10 * S, 72 * S], fill=(30, 30, 30))
    cols = cols or max(2, int(w / 120))
    cw = (W2 - 20 * S) / cols
    for c in range(cols):
        x = 12 * S + c * cw; y = 82 * S
        while y < H2:
            roll = r.random()
            if roll < 0.06:
                d.text((x, y), f"{r.choice(WORDS).title()} {r.choice(WORDS)}", font=fh, fill=(15, 15, 15)); y += 30 * S
            elif roll < 0.09:
                ph = int(r.randint(60, 120) * S)
                blk = Image.fromarray((np.clip(fbm(ph, int(cw - 10 * S), 25 * S, 3, r.randint(0, 999)) * 255, 0, 255)).astype(np.uint8))
                cov = halftone(1 - np.asarray(blk, np.float32) / 255 * 0.9, 3 * S, 45, 0.8)
                arr = np.asarray(base, np.float32)
                sub = arr[int(y):int(y) + ph, int(x):int(x) + blk.width]
                sub[:] = mix(sub, (20, 20, 20), cov[:sub.shape[0], :sub.shape[1]])
                base = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8)); d = ImageDraw.Draw(base)
                y += ph + 8 * S
            else:
                line = " ".join(r.choice(WORDS) for _ in range(14))
                while d.textlength(line, font=fs) > cw - 10 * S:
                    line = line.rsplit(" ", 1)[0]
                d.text((x, y), line, font=fs, fill=(45, 43, 40)); y += 12.5 * S
        if c < cols - 1:
            d.line([(x + cw - 5 * S, 80 * S), (x + cw - 5 * S, H2)], fill=(80, 80, 80), width=1)
    arr = np.asarray(base, np.float32)
    sh = crumple(H2, W2, seed, folds=35)
    arr = arr * (0.86 + 0.2 * sh[..., None])
    arr = grain(arr, 6, seed)
    outer, inner = torn_masks(H2, W2, seed, amp=22, rim=8)
    rimc = np.zeros_like(arr) + 246
    img = arr * inner[..., None] + rimc * (1 - inner[..., None])
    return rgba(img, outer)


def to_canvas(img):
    return Image.fromarray(np.clip(img, 0, 255).astype(np.uint8), "RGB").convert("RGBA")


def rounded_rect(w, h, r, color, border=0, bcolor=None):
    im = Image.new("RGBA", (int(w * S), int(h * S)), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    if border:
        d.rounded_rectangle([0, 0, im.width - 1, im.height - 1], int(r * S), fill=bcolor)
        b = int(border * S)
        d.rounded_rectangle([b, b, im.width - 1 - b, im.height - 1 - b], int((r - border) * S), fill=color)
    else:
        d.rounded_rectangle([0, 0, im.width - 1, im.height - 1], int(r * S), fill=color)
    return im


def save(c, name):
    c.convert("RGB").save(f"/home/claude/assets/{name}.jpg", quality=88, optimize=True)
