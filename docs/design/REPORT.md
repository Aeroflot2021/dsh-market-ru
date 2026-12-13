# DSH Market RU — дизайн-система для Plugin Market

Статус: готово к вставке в `client.js` как есть. Внешних зависимостей, `@import`,
`url(...)`, шрифтов по ссылке и JS в CSS нет (`grep` по `<script|@import|https?://` — 0 совпадений).
Эстетика — спокойная «бумажная» система в духе Claude Design, но это **не** официальный
Anthropic UI: палитра, токены и компоненты написаны с нуля под DSH.

## Файлы

| Файл | Строк | Назначение |
| --- | --- | --- |
| `tmp/design/tokens.css` | 318 | 97 CSS-переменных: палитра, радиусы, отступы, типографика, тени, движение; тёмная тема переопределяет только токены |
| `tmp/design/components.css` | 1921 | 121 класс `.mr-*`: каркас, вкладки, карточки, строки, поля, кнопки, сегменты, чипы, бейджи, поиск, словарь, цепочка, скелетоны, тосты, модалка |
| `tmp/design/preview.html` | 1322 | Статический предпросмотр: главный экран + все 8 разделов настроек + галерея компонентов, переключатель темы (Светлая/Тёмная/Системная) |
| `tmp/design/check.py` | 582 | Автопроверка в headless Chromium: переполнения, наложения текста, контраст, геометрия модалки/тоста/фокуса, интеграция тем |
| `tmp/design/check-results.json` | — | Машиночитаемые результаты последнего прогона |
| `tmp/design/screenshots/*.png` | 15 файлов | 8 полных страниц 460/520/640/900 × light/dark + модалка, тост, фокус, атрибутная тёмная тема |

## Токены (светлая → тёмная; откуда в DSH)

Внутри DSH токен читает `var(--dsw-alias-*, <наш fallback>)`, вне DSH работает fallback.
Значения DSH ниже — из статического разбора `app.asar` (см. «Интеграция»), не из живого приложения.

| Токен | Light | Dark | Источник в DSH (`--dsw-alias-…` → цепочка) |
| --- | --- | --- | --- |
| `--mr-color-bg` | `#FAF9F5` | `#141312` | `bg-base` → `neutral-bluish-00 #fff` / `neutral-bluish-950 #151517` |
| `--mr-color-surface` | `#FFFFFF` | `#1D1C1A` | `settings-card-fill` → `bg-layer-2` → `#fff` / `#2c2c2e` |
| `--mr-color-surface-2` | `#F4F2EC` | `#232220` | `bg-module-platform` → `neutral-bluish-60 #f5f6f7` / `neutral-bluish-800 #353638` |
| `--mr-color-surface-3` | `#EFEBE1` | `#2A2825` | своё (утопленная подложка; ближайший DSH аналог — `bg-module-platform`) |
| `--mr-color-inverse-bg` / `-text` | `#262421` / `#FAF9F5` | `#F3F1EA` / `#141312` | своё (инверсная плашка тоста, должна переворачиваться в теме) |
| `--mr-color-border` | `#E5DFD2` | `#37342F` | `border-l2` → `#0000001a` / `#ffffff1f` |
| `--mr-color-border-soft` | `#EEE9DE` | `#2C2A26` | `border-l1` → `#0000000a` / `#ffffff0f` |
| `--mr-color-border-strong` | `#B9B3A6` | `#575249` | `border-l4` → `#00000029` / `#ffffff33` |
| `--mr-color-text` | `#141413` | `#F3F1EA` | `label-primary` → `neutral-bluish-1000 #0f1115` / `neutral-bluish-50 #f9fafb` |
| `--mr-color-text-secondary` | `#3E3D39` | `#D5D1C6` | `label-secondary` → `neutral-bluish-700 #61666b` / `neutral-bluish-300 #cfd3d6` |
| `--mr-color-text-muted` | `#5E5D59` | `#AFACA3` | `label-secondary` (не `label-tertiary`: тот в DSH light `#81858c` даёт 3.7:1) |
| `--mr-color-icon` | `#6E6C66` | `#8E8B83` | `label-tertiary` → `neutral-bluish-600` / `neutral-bluish-400` (только иконки, ≥3:1) |
| `--mr-color-accent` | `#C6613F` | `#E2805C` | `state-business-primary` → `deepseek-500 #4176e6` / `deepseek-400 #7aaaff` |
| `--mr-color-accent-hover` | mix(accent 86 %, `#141413`) | mix(accent 88 %, `#fff`) | производное |
| `--mr-color-accent-active` | mix(accent 78 %, `#141413`) | mix(accent 94 %, `#fff`) | производное |
| `--mr-color-accent-ink` | mix(accent 72 %, `#141413`) | mix(accent 82 %, `#fff`) | производное; **текст** на светлом фоне (сам accent как текст не годится) |
| `--mr-color-accent-fill` | mix(accent 82 %, `#141413`) | `= accent` | производное; заливка primary-кнопки |
| `--mr-color-on-accent` | `#FFFFFF` | `#1B1410` | своё (в DSH не берём `label-primary-foreground`, чтобы не менять look вне DSH) |
| `--mr-color-accent-soft` / `-soft-strong` | accent 12 % / 20 % | accent 17 % / 26 % | производное (чипы, выделение) |
| `--mr-color-danger` | `#A63A2A` | `#F0917D` | `state-error-primary` → `red-600 #ec1313` / `red-400 #f25a5a` |
| `--mr-color-danger-ink` | `#8E2A1C` | `#F4A79A` | фиксированный: DSH `red-600` на белом даёт лишь 4.2:1 |
| `--mr-color-warning` | `#A4711F` | `#E3B25E` | `state-warn-primary` → `amber-500 #f59e0b` (в обеих темах) |
| `--mr-color-warning-ink` | `#7A4E0C` | `#F0C878` | фиксированный (для текста на `warning-soft`) |
| `--mr-color-success` | `#42734C` | `#93C9A0` | `state-success-primary` → `green-500 #22c55e` |
| `--mr-color-success-ink` | `#2E5B3A` | `#A6D9B2` | фиксированный |
| `--mr-color-focus-ring` / `-halo` | accent / accent 22 % | accent / accent 28 % | своё; DSH `--ds-ring-*` не используем напрямую |
| `--mr-color-hover` | rgba(20,20,19,.05) | rgba(255,255,255,.055) | `interactive-bg-hover` → `#2631480f` / `#ffffff14` |
| `--mr-color-active` | rgba(20,20,19,.09) | rgba(255,255,255,.09) | `interactive-bg-active` → `#2631481a` / `#ffffff24` |
| `--mr-color-overlay` | rgba(20,20,19,.42) | rgba(0,0,0,.62) | своё |
| `--mr-color-skeleton` | rgba(20,20,19,.06) | rgba(255,255,255,.07) | `bg-skeleton` → `#0000000a` / `#ffffff14` |
| `--mr-color-mark` | accent 24 % | accent 30 % | производное (подсветка совпадения) |
| `--mr-color-selected` / `-danger-hover` | = accent-soft / danger 9 % | = accent-soft / danger 14 % | производное |

Нецветовые токены (обе темы одинаковы, тёмная меняет только тени):

- Радиусы: `--mr-radius-xs 4px`, `-sm 8px`, `-md 10px`, `-lg 14px`, `-pill 999px`.
  DSH использует более крупные (`--dsw-radius-xl: 20px`, xl-линейка), но по ТЗ нужна сетка 4/8/10/14 — принято осознанно.
- Отступы: `4/8/12/16/24/32px` (`--mr-space-1…6`).
- Типографика: 11/12/13/14/16/20 px; line-height 1.25/1.35/1.5/1.65;
  веса 400/550/620/680; трекинг `-0.012em` / `0.08em`.
- Шрифты: `--mr-font-sans: var(--dsw-font-family, -apple-system, "Segoe UI", Roboto, sans-serif)`;
  `--mr-font-mono: var(--dsw-font-family-mono, var(--ds-font-family-code, ui-monospace, …))`.
  `--dsw-font-family-mono` в DSH **нет**, поэтому цепочка падает во существующий `--ds-font-family-code` (SF Mono/JetBrains/Consolas).
- Тени: `xs/sm/md/lg` + `--mr-shadow-focus: 0 0 0 3px var(--mr-color-focus-halo)`.
- Движение: `--mr-ease cubic-bezier(.2,0,.2,1)`, 120/160/240 ms; `--mr-focus-width 2px`, `--mr-focus-offset 2px`;
  высоты контролов 36/28 px.
- Совместимость: 16 алиасов старых имён v3 (`--mr-bg`, `--mr-line`, `--mr-ink`, `--mr-accent`, `--mr-accent-ink`,
  `--mr-accent-soft`, `--mr-ok/warn/bad`, `--mr-ring`, `--mr-radius`, `--mr-sunken` и т. п.) — старый `client.js`
  при вставке нового CSS не сломается.

## Интеграция с DSH: как проверял

1. `app.asar` распакован через `npx @electron/asar`; интересные файлы:
   - `dsh/node_modules/@deepseek-ai/dsh-client-ui-theme/lib/client.js` — здесь `--dsw-alias-*` определяются
     в рантайме (CSS-in-JS), обе темы;
   - `dsh/node_modules/@deepseek-ai/dsh-client-ui-theme/src/styles/design-platform.css` — базовые правила,
     там же подтверждён селектор `body[data-ds-dark-theme]` (DSH вешает его на `<body>` при тёмной теме);
   - `dsh/node_modules/@deepseek-ai/dsh-web-frontend/dist/assets/index-B-Ft6Qw2.css` — шелл-стили (иконки, шрифты),
     самих alias-переменных там нет.
2. Подтверждено существование всех используемых переменных: `bg-base`, `bg-layer-2`, `settings-card-fill`,
   `bg-module-platform`, `border-l1/l2/l4`, `label-primary/secondary/tertiary`, `state-business-primary`,
   `state-error-primary`, `state-warn-primary`, `state-success-primary`, `interactive-bg-hover/active`,
   `bg-skeleton`, `font-family`, `ds-font-family-code`. Отсутствует `--dsw-font-family-mono` — обработано fallback-цепочкой.
3. Тема включается четырьмя сигналами (проверено в preview): `@media (prefers-color-scheme: dark)`,
   `[data-theme="dark"]` на `:root` / `.mr-page` / `.mr-modal`, `[data-theme="light"]` (перебивает media),
   `body[data-ds-dark-theme] .mr-page/.mr-modal` (родной сигнал DSH).

Ограничение: в DSH светлая `bg-base` = `#fff` и акцент = синий DeepSeek, поэтому **внутри DSH** фон будет белее,
а акцент — синим (семантика DSH важнее нашей терракоты). Вне DSH (preview) видна наша тёплая палитра.

## Компоненты (components.css)

| Группа | Классы | Назначение / состояния |
| --- | --- | --- |
| Каркас | `.mr-page .mr-main .mr-content .mr-scroll .mr-header .mr-sep .mr-nav .mr-nav-title .mr-nav-item` | страница, двухколоночный каркас, навигация; `aria-current=page`/`[aria-selected]`, hover; в узком — горизонтальная лента |
| Вкладки | `.mr-tabs .mr-tab .mr-tab-count` | скролл по X, без переноса и наложений; `aria-selected`/`.is-active`, `:disabled`, счётчик |
| Панели | `.mr-panel .mr-card .mr-card-title .mr-card-sub .mr-card-head .mr-card-actions` | секции настроек, карточки, шапка с действиями |
| Строки | `.mr-row .mr-row-main .mr-row-name .mr-row-hint .mr-field .mr-field-row .mr-hint` | строка настройки: label слева, контрол справа; на узком — перенос; поле с подписью сверху |
| Поля | `.mr-input .mr-select .mr-textarea .mr-input-group` | 36 px, не вылезают за контейнер (`min-width:0`, `max-width:100%`); hover/focus/disabled |
| Кнопки | `.mr-btn`, `.mr-btn--sm`, `--primary`/`.mr-btn-primary`, `--ghost`, `--danger`, `--icon`, `.mr-btn-row` | спокойные hover/active, видимый `:focus-visible`, disabled без hover-эффекта |
| Переключатели | `.mr-switch`, `.mr-segmented` | `role="switch"` + `aria-checked`; сегменты «Перевод / Оригинал / Оба» через `aria-pressed`/`.is-active` |
| Чипы | `.mr-chip-row .mr-chip .mr-chip--accent .mr-chip-remove` | фильтры/теги, `aria-pressed`, крестик удаления |
| Избранное | `.mr-fav` | звёздочка `aria-pressed`, заливка при выборе |
| Бейджи | `.mr-badge`, `--ok/--warn/--bad/--accent`, `--risk-low/--risk-mid/--risk-high`, `.mr-risk-dot` | статусы и риск совместимости |
| Поиск | `.mr-search-toolbar .mr-search-field .mr-search-input .mr-search-icon .mr-search-clear .mr-search-history .mr-search-history-head .mr-search-history-item .mr-search-history-empty .mr-result .mr-result-head .mr-result-name .mr-result-owner .mr-result-desc .mr-result-meta .mr-mark` | панель поиска, выпадающая история (absolute, `hidden`), результаты, подсветка совпадений |
| Словарь | `.mr-dict .mr-dict-item .mr-dict-term .mr-dict-translation .mr-dict-meta .mr-dict-actions` | 2 колонки в широком, 1 в узком (`@container`) |
| Цепочка | `.mr-chain .mr-chain-item .mr-chain-index .mr-chain-name .mr-chain-actions` | провайдеры перевода по порядку; имя с ellipsis, кнопки не выдавливаются |
| Данные | `.mr-grid .mr-stat` | сетка карточек статистики |
| Скелетоны | `.mr-skel`, `--title/--text/--short/--avatar/--card/--pulse`, `.mr-skel-card .mr-skel-row` | shimmer, уважает `prefers-reduced-motion` |
| Пусто | `.mr-empty .mr-empty-icon .mr-empty-title .mr-empty-hint` | пустые состояния |
| Текст | `.mr-note`, `--warn/--bad/--ok`, `.mr-mono .mr-code .mr-spin .mr-visually-hidden` | заметки, монокод, спиннер, a11y-скрытие |
| Тосты | `.mr-toast-region .mr-toast`, `--ok/--warn/--bad`, `.mr-toast-icon .mr-toast-close` | fixed bottom-center, ширина `min(420px, 100% − 32px)`, иконка тонируется через `color-mix` с инверсным текстом |
| Модалка | `.mr-modal .mr-modal-card .mr-modal-head .mr-modal-title .mr-modal-sub .mr-modal-close .mr-modal-body .mr-modal-foot .mr-modal--static` | `max-height:80vh`, скролл только в теле, шапка/футер закреплены, `[hidden]`; static-вариант для превью |
| Служебные | `.mr-page :focus-visible`, `[aria-disabled="true"]`, `.mr-noanim` | видимое кольцо фокуса, disabled-курсор, отключение анимаций |

Адаптив: `@container (max-width: 560px)` и `@container (max-width: 460px)` на `.mr-page`/`.mr-modal`
(`container-type: inline-size`), плюс `@media (hover: none)` и `prefers-reduced-motion`.
Вкладки, история поиска и таблицы скроллятся по X, а не переносятся; строки настроек переносятся
(контрол уезжает под подпись); поля/селекты ограничены `max-width:100%`.

## Проверки (обязательные, headless Chromium)

Инструмент: Python 3 + Playwright (Chromium), скрипт `tmp/design/check.py`, запуск
`cd tmp/design; python check.py`. Проверялось программно, не «на глаз»:

- **переполнение страницы**: `documentElement.scrollWidth <= clientWidth + 1`;
- **элементы с overflow без скролла** (кроме белого списка): 0;
- **наложения текста**: для каждого текстового узла берётся `Range.getClientRects()`, прямоугольник
  обрезается клиппирующими предками (`overflow: hidden/auto/scroll`), затем попарно проверяется пересечение
  у элементов, не являющихся предками друг друга (исключены выпадающая история и скрытые элементы);
- **контраст**: вычисленные `color`/`background-color` с композитингом полупрозрачных фонов до непрозрачного,
  парсинг `color(srgb …)`; порог 4.5:1 для текста;
- **модалка**: `max-height = 80vh`, шапка/футер не скроллятся, тело скроллится (`scrollHeight > clientHeight`),
  карточка внутри вьюпорта;
- **тост**: в вьюпорте обеих тем;
- **фокус**: `Tab` → видимый `outline: 2px solid` + offset;
- **интеграция тем**: 7 состояний (ниже).

Итог последнего прогона (`check-results.json`, exit code 0):

| Ширина | Тема | Переполнение | Наложения | Overflow-элементы | Провалы контраста |
| --- | --- | --- | --- | --- | --- |
| 460 | light | 0 | 0 | 0 | 0 |
| 520 | light | 0 | 0 | 0 | 0 |
| 640 | light | 0 | 0 | 0 | 0 |
| 900 | light | 0 | 0 | 0 | 0 |
| 460 | dark | 0 | 0 | 0 | 0 |
| 520 | dark | 0 | 0 | 0 | 0 |
| 640 | dark | 0 | 0 | 0 | 0 |
| 900 | dark | 0 | 0 | 0 | 0 |

Итого: 8 прогонов, 0 наложений, 0 переполнений, 0 провалов контраста, 0 ошибок в консоли.
Текстовых прямоугольников в проверке: 380–400 на прогон.

Прочее из прогона:

- модалка: карточка 720 px = 80vh от 900, шапка/футер закреплены, тело `scrollHeight 659 > clientHeight 590` — скролл внутри работает; карточка в вьюпорте;
- тост: 420×57, в вьюпорте (light и dark);
- фокус: `outline: solid 2px rgb(198, 97, 63)`, offset 2px;
- темы: light `bg rgb(250,249,245)/text rgb(20,20,19)`; `[data-theme=dark]` на `html+.mr-page` → `rgb(20,19,18)/rgb(243,241,234)`; снятие атрибута → снова light; media dark → dark; `[data-theme=light]` под тёмной ОС → light; `body[data-ds-dark-theme]` при светлой ОС → dark; снятие → light. Токены: 33 обязательных на месте, `missing: []`.

Скриншоты (`tmp/design/screenshots/`): `460-light.png`, `460-dark.png`, `520-light.png`, `520-dark.png`,
`640-light.png`, `640-dark.png`, `900-light.png`, `900-dark.png` (full-page), `640-light-focus.png`,
`640-light-os-attribute-dark.png`, `640-light-os-dsh-attr-dark.png`, `modal-640-light.png`, `modal-640-dark.png`,
`toast-640-light.png`, `toast-640-dark.png`.

## Известные ограничения (честно)

1. **Живой DSH не проверялся.** Значения `--dsw-alias-*` взяты статическим разбором `app.asar`; я не запускал
   плагин внутри DSH и не смотрел фактические цвета в приложении. Возможны расхождения, если DSH меняет
   тему/палитру в рантайме (например, кастомные темы, `data-dsh-automatic-focus`).
2. **Контраст проверен только для fallback-палитры и только для обычного текста в статичных состояниях.**
   Внутри DSH цвета придут из его переменных — там пары «текст/фон» не пересчитывались (кроме тех, где мы
   принудительно берём ink-варианты). Hover/active/focus-visible/disabled контраст не аудировался.
3. **Наложения ищутся по текстовым прямоугольникам** с обрезкой клиппирующими предками. Это ловит реальные
   пересечения текста, но не пересечения декоративных подложек, иконок, границ и `box-shadow`; «намеренные»
   наложения (выпадающая история) исключены из проверки вручную.
4. **Headless Chromium ≠ Electron DSH.** Движок тот же (Chromium), но версия/шрифты/масштаб DPI могут отличаться;
   `color-mix()` требует Chromium 111+, в актуальном DSH поддерживается.
5. **Проверены ширины 460/520/640/900 и высота 900.** Более узкие (<460), очень широкие (>1200), короткие
   вьюпорты (<700) и масштаб 200 % не проверялись; RTL, unbreakable-строки и Windows High Contrast не тестировались.
6. **Модалка прокручивается, если контента больше 80vh** — проверено искусственно длинным содержимым; реальные
   разделы плагина могут быть короче, тогда скролла не будет (это нормально).
7. **Мелочи**: 3 hex-литерала в `components.css` — цвета левой границы тостов (декоративная граница, не текст,
   порог 4.5:1 к ней не применяется). Иконки тостов тонируются `color-mix` с инверсным текстом, поэтому проходят
   в обеих темах. В `tokens.css` есть 16 алиасов старых имён — они не используются новыми компонентами,
   но сохраняют совместимость со старым `client.js`.
8. **Preview — статическая демонстрация**: JS в `preview.html` только переключает темы и открывает модалку/тост;
   в `tokens.css`/`components.css` JS нет. При вставке в `client.js` разметку нужно оставить совместимой
   с существующими классами (они покрыты), новые классы (`--sm`, `--ghost`, `--segmented`, `mr-result*`,
   `mr-dict*`, `mr-search-history*`, `mr-chain-*`, `mr-stat`, `mr-fav`, `mr-risk-dot`) — опциональны.
9. **Скриншоты программные, не «глазами»**: 15 PNG сняты Playwright и проверены кодом (геометрия/контраст),
   но модель-исполнитель не имеет image-входа и не просматривала их визуально. Эстетика (воздух, ритм,
   «Claude-подобность») оценена по токенам и структуре, а не по пикселям: перед релизом стоит один раз
   открыть `preview.html` глазами дизайнера.
