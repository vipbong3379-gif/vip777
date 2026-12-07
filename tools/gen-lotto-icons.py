#!/usr/bin/env python3
# tools/gen-lotto-icons.py
# 「AI 로또복권 번호 발급기」 스마트폰 설치(PWA) 전용 아이콘.
#   🍀🐸 황금 두꺼비 얼굴 + 네잎클로버 + 6/45 로또 볼 — 1:1, 여백 없이 꽉 찬 구성
#   python3 tools/gen-lotto-icons.py
#   → www/lotto/icon-192.png · icon-512.png · icon-192-maskable.png · icon-512-maskable.png
#   → downloads/ai-lotto-icon.png (미리보기용 512)
#
# 좌표는 모두 캔버스 폭(W)에 대한 비율(0~1)로 잡아 192·512 어느 크기에서도 같은 그림이 나온다.
# S 배율로 크게 그린 뒤 LANCZOS 로 줄여 가장자리를 매끈하게 만든다.
import math
import os

from PIL import Image, ImageDraw, ImageFilter, ImageFont

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_WWW = os.path.join(REPO, 'www', 'lotto')
OUT_DL = os.path.join(os.path.dirname(REPO), 'downloads')

S = 4  # 슈퍼샘플 배율
FONT_BOLD = '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf'

BG_TOP = (19, 52, 36)
BG_BOTTOM = (4, 12, 9)
GOLD_DARK = (176, 106, 10)
GOLD = (247, 190, 68)
GOLD_LIGHT = (255, 226, 140)
CREAM = (255, 247, 224)
CREAM_SHADE = (238, 208, 150)
INK = (96, 56, 8)


def mix(c1, c2, t):
    return tuple(int(round(c1[i] + (c2[i] - c1[i]) * t)) for i in range(len(c1)))


def rgba(c, a=255):
    return (c[0], c[1], c[2], a)


# ── 배경 ──────────────────────────────────────────────────────────────
def background(W):
    img = Image.new('RGBA', (W, W), rgba(BG_TOP))
    d = ImageDraw.Draw(img)
    for y in range(W):
        t = y / max(1, W - 1)
        d.line([(0, y), (W, y)], fill=rgba(mix(BG_TOP, BG_BOTTOM, t ** 0.85)))
    # 가운데 황금빛 번짐 (두꺼비 뒤 후광)
    glow = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    cx, cy, R = W * 0.5, W * 0.47, W * 0.52
    for i in range(64, 0, -1):
        t = i / 64
        gd.ellipse([cx - R * t, cy - R * t, cx + R * t, cy + R * t],
                   fill=(255, 196, 84, int(30 * (1 - t) ** 2.0) + 2))
    img.alpha_composite(glow.filter(ImageFilter.GaussianBlur(W * 0.03)))
    # 은은한 별
    star = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    sd = ImageDraw.Draw(star)
    for k, (sx, sy, sr, a) in enumerate([
        (0.14, 0.16, 0.010, 120), (0.86, 0.40, 0.008, 100), (0.78, 0.72, 0.007, 90),
        (0.10, 0.62, 0.006, 80), (0.62, 0.09, 0.006, 70), (0.28, 0.86, 0.006, 70),
    ]):
        sd.ellipse([W * sx - W * sr, W * sy - W * sr, W * sx + W * sr, W * sy + W * sr],
                   fill=(255, 248, 214, a))
    img.alpha_composite(star)
    return img


# ── 도형 도우미 ────────────────────────────────────────────────────────
def sparkle(img, x, y, r, color=(255, 244, 200), alpha=230):
    d = ImageDraw.Draw(img)
    d.polygon([
        (x, y - r), (x + r * 0.24, y - r * 0.24), (x + r, y),
        (x + r * 0.24, y + r * 0.24), (x, y + r),
        (x - r * 0.24, y + r * 0.24), (x - r, y),
        (x - r * 0.24, y - r * 0.24),
    ], fill=rgba(color, alpha))


def clover(img, cx, cy, r, rot=0.0):
    """네잎클로버 — r 은 잎 하나의 길이."""
    W = img.width
    L = int(r * 1.25)          # 잎 길이(px)
    Wd = int(r * 0.86)         # 잎 폭(px)
    pad = int(L * 0.9)
    tile = Image.new('RGBA', (L * 2 + pad, L * 2 + pad), (0, 0, 0, 0))
    # 잎 하나: 위는 연한 초록, 아래는 진한 초록 그라데이션 타원 + 끝 홈
    leaf = Image.new('RGBA', (Wd, L), (0, 0, 0, 0))
    ld = ImageDraw.Draw(leaf)
    for i in range(L):
        t = i / max(1, L - 1)
        ld.line([(0, i), (Wd, i)], fill=rgba(mix((118, 238, 160), (22, 128, 74), t ** 0.7)))
    mask = Image.new('L', (Wd, L), 0)
    ImageDraw.Draw(mask).ellipse([0, 0, Wd - 1, L - 1], fill=255)
    leaf.putalpha(mask)
    # 잎맥
    ImageDraw.Draw(leaf).line([(Wd / 2, L * 0.25), (Wd / 2, L * 0.92)],
                              fill=(226, 255, 236, 110), width=max(1, int(Wd * 0.07)))
    ox, oy = tile.width / 2, tile.height / 2
    for ang in (45, 135, 225, 315):
        a = math.radians(ang + rot)
        dist = L * 0.52
        px = ox + math.sin(a) * dist
        py = oy - math.cos(a) * dist
        rot_leaf = leaf.rotate(-(ang + rot), expand=True, resample=Image.BICUBIC)
        tile.alpha_composite(rot_leaf, (int(px - rot_leaf.width / 2), int(py - rot_leaf.height / 2)))
    # 줄기
    ImageDraw.Draw(tile).line([(ox, oy + L * 0.35), (ox + L * 0.10, oy + L * 0.78)],
                              fill=(60, 178, 112, 255), width=max(2, int(r * 0.13)))
    img.alpha_composite(tile, (int(cx - ox), int(cy - oy)))


def toad_eye(img, x, y, r):
    """금빛 눈두덩 + 흰자 + 눈동자 + 반짝임."""
    d = ImageDraw.Draw(img)
    d.ellipse([x - r, y - r, x + r, y + r], fill=rgba(GOLD_DARK))
    d.ellipse([x - r * 0.93, y - r * 0.93, x + r * 0.93, y + r * 0.93], fill=rgba(GOLD))
    d.ellipse([x - r * 0.84, y - r * 0.86, x + r * 0.84, y + r * 0.78], fill=rgba(GOLD_LIGHT, 200))
    wr = r * 0.66
    d.ellipse([x - wr, y - wr + r * 0.04, x + wr, y + wr + r * 0.08], fill=rgba((255, 253, 246)))
    pr = r * 0.34
    pxx = x + r * 0.06
    pyy = y + r * 0.13
    d.ellipse([pxx - pr, pyy - pr, pxx + pr, pyy + pr], fill=rgba((24, 38, 24)))
    hr = pr * 0.40
    d.ellipse([pxx - hr * 1.3, pyy - pr * 0.72, pxx + hr * 0.4, pyy - pr * 0.12], fill=(255, 255, 255, 235))
    hr2 = pr * 0.22
    d.ellipse([pxx + pr * 0.25, pyy + pr * 0.30, pxx + pr * 0.25 + hr2 * 2, pyy + pr * 0.30 + hr2 * 2],
              fill=(255, 255, 255, 160))


# ── 아이콘 한 장 ──────────────────────────────────────────────────────
def draw_art(W, scale=1.0):
    """투명 배경 위에 그림만 그린다. scale 은 중심을 기준으로 한 축소 배율(마스커블 안전영역)."""
    img = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    c = W / 2.0

    def P(x, y):
        """0~1 비율 좌표 → scale 을 적용한 픽셀 좌표."""
        return (c + (x - 0.5) * scale * W, c + (y - 0.5) * scale * W)

    def L(v):
        return v * scale * W

    cx, cy = P(0.5, 0.485)
    R = L(0.368)
    d = ImageDraw.Draw(img)

    # ── 연잎(받침) ──
    pad_shadow = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    psd = ImageDraw.Draw(pad_shadow)
    x0, y0 = P(0.06, 0.79)
    x1, y1 = P(0.94, 1.02)
    psd.ellipse([x0, y0, x1, y1], fill=(0, 0, 0, 120))
    img.alpha_composite(pad_shadow.filter(ImageFilter.GaussianBlur(L(0.014))))

    pad = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    pd = ImageDraw.Draw(pad)
    x0, y0 = P(0.055, 0.80)
    x1, y1 = P(0.945, 1.0)
    pd.ellipse([x0, y0, x1, y1], fill=rgba((30, 104, 64)))
    x0, y0 = P(0.075, 0.81)
    x1, y1 = P(0.925, 0.99)
    pd.ellipse([x0, y0, x1, y1], outline=rgba((96, 214, 150), 150), width=max(1, int(L(0.012))))
    # 연잎 갈라진 홈
    pd.polygon([P(0.47, 0.82), P(0.53, 0.82), P(0.5, 0.95)], fill=(0, 0, 0, 0))
    for a in range(0, 360, 40):
        ar = math.radians(a)
        sx, sy = P(0.5, 0.90)
        pd.line([(sx, sy), (sx + math.cos(ar) * L(0.21), sy + math.sin(ar) * L(0.05))],
                fill=rgba((120, 226, 164), 60), width=max(1, int(L(0.004))))
    img.alpha_composite(pad)

    # ── 몸통(황금 로또 볼) ──
    shadow = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    shd = ImageDraw.Draw(shadow)
    shd.ellipse([cx - R * 1.0, cy - R * 0.96 + R * 0.14, cx + R * 1.0, cy + R * 1.02 + R * 0.14],
                fill=(0, 0, 0, 150))
    img.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(L(0.022))))

    # 금테(두 겹)
    d.ellipse([cx - R, cy - R, cx + R, cy + R], fill=rgba(GOLD_DARK))
    d.ellipse([cx - R * 0.975, cy - R * 0.975, cx + R * 0.975, cy + R * 0.975], fill=rgba(GOLD))
    d.ellipse([cx - R * 0.955, cy - R * 0.955, cx + R * 0.955, cy + R * 0.955], fill=rgba(GOLD_LIGHT))

    face = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    fd = ImageDraw.Draw(face)
    ir = R * 0.895
    fd.ellipse([cx - ir, cy - ir, cx + ir, cy + ir], fill=rgba(CREAM))
    # 아래쪽 크림 그림자
    shade = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shade)
    for i in range(20, 0, -1):
        t = i / 20
        rr = ir * t
        sd.ellipse([cx - rr, cy - rr + ir * 0.20, cx + rr, cy + rr + ir * 0.20],
                   fill=rgba(CREAM_SHADE, int(105 * (1 - t) ** 0.75)))
    face.alpha_composite(shade.filter(ImageFilter.GaussianBlur(ir * 0.06)))
    # 위쪽 하이라이트
    hl = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    hd = ImageDraw.Draw(hl)
    hd.ellipse([cx - ir * 0.72, cy - ir * 0.82, cx + ir * 0.06, cy - ir * 0.34],
               fill=(255, 255, 255, 170))
    face.alpha_composite(hl.filter(ImageFilter.GaussianBlur(ir * 0.08)))
    img.alpha_composite(face)

    # ── 눈 (공 위쪽에 얹힌 금빛 눈두덩) ──
    for ex in (0.298, 0.702):
        x, y = P(ex, 0.235)
        toad_eye(img, x, y, L(0.128))

    # ── 콧구멍 · 입 · 볼 ──
    d = ImageDraw.Draw(img)
    for nx in (0.473, 0.527):
        x, y = P(nx, 0.485)
        d.ellipse([x - L(0.009), y - L(0.007), x + L(0.009), y + L(0.007)], fill=rgba(INK, 200))
    mouth = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    md = ImageDraw.Draw(mouth)
    x0, y0 = P(0.336, 0.545)
    x1, y1 = P(0.664, 0.545)
    md.arc([x0, y0, x1, y1 + L(0.150)], start=16, end=164,
           fill=rgba(INK), width=max(2, int(L(0.022))))
    for mx in (0.336, 0.664):
        x, y = P(mx, 0.565)
        md.ellipse([x - L(0.012), y - L(0.012), x + L(0.012), y + L(0.012)], fill=rgba(INK))
    img.alpha_composite(mouth)
    blush = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    bd = ImageDraw.Draw(blush)
    for bx in (0.278, 0.722):
        x, y = P(bx, 0.597)
        bd.ellipse([x - L(0.052), y - L(0.028), x + L(0.052), y + L(0.028)],
                   fill=(255, 132, 108, 120))
    img.alpha_composite(blush.filter(ImageFilter.GaussianBlur(L(0.008))))

    # ── 6/45 로또 볼 배지 ──
    bx, by = P(0.5, 0.868)
    br = L(0.076)
    badge = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    gd2 = ImageDraw.Draw(badge)
    gd2.ellipse([bx - br * 1.10, by - br * 1.10 + br * 0.10, bx + br * 1.10, by + br * 1.10 + br * 0.10],
                fill=(0, 0, 0, 110))
    badge = badge.filter(ImageFilter.GaussianBlur(br * 0.10))
    img.alpha_composite(badge)
    d = ImageDraw.Draw(img)
    d.ellipse([bx - br, by - br, bx + br, by + br], fill=rgba(GOLD_DARK))
    d.ellipse([bx - br * 0.88, by - br * 0.88, bx + br * 0.88, by + br * 0.88], fill=rgba((253, 250, 238)))
    font = ImageFont.truetype(FONT_BOLD, max(8, int(br * 0.86)))
    txt = '6/45'
    tb = d.textbbox((0, 0), txt, font=font)
    tw, th = tb[2] - tb[0], tb[3] - tb[1]
    d.text((bx - tw / 2 - tb[0], by - th / 2 - tb[1]), txt, font=font, fill=rgba((18, 62, 42)))

    # ── 클로버 ──
    x, y = P(0.815, 0.185)
    clover(img, x, y, L(0.098), rot=6)
    x, y = P(0.185, 0.335)
    clover(img, x, y, L(0.060), rot=-12)

    # ── 반짝임 ──
    sparkle(img, *P(0.665, 0.135), L(0.030), (255, 246, 206), 240)
    sparkle(img, *P(0.245, 0.175), L(0.018), (255, 246, 206), 200)
    sparkle(img, *P(0.885, 0.565), L(0.014), (206, 255, 226), 190)
    sparkle(img, *P(0.135, 0.545), L(0.012), (255, 246, 206), 170)
    return img


def render(size, scale, maskable):
    W = size * S
    bg = background(W)
    art = draw_art(W, scale)
    out = bg.copy()
    out.alpha_composite(art)
    return out.convert('RGB').resize((size, size), Image.LANCZOS)


def main():
    os.makedirs(OUT_WWW, exist_ok=True)
    jobs = [
        ('icon-192.png', 192, 1.0, False),
        ('icon-512.png', 512, 1.0, False),
        ('icon-192-maskable.png', 192, 0.74, True),
        ('icon-512-maskable.png', 512, 0.74, True),
    ]
    for name, size, scale, maskable in jobs:
        img = render(size, scale, maskable)
        path = os.path.join(OUT_WWW, name)
        img.save(path, 'PNG', optimize=True)
        print('✓ %s (%dx%d, %d bytes)' % (path, size, size, os.path.getsize(path)))
    prev = render(512, 1.0, False)
    os.makedirs(OUT_DL, exist_ok=True)
    p = os.path.join(OUT_DL, 'ai-lotto-icon.png')
    prev.save(p, 'PNG', optimize=True)
    print('✓ %s (512x512)' % p)


if __name__ == '__main__':
    main()
