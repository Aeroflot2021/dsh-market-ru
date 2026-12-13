"""Programmatic verification for the DSH Market RU design system preview.

Renders tmp/design/preview.html in headless Chromium at widths 460/520/640/900
in light and dark colour schemes and checks:
  * horizontal page overflow (scrollWidth <= clientWidth + 1)
  * text overlaps between unrelated elements (getBoundingClientRect / Range)
  * elements whose content overflows their box although overflow is visible
  * effective text/background contrast (WCAG ratio, alpha composited)
  * modal geometry (max-height 80vh, fixed head/foot, scrollable body)
  * fixed toast inside viewport
  * visible focus ring on keyboard focus
  * theme integration: [data-theme] on the plugin root and body[data-ds-dark-theme]
Screenshots are written to tmp/design/screenshots/.

Run:  python check.py
"""

from __future__ import annotations

import json
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = Path(__file__).resolve().parent
URL = (BASE / "preview.html").as_uri()
SHOTS = BASE / "screenshots"
SHOTS.mkdir(exist_ok=True)
RESULTS = BASE / "check-results.json"

WIDTHS = [460, 520, 640, 900]
THEMES = ["light", "dark"]
VIEWPORT_HEIGHT = 900
SCROLLER_WHITELIST = [
    "mr-tabs",
    "mr-nav",
    "mr-search-history",
    "mr-modal-body",
    "mr-scroll",
    "mr-main",
]

AUDIT_JS = r"""
() => {
  const page = document.querySelector('.mr-page');
  const SCROLLER_WHITELIST = ['mr-tabs', 'mr-nav', 'mr-search-history', 'mr-modal-body', 'mr-scroll', 'mr-main'];
  const out = {
    width: window.innerWidth,
    theme: null,
    pageOverflow: 0,
    overflowing: [],
    clippedIntentional: [],
    overlaps: [],
    contrast: { failures: [], disabledSkipped: 0, unparsed: 0, checked: 0 },
    counts: {},
  };

  const toArray = (v) => Array.from(v);
  const visible = (el) => {
    if (!el || !el.isConnected) return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return false;
    if (parseFloat(cs.opacity) === 0) return false;
    if (el.closest('[hidden]')) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const clip = (s, n) => (s || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const scrollable = (el) => {
    const cs = getComputedStyle(el);
    return /(auto|scroll)/.test(cs.overflowX + ' ' + cs.overflow);
  };
  const whitelisted = (el) => SCROLLER_WHITELIST.some((c) => el.classList.contains(c));

  /* ---------- 1. page overflow ---------- */
  const doc = document.documentElement;
  out.pageOverflow = Math.max(doc.scrollWidth - doc.clientWidth, document.body.scrollWidth - document.body.clientWidth);

  /* ---------- 2. elements overflowing their box ---------- */
  const seen = new Set();
  toArray(document.querySelectorAll('[class*="mr-"]')).forEach((el) => {
    if (!visible(el)) return;
    const over = el.scrollWidth - el.clientWidth;
    if (over > 2 && !scrollable(el)) {
      const entry = {
        cls: clip(el.className, 90),
        over: Math.round(over),
        text: clip(el.textContent, 70),
        intentional: whitelisted(el),
        ellipsis: getComputedStyle(el).textOverflow === 'ellipsis',
      };
      const key = entry.cls + '|' + entry.text;
      if (!seen.has(key)) {
        seen.add(key);
        if (entry.intentional || entry.ellipsis) out.clippedIntentional.push(entry);
        else out.overflowing.push(entry);
      }
    }
  });

  /* ---------- 3. text overlaps ---------- */
  // Текст, обрезанный контейнером (ellipsis, скролл), обрезаем до видимой
  // области: Range.getClientRects() возвращает полный макет, а не клип.
  const clampToClippers = (rect, el) => {
    let left = rect.left;
    let top = rect.top;
    let right = rect.right;
    let bottom = rect.bottom;
    let cur = el;
    while (cur && cur !== document.documentElement) {
      const cs = getComputedStyle(cur);
      const clipsX = /(hidden|auto|scroll|clip)/.test(cs.overflowX);
      const clipsY = /(hidden|auto|scroll|clip)/.test(cs.overflowY);
      if (clipsX || clipsY) {
        const cr = cur.getBoundingClientRect();
        const cl = cr.left + cur.clientLeft;
        const ct = cr.top + cur.clientTop;
        if (clipsX) { left = Math.max(left, cl); right = Math.min(right, cl + cur.clientWidth); }
        if (clipsY) { top = Math.max(top, ct); bottom = Math.min(bottom, ct + cur.clientHeight); }
      }
      cur = cur.parentElement;
    }
    if (right - left <= 1 || bottom - top <= 1) return null;
    return { left: left, top: top, width: right - left, height: bottom - top };
  };

  const textRects = [];
  const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const text = (node.textContent || '').trim();
    if (!text) continue;
    const el = node.parentElement;
    if (!el || !visible(el)) continue;
    if (el.closest('[aria-hidden="true"]')) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) {
      if (r.width <= 1 || r.height <= 1) continue;
      const clipped = clampToClippers(r, el);
      if (!clipped) continue;
      textRects.push({
        el,
        x: clipped.left + window.scrollX,
        y: clipped.top + window.scrollY,
        w: clipped.width,
        h: clipped.height,
        text: clip(text, 48),
      });
    }
  }
  const overlapSeen = new Set();
  for (let i = 0; i < textRects.length; i += 1) {
    for (let j = i + 1; j < textRects.length; j += 1) {
      const a = textRects[i];
      const b = textRects[j];
      if (a.el === b.el) continue;
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      // Раскрытый дропдаун истории намеренно лежит поверх пустого резерва.
      if (a.el.closest('.mr-search-history') || b.el.closest('.mr-search-history')) continue;
      const ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const iy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (ix > 1 && iy > 1) {
        const key = a.text + '||' + b.text;
        if (!overlapSeen.has(key)) {
          overlapSeen.add(key);
          out.overlaps.push({
            a: { cls: clip(a.el.className, 70), text: a.text },
            b: { cls: clip(b.el.className, 70), text: b.text },
            area: Math.round(ix * iy),
          });
        }
      }
    }
  }
  out.counts.textRects = textRects.length;

  /* ---------- 4. contrast ---------- */
  const parseColor = (str) => {
    if (!str) return null;
    str = str.trim();
    if (str === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
    let m = /^rgba?\(([^)]*)\)$/.exec(str);
    if (m) {
      const parts = m[1].split(/[\s,\/]+/).filter(Boolean).map((v) => parseFloat(v));
      if (parts.length >= 3) return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
      return null;
    }
    m = /^color\(srgb\s+([^)]*)\)$/.exec(str);
    if (m) {
      const raw = m[1].replace('/', ' ').trim().split(/\s+/);
      const nums = raw.filter((v) => v !== '').map((v) => (v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v)));
      if (nums.length >= 3) {
        return {
          r: nums[0] <= 1 ? nums[0] * 255 : nums[0],
          g: nums[1] <= 1 ? nums[1] * 255 : nums[1],
          b: nums[2] <= 1 ? nums[2] * 255 : nums[2],
          a: nums.length > 3 ? nums[3] : 1,
        };
      }
      return null;
    }
    m = /^#([0-9a-f]{3,8})$/i.exec(str);
    if (m) {
      const h = m[1];
      if (h.length === 3 || h.length === 4) {
        const v = h.split('').map((c) => parseInt(c + c, 16));
        return { r: v[0], g: v[1], b: v[2], a: h.length === 4 ? v[3] / 255 : 1 };
      }
      if (h.length === 6 || h.length === 8) {
        return {
          r: parseInt(h.slice(0, 2), 16),
          g: parseInt(h.slice(2, 4), 16),
          b: parseInt(h.slice(4, 6), 16),
          a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
        };
      }
    }
    m = /^color\(display-p3\s+([^)]*)\)$/.exec(str);
    if (m) return null;
    return null;
  };
  const blend = (top, bottom) => ({
    r: top.r * top.a + bottom.r * (1 - top.a),
    g: top.g * top.a + bottom.g * (1 - top.a),
    b: top.b * top.a + bottom.b * (1 - top.a),
    a: 1,
  });
  const effectiveBg = (el) => {
    const stack = [];
    let cur = el;
    while (cur && cur !== document.documentElement) {
      const cs = getComputedStyle(cur);
      const c = parseColor(cs.backgroundColor);
      if (c && c.a > 0) stack.push(c);
      cur = cur.parentElement;
    }
    const rootColor = parseColor(getComputedStyle(document.documentElement).backgroundColor);
    const bodyColor = parseColor(getComputedStyle(document.body).backgroundColor);
    let base = { r: 255, g: 255, b: 255, a: 1 };
    if (bodyColor && bodyColor.a > 0) base = blend(bodyColor, base);
    if (rootColor && rootColor.a > 0) base = blend(rootColor, base);
    let result = base;
    for (let i = stack.length - 1; i >= 0; i -= 1) result = blend(stack[i], result);
    return result;
  };
  const lum = ({ r, g, b }) => {
    const f = (v) => {
      v /= 255;
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => {
    const l1 = lum(a);
    const l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };

  const contrastSeen = new Set();
  toArray(document.querySelectorAll('*')).forEach((el) => {
    if (!visible(el)) return;
    let hasText = false;
    for (const child of el.childNodes) {
      if (child.nodeType === 3 && (child.textContent || '').trim()) { hasText = true; break; }
    }
    if (!hasText) return;
    const cs = getComputedStyle(el);
    const fg = parseColor(cs.color);
    if (!fg || fg.a === 0) return;
    if (el.closest('[disabled]') || el.closest('[aria-disabled="true"]')) {
      out.contrast.disabledSkipped += 1;
      return;
    }
    const bg = effectiveBg(el);
    const fgOnBg = blend(fg, bg);
    const r = ratio(fgOnBg, bg);
    const fontSize = parseFloat(cs.fontSize) || 14;
    const bold = (parseInt(cs.fontWeight, 10) || 400) >= 700;
    const threshold = fontSize >= 24 || (fontSize >= 18.66 && bold) ? 3 : 4.5;
    out.contrast.checked += 1;
    if (r < threshold) {
      const key = cs.color + '|' + Math.round(r * 100) + '|' + clip(el.textContent, 40);
      if (!contrastSeen.has(key)) {
        contrastSeen.add(key);
        out.contrast.failures.push({
          cls: clip(el.className, 80),
          text: clip(el.textContent, 60),
          color: cs.color,
          bg: `rgb(${Math.round(bg.r)}, ${Math.round(bg.g)}, ${Math.round(bg.b)})`,
          ratio: Math.round(r * 100) / 100,
          threshold,
          fontSize,
          bold,
        });
      }
    }
  });

  /* ---------- 5. misc ---------- */
  const tabs = document.querySelector('.mr-tabs');
  out.counts.tabsScroll = tabs ? { scrollWidth: tabs.scrollWidth, clientWidth: tabs.clientWidth } : null;
  const dict = document.querySelector('.mr-dict');
  if (dict) {
    const cs = getComputedStyle(dict);
    out.counts.dictColumns = cs.gridTemplateColumns;
  }
  const searchHistory = document.querySelector('.mr-search-history');
  if (searchHistory) {
    const r = searchHistory.getBoundingClientRect();
    out.counts.searchHistory = { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) };
  }
  return out;
}
"""

MODAL_JS = r"""
() => {
  const modal = document.getElementById('real-modal');
  const card = modal.querySelector('.mr-modal-card');
  const head = modal.querySelector('.mr-modal-head');
  const body = modal.querySelector('.mr-modal-body');
  const foot = modal.querySelector('.mr-modal-foot');
  const cr = card.getBoundingClientRect();
  const hr = head.getBoundingClientRect();
  const br = body.getBoundingClientRect();
  const fr = foot.getBoundingClientRect();
  const vr = modal.getBoundingClientRect();
  return {
    viewport: { w: window.innerWidth, h: window.innerHeight },
    modalCoversViewport: vr.width >= window.innerWidth - 1 && vr.height >= window.innerHeight - 1,
    card: { top: cr.top, bottom: cr.bottom, width: cr.width, height: cr.height },
    cardMax80vh: cr.height <= window.innerHeight * 0.8 + 1,
    headFixed: Math.abs(hr.top - cr.top) <= 1,
    footFixed: Math.abs(fr.bottom - cr.bottom) <= 1,
    bodyScrollable: body.scrollHeight > body.clientHeight + 1 &&
      /(auto|scroll)/.test(getComputedStyle(body).overflowY),
    bodyScroll: { scrollHeight: body.scrollHeight, clientHeight: body.clientHeight },
    cardWithinViewport: cr.left >= -1 && cr.right <= window.innerWidth + 1 && cr.top >= -1 && cr.bottom <= window.innerHeight + 1,
  };
}
"""

TOAST_JS = r"""
() => {
  const region = document.getElementById('toast-region');
  const toast = region.querySelector('.mr-toast');
  if (!toast) return { found: false };
  const r = toast.getBoundingClientRect();
  return {
    found: true,
    rect: { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height },
    withinViewport: r.left >= -1 && r.right <= window.innerWidth + 1 && r.top >= -1 && r.bottom <= window.innerHeight + 1,
  };
}
"""

FOCUS_JS = r"""
() => {
  const el = document.activeElement;
  if (!el) return { focused: false };
  const cs = getComputedStyle(el);
  return {
    focused: true,
    tag: el.tagName,
    cls: el.className,
    outlineStyle: cs.outlineStyle,
    outlineWidth: cs.outlineWidth,
    outlineColor: cs.outlineColor,
    outlineOffset: cs.outlineOffset,
  };
}
"""

TOKENS_JS = r"""
() => {
  const required = [
    '--mr-color-bg','--mr-color-surface','--mr-color-surface-2','--mr-color-surface-3',
    '--mr-color-border','--mr-color-border-soft','--mr-color-border-strong',
    '--mr-color-text','--mr-color-text-secondary','--mr-color-text-muted',
    '--mr-color-accent','--mr-color-accent-hover','--mr-color-accent-ink','--mr-color-accent-fill',
    '--mr-color-accent-soft','--mr-color-on-accent','--mr-color-focus-ring',
    '--mr-color-danger','--mr-color-warning','--mr-color-success',
    '--mr-radius-xs','--mr-radius-sm','--mr-radius-md','--mr-radius-lg',
    '--mr-space-1','--mr-space-6','--mr-text-11','--mr-text-20','--mr-leading-normal',
    '--mr-shadow-sm','--mr-shadow-lg','--mr-ease','--mr-duration'
  ];
  const cs = getComputedStyle(document.querySelector('.mr-page'));
  const missing = required.filter((name) => !cs.getPropertyValue(name).trim());
  return {
    missing,
    count: required.length,
    bg: cs.backgroundColor,
    color: cs.color,
  };
}
"""


def run_audit(page, width, theme):
    page.set_viewport_size({"width": width, "height": VIEWPORT_HEIGHT})
    page.emulate_media(color_scheme=theme)
    page.goto(URL)
    page.wait_for_timeout(250)
    data = page.evaluate(AUDIT_JS)
    data["theme"] = theme
    return data


def main() -> int:
    results = {"runs": [], "modal": {}, "toast": {}, "focus": {}, "themeIntegration": {}, "tokens": {}}
    with sync_playwright() as p:
        browser = p.chromium.launch()
        context = browser.new_context(viewport={"width": 900, "height": VIEWPORT_HEIGHT})
        page = context.new_page()
        console_errors = []
        page.on("console", lambda msg: console_errors.append(msg.text) if msg.type in ("error", "warning") else None)
        page.on("pageerror", lambda exc: console_errors.append(str(exc)))

        for theme in THEMES:
            for width in WIDTHS:
                data = run_audit(page, width, theme)
                results["runs"].append(data)
                page.screenshot(path=str(SHOTS / f"{width}-{theme}.png"), full_page=True)
                print(
                    f"{width}-{theme}: overflow={data['pageOverflow']} "
                    f"overlaps={len(data['overlaps'])} overflowing={len(data['overflowing'])} "
                    f"contrastFailures={len(data['contrast']['failures'])} "
                    f"textRects={data['counts']['textRects']}",
                    flush=True,
                )

        # --- attribute-based theme + DSH body attribute integration ---
        page.set_viewport_size({"width": 640, "height": VIEWPORT_HEIGHT})
        page.emulate_media(color_scheme="light")
        page.goto(URL)
        page.wait_for_timeout(150)
        integration = {}

        def colors():
            return page.evaluate(
                """() => {
                    const pageEl = document.querySelector('.mr-page');
                    const cs = getComputedStyle(pageEl);
                    return { bg: cs.backgroundColor, text: cs.color, themeAttr: pageEl.getAttribute('data-theme') || null };
                }"""
            )

        integration["lightDefault"] = colors()
        page.evaluate(
            "document.documentElement.dataset.theme = 'dark';"
            "document.querySelector('.mr-page').dataset.theme = 'dark';"
            "document.querySelector('.mr-modal').dataset.theme = 'dark';"
        )
        page.wait_for_timeout(100)
        integration["explicitDarkOnLightOs"] = colors()
        page.screenshot(path=str(SHOTS / "640-light-os-attribute-dark.png"), full_page=False)
        page.evaluate(
            "delete document.documentElement.dataset.theme;"
            "document.querySelector('.mr-page').removeAttribute('data-theme');"
            "document.querySelector('.mr-modal').removeAttribute('data-theme');"
        )
        page.wait_for_timeout(100)
        integration["explicitDarkRemoved"] = colors()

        # media-query dark: без атрибутов на корне
        page.emulate_media(color_scheme="dark")
        page.wait_for_timeout(100)
        integration["darkOs"] = colors()
        page.evaluate(
            "document.documentElement.dataset.theme = 'light';"
            "document.querySelector('.mr-page').dataset.theme = 'light';"
            "document.querySelector('.mr-modal').dataset.theme = 'light';"
        )
        page.wait_for_timeout(100)
        integration["explicitLightUnderDarkOs"] = colors()
        page.evaluate(
            "delete document.documentElement.dataset.theme;"
            "document.querySelector('.mr-page').removeAttribute('data-theme');"
            "document.querySelector('.mr-modal').removeAttribute('data-theme');"
        )

        # DSH ставит body[data-ds-dark-theme] при тёмной теме приложения
        page.emulate_media(color_scheme="light")
        page.wait_for_timeout(100)
        page.evaluate("document.body.setAttribute('data-ds-dark-theme', '');")
        page.wait_for_timeout(100)
        integration["dshBodyAttributeOnLightOs"] = colors()
        page.screenshot(path=str(SHOTS / "640-light-os-dsh-attr-dark.png"), full_page=False)
        page.evaluate("document.body.removeAttribute('data-ds-dark-theme');")
        page.wait_for_timeout(100)
        integration["dshBodyAttributeRemoved"] = colors()
        results["themeIntegration"] = integration

        # --- tokens ---
        page.emulate_media(color_scheme="light")
        page.wait_for_timeout(100)
        results["tokens"] = page.evaluate(TOKENS_JS)

        # --- keyboard focus ring ---
        page.goto(URL)
        page.wait_for_timeout(150)
        for _ in range(6):
            page.keyboard.press("Tab")
        results["focus"] = page.evaluate(FOCUS_JS)
        page.screenshot(path=str(SHOTS / "640-light-focus.png"), full_page=False)

        # --- modal at 640, both themes ---
        for theme in THEMES:
            page.set_viewport_size({"width": 640, "height": VIEWPORT_HEIGHT})
            page.emulate_media(color_scheme=theme)
            page.goto(URL)
            page.wait_for_timeout(150)
            page.click('[data-demo="modal"]')
            page.wait_for_timeout(350)
            results["modal"][theme] = page.evaluate(MODAL_JS)
            page.screenshot(path=str(SHOTS / f"modal-640-{theme}.png"), full_page=False)
            page.keyboard.press("Escape")
            page.wait_for_timeout(100)

        # --- toast at 640 ---
        for theme in THEMES:
            page.set_viewport_size({"width": 640, "height": VIEWPORT_HEIGHT})
            page.emulate_media(color_scheme=theme)
            page.goto(URL)
            page.wait_for_timeout(150)
            page.click('[data-demo="toast"]')
            page.wait_for_timeout(400)
            results["toast"][theme] = page.evaluate(TOAST_JS)
            page.screenshot(path=str(SHOTS / f"toast-640-{theme}.png"), full_page=False)

        results["consoleMessages"] = console_errors[:20]
        browser.close()

    RESULTS.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")

    # --- summary / exit code ---
    problems = []
    for run in results["runs"]:
        label = f"{run['width']}-{run['theme']}"
        if run["pageOverflow"] > 1:
            problems.append(f"{label}: page overflow {run['pageOverflow']}px")
        if run["overlaps"]:
            problems.append(f"{label}: {len(run['overlaps'])} text overlaps")
        if run["overflowing"]:
            problems.append(f"{label}: {len(run['overflowing'])} elements overflow without scroll")
        if run["contrast"]["failures"]:
            problems.append(f"{label}: {len(run['contrast']['failures'])} contrast failures")
    for theme, modal in results["modal"].items():
        if not (modal.get("modalCoversViewport") and modal.get("cardMax80vh") and modal.get("headFixed") and modal.get("footFixed") and modal.get("bodyScrollable") and modal.get("cardWithinViewport")):
            problems.append(f"modal-{theme}: geometry problem {modal}")
    for theme, toast in results["toast"].items():
        if not toast.get("found") or not toast.get("withinViewport"):
            problems.append(f"toast-{theme}: {toast}")
    if not results["focus"].get("focused") or results["focus"].get("outlineStyle") == "none":
        problems.append(f"focus: {results['focus']}")
    if results["tokens"].get("missing"):
        problems.append(f"tokens missing: {results['tokens']['missing']}")
    if results["consoleMessages"]:
        problems.append(f"console: {results['consoleMessages']}")

    print("\n=== SUMMARY ===")
    print(f"runs: {len(results['runs'])}")
    print(f"total text overlaps: {sum(len(r['overlaps']) for r in results['runs'])}")
    print(f"total page overflow: {sum(1 for r in results['runs'] if r['pageOverflow'] > 1)}")
    print(f"total contrast failures: {sum(len(r['contrast']['failures']) for r in results['runs'])}")
    print(f"modal: {json.dumps(results['modal'], ensure_ascii=False)}")
    print(f"toast: {json.dumps(results['toast'], ensure_ascii=False)}")
    print(f"focus: {json.dumps(results['focus'], ensure_ascii=False)}")
    print(f"themeIntegration: {json.dumps(results['themeIntegration'], ensure_ascii=False)}")
    print(f"console: {results['consoleMessages']}")
    if problems:
        print("\nPROBLEMS:")
        for problem in problems:
            print(" -", problem)
        return 1
    print("\nOK: no problems found")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
