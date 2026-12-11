![Plugin Market по-русски](https://github.com/Aeroflot2021/dsh-market-ru/releases/download/v1.0.0/dsh-market-ru-banner.png)

<p align="center"><img src="assets/icon-180.png" width="128" height="128" alt="dsh-market-ru"></p>

# dsh-market-ru

**Русская локализация для Plugin Market в [DeepSeek Harness](https://dsh.dev).**
Переводит описания и категории плагинов встроенного магазина на русский язык.

> Russian localization for the descriptions and categories of the DSH Plugin Market.
> Descriptions and categories are translated from a 15 400+ phrase dictionary; unknown cards are translated online and cached.

## Что переводится

| Область | Как |
|---|---|
| Описания плагинов в каталоге | словарь 15 400+ фраз, подмена `description.en` на сервере |
| Категории и «красные линии» | словарь |
| Новые/незнакомые описания | онлайн-перевод + кэш в профиле |

## Установка

**Через Plugin Market:** нажмите «Установить из...» и вставьте

```
github:Aeroflot2021/dsh-market-ru
```

**Через API DSH:**

```js
plugin_manager({ action: "install_bundle", target: "github:Aeroflot2021/dsh-market-ru" })
```

После установки **перезапустите DeepSeek Harness целиком** (не просто обновите страницу):
плагин подхватывается при старте приложения.

## Требования

- DeepSeek Harness с установленным **Plugin Market** (`dshmarket`).
- Сетевой доступ к `clients5.google.com` — только для перевода новых описаний;
  без него работает встроенный словарь.

## Как устроено

- `index.js` — хост-часть: словарь `data/dictionary.json.gz`, маршруты `/market-ru/cache`
  и `/market-ru/translate`, кэш `<профиль>/market-ru-cache.json`.
- `client.js` — клиентская часть: доперевод карточек на лету.
- `cordis.patch.yml` — подключение плагина к профилю.

Подробности — в [docs/DETAIL.md](docs/DETAIL.md).

## Ограничения

- Имена плагинов и авторов — идентификаторы, не переводятся.
- README-вкладка остаётся на языке автора плагина.

## Лицензия

MIT © Aeroflot
