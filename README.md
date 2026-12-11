<p align="center">
  <img src="assets/banner.png" alt="dsh-market-ru — русский Plugin Market для DeepSeek Harness" width="900">
</p>

<p align="center">
  <a href="https://github.com/Aeroflot2021/dsh-market-ru/releases/latest"><img alt="release" src="https://img.shields.io/github/v/release/Aeroflot2021/dsh-market-ru?style=flat-square&color=8b5cf6"></a>
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/github/license/Aeroflot2021/dsh-market-ru?style=flat-square&color=22c55e"></a>
  <a href="https://github.com/Aeroflot2021/dsh-market-ru/stargazers"><img alt="stars" src="https://img.shields.io/github/stars/Aeroflot2021/dsh-market-ru?style=flat-square&color=f59e0b"></a>
  <a href="https://github.com/Aeroflot2021/dsh-market-ru/issues"><img alt="issues" src="https://img.shields.io/github/issues/Aeroflot2021/dsh-market-ru?style=flat-square&color=ef4444"></a>
  <img alt="dsh" src="https://img.shields.io/badge/DeepSeek%20Harness-plugin-2563eb?style=flat-square">
  <img alt="market" src="https://img.shields.io/badge/dshmarket-%E2%89%A5%201.87-0891b2?style=flat-square">
  <img alt="dictionary" src="https://img.shields.io/badge/%D1%81%D0%BB%D0%BE%D0%B2%D0%B0%D1%80%D1%8C-15%C2%A0402%20%D1%84%D1%80%D0%B0%D0%B7-8b5cf6?style=flat-square">
</p>

# 🇷🇺 dsh-market-ru

**Русский Plugin Market для [DeepSeek Harness](https://dsh.dev).**

Встроенный магазин плагинов DSH — английский. Этот плагин переводит его целиком:
карточки каталога, категории, «красные линии» возможностей, список установленных
плагинов и даже язык интерфейса — на русский.

> Russian localization for the DeepSeek Harness Plugin Market.
> 15 402 catalog descriptions ship pre-translated; anything new is translated online
> and cached per profile. No API keys, no changes to the market bundle itself.

## ✨ Что переводится

| Область | Как это выглядит |
|---|---|
| 🗂 **Каталог** | описания 15 402+ плагинов по-русски |
| 🏷 **Категории** | «Разработка», «Интерфейсы», «Инструменты» вместо Development / UI / Tools |
| 🚧 **«Красные линии»** | пояснения, что плагин *не* делает — по-русски |
| 📦 **Установленные** | список установленных плагинов без английских описаний |
| 🈶 **Язык интерфейса** | авто-переключение DSH на русскую локаль у русскоязычных браузеров |
| 🔎 **Поиск** | ищет по русским описаниям, потому что они и есть текст карточек |

## 🚀 Установка

### Через Plugin Market (рекомендуется)

Откройте Plugin Market → **«Установить из…»** → вставьте:

```
github:Aeroflot2021/dsh-market-ru
```

### Через API DSH

```js
plugin_manager({ action: "install_bundle", target: "github:Aeroflot2021/dsh-market-ru" })
```

### Из исходников

```bash
git clone https://github.com/Aeroflot2021/dsh-market-ru.git
# затем в DSH: plugin_manager({ action: "install_bundle", target: "<путь к папке>" })
```

> ⚠️ После установки **полностью перезапустите DeepSeek Harness** — хост- и клиентские
> модули плагина загружаются только при старте приложения. Обновления рынка плагин
> переживает: перехват идёт на уровне HTTP-ответа, файлы бандла не меняются.

## 📸 Скриншоты

<p align="center">
  <img src="assets/square-1080.png" alt="Каталог Plugin Market на русском" width="420">
</p>

## 🧩 Как это устроено

```
dsh-market-ru
├── index.js              # хост: словарь + /market-ru/cache + /market-ru/translate
├── client.js             # клиент: патч /dsh-market/registry и /dsh-market/installed
├── data/dictionary.json.gz # 15 402 предпереведённых описаний
├── locale/               # метаданные плагина (ru/en)
├── docs/DETAIL.md        # технические подробности
└── scripts/validate.mjs  # самопроверка (используется в CI)
```

1. **Словарь.** В релиз входит предпереведённый словарь на 15 402 фраз.
2. **Подстановка.** Клиент перехватывает ответы рынка и меняет `description.en` на русский.
   Рынок рисует описание как `description[lang] || description.en`, поэтому работает
   при любом языке интерфейса, кроме китайского (там остаётся китайский текст автора).
3. **Онлайн-доперевод.** Чего нет в словаре — переводится без ключа
   (`clients5.google.com`) и кэшируется в профиле. Новые плагины становятся русскими
   при следующем открытии магазина.

Подробности — в [docs/DETAIL.md](docs/DETAIL.md).

## ⭐ Помогите проекту

Плагин бесплатный и без телеметрии. Если он вам пригодился:

- **Поставьте звезду** — [github.com/Aeroflot2021/dsh-market-ru](https://github.com/Aeroflot2021/dsh-market-ru/stargazers)
  (одна звезда заметно повышает шансы, что плагин увидят другие русскоязычные пользователи);
- Поделитесь ссылкой в своём чате или канале:
  [Telegram](https://t.me/share/url?url=https%3A%2F%2Fgithub.com%2FAeroflot2021%2Fdsh-market-ru&text=%D0%A0%D1%83%D1%81%D1%81%D0%BA%D0%B8%D0%B9%20Plugin%20Market%20%D0%B4%D0%BB%D1%8F%20DeepSeek%20Harness)
  · [VK](https://vk.com/share.php?url=https%3A%2F%2Fgithub.com%2FAeroflot2021%2Fdsh-market-ru)
  · [X](https://twitter.com/intent/tweet?url=https%3A%2F%2Fgithub.com%2FAeroflot2021%2Fdsh-market-ru&text=%D0%A0%D1%83%D1%81%D1%81%D0%BA%D0%B8%D0%B9%20Plugin%20Market%20%D0%B4%D0%BB%D1%8F%20DeepSeek%20Harness);
- Расскажите о найденном непереведённом месте в [Issues](https://github.com/Aeroflot2021/dsh-market-ru/issues) —
  так словарь становится лучше.

## ❓ FAQ

<details>
<summary>Плагин не работает после установки</summary>

Полностью закройте и запустите DeepSeek Harness заново (не просто обновите страницу).
Клиентская часть плагина подхватывается при старте приложения.
</details>

<details>
<summary>Есть ли перевод без интернета?</summary>

Да. Встроенный словарь покрывает весь каталог на момент релиза; онлайн-перевод нужен
только для плагинов, появившихся позже.
</details>

<details>
<summary>Почему имена плагинов и README остаются английскими?</summary>

Имена — технические идентификаторы установки, их нельзя переводить. README-вкладка
показывает markdown из репозитория автора плагина.
</details>

<details>
<summary>Можно вернуть английский интерфейс?</summary>

Да: Настройки → Язык → English. Автопереключение больше не сработает — ваш выбор
запоминается в `localStorage`.
</details>

## 🗺 Планы

- [x] Словарь каталога и категорий
- [x] Перевод списка установленных плагинов
- [x] Авто-переключение языка интерфейса
- [x] Онлайн-доперевод новых описаний
- [ ] Перевод вкладки README (markdown) популярных плагинов
- [ ] Словарь терминов DSH для единообразных формулировок
- [ ] Офлайн-пакет `ru` для остальных частей интерфейса

## 🤝 Участие

Issues и pull request'ы приветствуются: см. [CONTRIBUTING.md](CONTRIBUTING.md).
Нашли уязвимость — [SECURITY.md](SECURITY.md).

## 📄 Лицензия

MIT © Aeroflot. См. [LICENSE](LICENSE).
