#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
DSH Market RU — генератор иконки и промо-графики.

Идея знака: тёплый кремовый «округлый квадрат» с терракотовым диском
(градиент #DF8560 -> #C15F3C) и крупной кремовой буквой «Я» —
кириллица как главный признак русификации, «клодовская» тёплая палитра.

Пересборка всех ассетов одной командой (нужен только Pillow):

    python scripts/make-icon.py            # записать PNG в assets/ и прогнать самопроверки
    python scripts/make-icon.py --check    # только проверить уже существующие файлы

Генерируются:
    assets/icon-48.png          иконка 48x48   (оптическая поправка)
    assets/icon-128.png         иконка 128x128
    assets/icon-180.png         иконка 180x180
    assets/icon-512.png         иконка 512x512 (основной мастер)
    assets/icon-48-preview.png  мастер 512, просто уменьшенный до 48 (для визуальной сверки)
    assets/og-image.png         1200x630
    assets/banner.png           1280x640

Дизайн полностью векторно-растровый и детерминированный: без рандома,
без внешних файлов (кроме системного шрифта с кириллицей).
"""

from __future__ import annotations

import math
import os
import sys

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont, ImageOps, ImageStat

# --------------------------------------------------------------------------- #
# Палитра
# --------------------------------------------------------------------------- #
CREAM = (245, 241, 234)          # #F5F1EA — кремовая база
CREAM_LIGHT = (251, 248, 242)    # #FBF8F2 — верх плитки
CREAM_DEEP = (240, 232, 219)     # #F0E8DB — низ плитки
CREAM_GLYPH = (252, 247, 237)    # #FCF7ED — буква на диске
INK = (61, 57, 41)               # #3D3929 — тёплый тёмный текст
MUTED = (106, 97, 80)            # #6A6150 — подзаголовок
ORANGE = (217, 119, 87)          # #D97757 — акцент
ORANGE_LIGHT = (223, 133, 96)    # #DF8560 — светлый край градиента
TERRA = (193, 95, 60)            # #C15F3C — второй акцент

# Пропорции знака (в долях стороны плитки)
TILE_RADIUS = 0.226
DISC_RATIO = 0.775        # диаметр диска
DISC_RATIO_SMALL = 0.805  # на 48px — чуть крупнее (оптическая поправка)
GLYPH_RATIO = 0.505       # высота «Я» относительно стороны
GLYPH_RATIO_SMALL = 0.552
GLYPH_STROKE = 0.007      # лёгкое утолщение шрифтового глифа (доля кегля)
SHADOW_ALPHA = 0.26

SIZES = (48, 128, 180, 512)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "assets")

# Кириллица в отчёте — независимо от кодовой страницы консоли Windows
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except (AttributeError, ValueError):
    pass


# --------------------------------------------------------------------------- #
# Шрифты
# --------------------------------------------------------------------------- #
FONT_CANDIDATES_BOLD = ("segoeuib.ttf", "segoeuisl.ttf", "arialbd.ttf", "DejaVuSans-Bold.ttf")
FONT_CANDIDATES_TEXT = ("segoeui.ttf", "segoeuil.ttf", "arial.ttf", "DejaVuSans.ttf")


def _font_dirs() -> list[str]:
    dirs = []
    windir = os.environ.get("WINDIR") or os.environ.get("SystemRoot")
    if windir:
        dirs.append(os.path.join(windir, "Fonts"))
    dirs.append("/usr/share/fonts/truetype/dejavu")
    dirs.append(os.path.join(os.path.dirname(ImageFont.__file__)))  # шрифты внутри Pillow
    return dirs


def find_font(candidates: tuple[str, ...]) -> str:
    """Первый найденный шрифт с настоящей кириллицей."""
    for name in candidates:
        for d in _font_dirs():
            path = os.path.join(d, name)
            if os.path.isfile(path):
                try:
                    font = ImageFont.truetype(path, 128)
                except OSError:
                    continue
                if _has_cyrillic(font):
                    return path
    raise SystemExit(
        "Не найден шрифт с кириллицей. Нужен Segoe UI, Arial или DejaVu Sans."
    )


def _glyph_stats(font: ImageFont.FreeTypeFont, ch: str) -> tuple[int, int, float]:
    img = Image.new("L", (512, 512), 0)
    ImageDraw.Draw(img).text((256, 256), ch, font=font, fill=255, anchor="mm")
    box = img.getbbox()
    if not box:
        return 0, 0, 0.0
    crop = img.crop(box)
    hist = crop.histogram()
    ink = sum(hist[128:]) / float(crop.width * crop.height)
    return crop.width, crop.height, ink


def _has_cyrillic(font: ImageFont.FreeTypeFont) -> bool:
    """Отличаем настоящую «Я» от квадрата .notdef."""
    w, h, ink = _glyph_stats(font, "\u042f")
    if not w or not h:
        return False
    aspect = w / float(h)
    if not (0.55 <= aspect <= 1.05):
        return False
    if not (0.35 <= ink <= 0.80):
        return False
    bw, bh, bink = _glyph_stats(font, "\uE000")  # приватная область — заведомо .notdef
    if (bw, bh) == (w, h) and abs(bink - ink) < 0.02:
        return False
    return True


BOLD_PATH = None
TEXT_PATH = None


def bold(size: int) -> ImageFont.FreeTypeFont:
    global BOLD_PATH
    if BOLD_PATH is None:
        BOLD_PATH = find_font(FONT_CANDIDATES_BOLD)
    return ImageFont.truetype(BOLD_PATH, size)


def regular(size: int) -> ImageFont.FreeTypeFont:
    global TEXT_PATH
    if TEXT_PATH is None:
        TEXT_PATH = find_font(FONT_CANDIDATES_TEXT)
    return ImageFont.truetype(TEXT_PATH, size)


# --------------------------------------------------------------------------- #
# Растровые помощники
# --------------------------------------------------------------------------- #
def linear_gradient(size: tuple[int, int], c1, c2, angle_deg: float = 90.0) -> Image.Image:
    """Линейный градиент c1->c2 по направлению angle_deg (0 = слева направо)."""
    n = 192  # маленький источник, растягиваем билинейно: градиент линейный, потерь нет
    a = math.radians(angle_deg)
    ca, sa = math.cos(a), math.sin(a)
    corners = [(0, 0), (n - 1, 0), (0, n - 1), (n - 1, n - 1)]
    proj = [x * ca + y * sa for x, y in corners]
    lo, hi = min(proj), max(proj)
    span = max(1e-6, hi - lo)
    data = bytearray(n * n)
    i = 0
    for y in range(n):
        for x in range(n):
            t = (x * ca + y * sa - lo) / span
            data[i] = int(round(t * 255))
            i += 1
    gray = Image.frombytes("L", (n, n), bytes(data))
    gray = gray.resize(size, Image.BICUBIC)
    if gray.size != size:
        gray = gray.crop((0, 0) + size)
    return ImageOps.colorize(gray, c1, c2).convert("RGBA")


def rounded_mask(size: int, radius_ratio: float) -> Image.Image:
    m = Image.new("L", (size, size), 0)
    ImageDraw.Draw(m).rounded_rectangle(
        [0, 0, size - 1, size - 1], radius=int(round(size * radius_ratio)), fill=255
    )
    return m


def disc_mask(size: int) -> Image.Image:
    m = Image.new("L", (size, size), 0)
    ImageDraw.Draw(m).ellipse([0, 0, size - 1, size - 1], fill=255)
    return m


def soft_blob(size: int) -> Image.Image:
    """Мягкое круглое пятно (для декоративного свечения): 255 в центре, 0 к краю."""
    n = 128
    m = Image.new("L", (n, n), 0)
    ImageDraw.Draw(m).ellipse([0, 0, n - 1, n - 1], fill=255)
    m = m.filter(ImageFilter.GaussianBlur(n * 0.12))
    return m.resize((size, size), Image.BICUBIC)


def glyph_mask(char: str, font_path: str, target_h: int, stroke_ratio: float,
               stroke_extra: float = 0.0) -> Image.Image:
    """L-маска глифа, обрезанная по краске и нормированная по высоте."""
    big = max(96, int(target_h * 2.4))
    font = ImageFont.truetype(font_path, big)
    stroke = max(0, int(round(big * (stroke_ratio + stroke_extra))))
    canvas = big * 2 + stroke * 4
    tmp = Image.new("L", (canvas, canvas), 0)
    ImageDraw.Draw(tmp).text(
        (canvas // 2, canvas // 2), char, font=font, fill=255, anchor="mm",
        stroke_width=stroke, stroke_fill=255,
    )
    box = tmp.getbbox()
    crop = tmp.crop(box)
    w = max(1, int(round(crop.width * target_h / crop.height)))
    if (w, target_h) == crop.size:
        return crop
    return crop.resize((w, target_h), Image.LANCZOS)


def paste_masked(base: Image.Image, mask: Image.Image, xy: tuple[int, int],
                 fill, gradient: Image.Image | None = None) -> Image.Image:
    layer = Image.new("RGBA", base.size, (0, 0, 0, 0))
    if gradient is not None:
        layer.paste(gradient.resize(mask.size, Image.LANCZOS).convert("RGBA"), xy, mask)
    else:
        layer.paste(Image.new("RGBA", mask.size, tuple(fill) + (255,)), xy, mask)
    return Image.alpha_composite(base, layer)


# --------------------------------------------------------------------------- #
# Иконка
# --------------------------------------------------------------------------- #
def draw_icon(size: int) -> Image.Image:
    """Один и тот же знак на любом размере; на <=64px — оптическая поправка."""
    small = size <= 64
    ss = 4 if size <= 128 else 4
    W = max(1024, size * ss)          # мастер-канвас (суперсэмплинг)
    d_ratio = DISC_RATIO_SMALL if small else DISC_RATIO
    g_ratio = GLYPH_RATIO_SMALL if small else GLYPH_RATIO
    g_stroke = 0.004 if small else GLYPH_STROKE

    tile_mask = rounded_mask(W, TILE_RADIUS)
    tile = linear_gradient((W, W), CREAM_LIGHT, CREAM_DEEP, 104)
    img = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    img.paste(tile, (0, 0), tile_mask)

    # --- диск -----------------------------------------------------------------
    d = int(round(W * d_ratio))
    doff = (W - d) // 2

    # мягкая тёплая тень под диском (обрезана формой плитки)
    sh_off = int(round(W * 0.014))
    shadow = Image.new("L", (W, W), 0)
    shadow.paste(disc_mask(d), (doff, doff + sh_off))
    shadow = shadow.filter(ImageFilter.GaussianBlur(max(1.0, W * 0.030)))
    shadow = shadow.point(lambda v: int(v * SHADOW_ALPHA))
    shadow_rgba = Image.new("RGBA", (W, W), TERRA + (255,))
    shadow_rgba.putalpha(shadow)
    shadow_rgba.putalpha(ImageChops.multiply(shadow_rgba.getchannel("A"), tile_mask))
    img = Image.alpha_composite(img, shadow_rgba)

    # градиент диска + мягкий блик сверху-слева
    disc_grad = linear_gradient((W, W), ORANGE_LIGHT, TERRA, 118)
    dmask_full = Image.new("L", (W, W), 0)
    dmask_full.paste(disc_mask(d), (doff, doff))
    disc = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    disc.paste(disc_grad, (0, 0), dmask_full)

    hl = Image.new("L", (W, W), 0)
    hs = int(round(W * 0.62))
    hl.paste(soft_blob(hs), (int(W * 0.10), int(-W * 0.10)))
    hl = ImageChops.multiply(hl, dmask_full).point(lambda v: int(v * 0.16))
    highlight = Image.new("RGBA", (W, W), (255, 250, 243, 255))
    highlight.putalpha(hl)
    disc = Image.alpha_composite(disc, highlight)
    img = Image.alpha_composite(img, disc)

    # --- буква «Я» ------------------------------------------------------------
    bold(64)  # инициализируем путь к жирному шрифту (с проверкой кириллицы)
    glyph_h = int(round(W * g_ratio))
    gm = glyph_mask("\u042f", BOLD_PATH, glyph_h, g_stroke)
    gx = (W - gm.width) // 2
    gy = (W - gm.height) // 2 - int(round(W * 0.004))  # лёгкий оптический подъём
    img = paste_masked(img, gm, (gx, gy), CREAM_GLYPH)

    return img.resize((size, size), Image.LANCZOS)


def icon_48_preview(master: Image.Image) -> Image.Image:
    """Мастер 512, уменьшенный до 48 без оптических поправок — для сверки."""
    return master.resize((48, 48), Image.LANCZOS)


# --------------------------------------------------------------------------- #
# Промо-графика (og-image 1200x630 и banner 1280x640)
# --------------------------------------------------------------------------- #
def draw_promo(w: int, h: int, icon_px: int, title_px: int, sub_px: int,
               pad: int, gap: int) -> Image.Image:
    img = linear_gradient((w, h), CREAM_LIGHT, CREAM_DEEP, 100)

    # тёплое свечение у правого края и лёгкий акцент сверху
    glow = Image.new("L", (w, h), 0)
    g = int(round(h * 1.05))
    glow.paste(soft_blob(g), (w - int(g * 0.62), h - int(g * 0.55)))
    glow = glow.point(lambda v: int(v * 0.30))
    warm = Image.new("RGBA", (w, h), TERRA + (255,))
    warm.putalpha(glow)
    img = Image.alpha_composite(img, warm)

    glow2 = Image.new("L", (w, h), 0)
    g2 = int(round(h * 0.7))
    glow2.paste(soft_blob(g2), (int(-g2 * 0.45), int(-g2 * 0.5)))
    glow2 = glow2.point(lambda v: int(v * 0.16))
    warm2 = Image.new("RGBA", (w, h), ORANGE + (255,))
    warm2.putalpha(glow2)
    img = Image.alpha_composite(img, warm2)

    # --- иконка слева ---------------------------------------------------------
    icon = draw_icon(512).resize((icon_px, icon_px), Image.LANCZOS)
    ix = pad
    iy = (h - icon_px) // 2
    img.alpha_composite(icon, (ix, iy))

    # --- текстовый блок -------------------------------------------------------
    text_x = pad + icon_px + gap
    max_w = w - text_x - pad

    title_font = bold(title_px)
    while True:
        tw = title_font.getbbox("DSH Market RU")[2] - title_font.getbbox("DSH Market RU")[0]
        if tw <= max_w or title_px <= 40:
            break
        title_px -= 2
        title_font = bold(title_px)

    sub_font = regular(sub_px)
    sub_text = "Русский интерфейс и поиск для Marketplace DeepSeek Harness"
    lines = wrap_text(sub_text, sub_font, max_w)

    bar_w, bar_h = int(round(title_px * 1.15)), 10
    bar_gap = int(round(title_px * 0.42))

    asc_t, desc_t = title_font.getmetrics()
    asc_s, desc_s = sub_font.getmetrics()
    sub_leading = int(round(sub_px * 1.30))
    sub_gap = int(round(title_px * 0.38))

    block_h = bar_h + bar_gap + asc_t + desc_t + sub_gap + sub_leading * (len(lines) - 1) + asc_s + desc_s
    top = (h - block_h) // 2

    draw = ImageDraw.Draw(img)
    bar_top = top
    draw.rounded_rectangle(
        [text_x, bar_top, text_x + bar_w, bar_top + bar_h], radius=bar_h // 2, fill=ORANGE
    )
    title_baseline = bar_top + bar_h + bar_gap + asc_t
    draw.text((text_x, title_baseline), "DSH Market RU", font=title_font,
              fill=INK, anchor="ls")
    first_sub_baseline = title_baseline + desc_t + sub_gap + asc_s
    for i, line in enumerate(lines):
        draw.text((text_x, first_sub_baseline + i * sub_leading), line,
                  font=sub_font, fill=MUTED, anchor="ls")

    # --- контроль вёрстки -----------------------------------------------------
    assert text_x + max_w <= w, "текстовый блок вылезает за холст"
    assert bar_top >= 0 and title_baseline + desc_t <= h, "текст не влезает по высоте"
    for line in lines:
        lw = draw.textlength(line, font=sub_font)
        assert lw <= max_w + 1, f"строка подзаголовка шире блока: {lw:.1f} > {max_w}"
    tw = draw.textlength("DSH Market RU", font=title_font)
    assert tw <= max_w + 1, f"заголовок шире блока: {tw:.1f} > {max_w}"

    return img


def wrap_text(text: str, font: ImageFont.FreeTypeFont, max_w: int) -> list[str]:
    """Перенос подзаголовка: жадно — минимум строк, затем выравнивание двух строк."""
    probe = ImageDraw.Draw(Image.new("RGB", (8, 8)))
    words = text.split()

    def width(line: str) -> float:
        return probe.textlength(line, font=font)

    lines, cur = [], ""
    for word in words:
        trial = (cur + " " + word).strip()
        if width(trial) <= max_w or not cur:
            cur = trial
        else:
            lines.append(cur)
            cur = word
    if cur:
        lines.append(cur)

    # Две строки — подбираем точку разрыва с наименьшей «ступенькой» в правом крае.
    if len(lines) == 2 and len(words) > 2:
        best = None
        for cut in range(1, len(words)):
            first, second = " ".join(words[:cut]), " ".join(words[cut:])
            w1, w2 = width(first), width(second)
            if w1 > max_w or w2 > max_w:
                continue
            score = (max(w1, w2), abs(w1 - w2))
            if best is None or score < best[0]:
                best = (score, [first, second])
        if best is not None:
            lines = best[1]
    return lines


# --------------------------------------------------------------------------- #
# Запись и самопроверка
# --------------------------------------------------------------------------- #
def save_png(img: Image.Image, path: str) -> None:
    img.save(path, "PNG", optimize=True)


def coverage(im: Image.Image) -> tuple[float, float]:
    """(доля непрозрачных пикселей, доля «не кремовых» пикселей)."""
    im = im.convert("RGBA")
    alpha = im.getchannel("A")
    hist = alpha.histogram()
    opaque = sum(hist[16:]) / float(im.width * im.height)
    diff = ImageChops.difference(im.convert("RGB"), Image.new("RGB", im.size, CREAM))
    gray = diff.convert("L").point(lambda v: 255 if v > 24 else 0)
    hist2 = gray.histogram()
    ink = hist2[255] / float(im.width * im.height)
    return opaque, ink


def verify() -> int:
    print("\n== Самопроверка ==")
    ok = True
    expected = {
        "icon-48.png": (48, 48),
        "icon-128.png": (128, 128),
        "icon-180.png": (180, 180),
        "icon-512.png": (512, 512),
        "icon-48-preview.png": (48, 48),
        "og-image.png": (1200, 630),
        "banner.png": (1280, 640),
    }
    for name, dims in expected.items():
        path = os.path.join(ASSETS, name)
        if not os.path.isfile(path):
            print(f"  FAIL  {name}: файла нет")
            ok = False
            continue
        nbytes = os.path.getsize(path)
        with Image.open(path) as im:
            im.load()
            size = im.size
            mode = im.mode
            opaque, ink = coverage(im)
            corner = im.convert("RGBA").getpixel((0, 0))[3]
        good = size == dims and nbytes > 500 and mode in ("RGBA", "RGB")
        print(f"  {'OK  ' if good else 'FAIL'} {name:20s} {size[0]}x{size[1]}  "
              f"{nbytes/1024:7.1f} KiB  mode={mode}  opaque={opaque:.1%}  не-крем={ink:.1%}  "
              f"угол_alpha={corner}")
        ok = ok and good
        if name == "icon-48.png" and opaque < 0.60:
            print("        FAIL: силуэт на 48px занимает < 60% холста")
            ok = False

    # 512-мастер уменьшен до 48 (preview) и оптимизированная 48 — должны отличаться:
    # это доказательство оптической поправки, а не случайного совпадения.
    p48 = Image.open(os.path.join(ASSETS, "icon-48.png")).convert("RGB")
    prev = Image.open(os.path.join(ASSETS, "icon-48-preview.png")).convert("RGB")
    diff = ImageChops.difference(p48, prev)
    rms = ImageStat.Stat(diff).rms
    rms = math.sqrt(sum(v * v for v in rms) / 3.0)
    print(f"  OK   оптическая поправка 48px: RMS(icon-48, downscale512) = {rms:.1f} / 255")
    if rms == 0:
        print("        WARN: поправка не применилась")
        ok = False
    return 0 if ok else 1


# --------------------------------------------------------------------------- #
# main
# --------------------------------------------------------------------------- #
def build_all() -> None:
    os.makedirs(ASSETS, exist_ok=True)
    print("Шрифты: Я <-", BOLD_PATH or "(поиск при первом рендере)", )
    masters = {}
    for size in SIZES:
        icon = draw_icon(size)
        masters[size] = icon
        path = os.path.join(ASSETS, f"icon-{size}.png")
        save_png(icon, path)
        print(f"  записан assets/icon-{size}.png")

    preview = icon_48_preview(masters[512])
    save_png(preview, os.path.join(ASSETS, "icon-48-preview.png"))
    print("  записан assets/icon-48-preview.png")

    og = draw_promo(1200, 630, icon_px=320, title_px=84, sub_px=34, pad=84, gap=68)
    save_png(og, os.path.join(ASSETS, "og-image.png"))
    print("  записан assets/og-image.png")

    banner = draw_promo(1280, 640, icon_px=304, title_px=90, sub_px=36, pad=88, gap=64)
    save_png(banner, os.path.join(ASSETS, "banner.png"))
    print("  записан assets/banner.png")


def main(argv: list[str]) -> int:
    only_check = "--check" in argv
    if not only_check:
        build_all()
    return verify()


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))

