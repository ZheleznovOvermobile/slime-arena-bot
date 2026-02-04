# Аудит перед заливкой в Git

Дата: 2026-02-03. Цель: выявить устаревшее, лишнее и легаси перед коммитом.

---

## 1. Документация

### 1.1 Дубликаты / устаревшие спецификации

| Файл | Статус | Рекомендация |
|------|--------|--------------|
| **docs/BOT_AUTH_API.md** | Устарел | Спецификация API ботов (name обязательное, нет joinToken-контракта, идемпотентности, ротации secret). Полностью заменена **docs/SERVER_DEVELOPER_BOT_AUTH.md**. Оставить файл с одной строкой-редиректом вверху, чтобы не ломать внешние ссылки. |
| **docs/SERVER_DEVELOPER_BOT_AUTH.md** | Актуальный | Единственная актуальная спецификация для разработчика сервера (автогенерация имени, joinToken JWT, безопасность, чеклист). |
| **docs/BOT_AUTH_AND_LEADERBOARD.md** | Обзорный | Описывает контекст (гость vs бот, submit). Ссылается на BOT_AUTH_API.md — нужно обновить ссылку на SERVER_DEVELOPER_BOT_AUTH.md. |

### 1.2 Ссылки на устаревший документ

- **.env.example** — комментарий «Спецификация: docs/BOT_AUTH_API.md» → заменить на `docs/SERVER_DEVELOPER_BOT_AUTH.md`.
- **docs/BOT_AUTH_AND_LEADERBOARD.md** — «спецификация docs/BOT_AUTH_API.md» → `docs/SERVER_DEVELOPER_BOT_AUTH.md`.
- **docs/SERVER_API.md** — «см. docs/BOT_AUTH_AND_LEADERBOARD.md» — оставить (файл остаётся, это обзор).

### 1.3 Генерируемые / артефактные документы

| Файл | Описание | Рекомендация |
|------|----------|--------------|
| **docs/SPRINT_BRIEF.md** | Генерируется `npm run sprint:start` | Обычно не коммитят (регенерируется). Можно добавить в .gitignore или оставить для удобства — по желанию. |
| **docs/ANALYSIS.md** | Снимок анализа кодовой базы и статов | Исторический артефакт. Оставить или перенести в архив — по желанию. |
| **docs/IMPROVEMENT_REPORT.md** | Отчёт по улучшениям стаи (конкретные цифры) | То же. |
| **slimearena-data/artifacts/analyze-agent-brief.md** | Артефакт анализа | Уже не в docs; slimearena-data/ в .gitignore (см. раздел 2). |

---

## 2. Файлы и каталоги

### 2.1 В корне

| Файл | Статус | Рекомендация |
|------|--------|--------------|
| **bot-test-log.txt** | Временный лог запуска | Не коммитить. Добавить в .gitignore (`bot-test-log.txt` или `*-log.txt` в корне) или удалить. |

### 2.2 slimearena-data/

В **.gitignore** каталог игнорируется целиком: `slimearena-data/`. Токены, БД, артефакты раундов и любые новые файлы в нём не попадут в репозиторий.

---

## 3. Код

### 3.1 Дубликаты / легаси

- **src/botNames.ts** и **src/botNamesPersist.ts** — не дубликаты. Первый — список имён, второй — персистенция по индексу в файлы. Оба используются в cli. Легаси нет.

### 3.2 Зависимости (package.json)

- Версии выглядят актуально (TypeScript 5.7, Node types 22, colyseus 0.15, playwright 1.49). Проверка уязвимостей: `npm audit` перед релизом.

---

## 4. Скрипты

- Все скрипты в **scripts/** упоминаются в package.json или в документации. Мёртвых скриптов не выявлено.
- **scripts/git-hooks/post-merge** — при необходимости проверить, что хук не мешает обычной работе.

---

## 5. Чеклист перед коммитом (применить по желанию)

- [x] Обновить ссылки на спецификацию ботов: BOT_AUTH_API → SERVER_DEVELOPER_BOT_AUTH (`.env.example`, `docs/BOT_AUTH_AND_LEADERBOARD.md`).
- [x] В **docs/BOT_AUTH_API.md** добавлен редирект в начало на SERVER_DEVELOPER_BOT_AUTH.md.
- [x] **.gitignore**: `bot-test-log.txt` и каталог `slimearena-data/` целиком (сделано).
- [ ] Удалить **bot-test-log.txt** из репозитория (если не игнорируем).
- [ ] По желанию: добавить в .gitignore `docs/SPRINT_BRIEF.md` (если не хотите коммитить сгенерированный бриф).
- [ ] `npm run build` и `npm test` — без ошибок.

После этого репо готово к заливке в git без лишнего и с актуальными ссылками.

---

## 6. Секреты (утечки)

### 6.1 Что проверено

| Проверка | Результат |
|----------|-----------|
| **.env в .gitignore** | Да — коммититься не будет. |
| **.env.example** | Нет реальных секретов (localhost, IronMan, закомментированные ключи). |
| **Секреты в коде** | Нет хардкода паролей, API keys, токенов. URL/токены берутся из `process.env` или из файлов. |
| **Хранение учёток ботов** | `slimearena-data/bots/<name>.json` (botId, secret) — каталог `slimearena-data/` целиком в .gitignore. |
| **Хранение токенов гостя** | `slimearena-data/tokens/<name>.txt` — каталог `slimearena-data/` целиком в .gitignore. |
| **Логи** | Нет вывода токена/secret в console.log (только ошибки без значения секрета). |

### 6.2 Рекомендация: дефолты в config.ts

В **src/config.ts** дефолтные URL заданы как реальный хост:

```ts
const DEFAULT_GAME_URL = "http://localhost:5173";
const DEFAULT_WS_URL = "ws://localhost:2567";
const DEFAULT_META_URL = "http://localhost:3000";
```

Это не секрет, но при клонировании репо без .env кто-то может случайно ходить на чужой сервер. **Рекомендация:** в коде оставить дефолты `localhost`; реальные URL только в `.env` (и в .env.example как пример с localhost).

---

## 7. Неиспользуемый код

| Где | Что | Рекомендация |
|-----|-----|--------------|
| **src/meta/client.ts** | `claimLeaderboard`, `ClaimLeaderboardPayload` — экспортируются, нигде не импортируются. | Мёртвый код. Используется только `claimResultViaBrowser` (cli --claim-only). Можно удалить или оставить как публичный API клиента на будущее. |
| **src/botNames.ts** | `getBotNameByIndex(index)` — экспортируется, нигде не вызывается. Имена по индексу берутся через `getOrCreatePersistedName` из botNamesPersist. | Неиспользуемый экспорт. Удалить функцию или оставить для прямого использования (например, тестами). |
| Остальной src | Все остальные модули и экспорты задействованы (cli → headless/browser/watch, meta client, config, ai, data). | — |

По желанию: удалить `claimLeaderboard` + `ClaimLeaderboardPayload` из client.ts и/или `getBotNameByIndex` из botNames.ts, либо пометить в коде как «reserved for future use».
