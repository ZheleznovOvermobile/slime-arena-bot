# Аудит проекта (Docker-only, пути, документация)

Дата: 2026-02-03. Проверка после перехода на **запуск только через Docker** и унификации путей данных.

---

## 1. Запуск только через Docker

| Проверка | Статус |
|----------|--------|
| В документации нет команд вида `npm run start`, `npm run swarm`, `npm run run:pack-20` и т.п. как основного способа запуска | ✅ |
| README описывает только Docker (требования, `docker compose up`, сервисы) | ✅ |
| RUN_SCRIPTS.md содержит только docker compose и curl к stats-writer | ✅ |
| ORCHESTRATION.md, DEV_CYCLE.md, AGENTS.md, .cursor/rules — везде запуск через `docker compose up -d stats-writer swarm` и анализ через `curl localhost:3005/analysis` | ✅ |
| В package.json удалены скрипты локального запуска ботов (start*, swarm, room-filler, run:pack-20, run:until-10k и т.д.) | ✅ |
| Оставлены только build, test, validate, sprint:start, sprint:install-hook, agents:review, stats:writer, stats:ingest | ✅ |

---

## 2. Пути данных (slimearena-data/db/, artifacts/)

| Проверка | Статус |
|----------|--------|
| В документации везде используется `slimearena-data/db/` для БД и `slimearena-data/artifacts/` для артефактов | ✅ |
| Нет устаревших путей вида `slimearena-data/stats.db`, `slimearena-data/best.json` (без db/ или artifacts/) | ✅ (исправлены в ходе аудита) |
| JSDoc в scripts: run-multi-bots.cjs, agent-params.cjs, run-pack-20.cjs — пути приведены к db/ и artifacts/ | ✅ (исправлено) |
| DATA.md: упоминание run-multi-bots помечено как «в контейнере при необходимости» | ✅ (исправлено) |

---

## 3. Docker и конфиги

| Проверка | Статус |
|----------|--------|
| docker-compose.yml: все сервисы используют `node scripts/...` или `node dist/cli.js`; пути в контейнере `/app/slimearena-data/db/` | ✅ |
| Swarm зависит от stats-writer (depends_on: [stats-writer]) | ✅ (добавлено в ходе аудита) |
| Dockerfile: SLIMEARENA_DATA_DIR, STATS_DB_PATH, mkdir db/ и artifacts/ | ✅ |
| .env.example: пути slimearena-data/db/, ссылка на SERVER_DEVELOPER_BOT_AUTH.md | ✅ |

---

## 4. Перекрёстные ссылки в документации

| Документ | Ссылки на другие docs | Статус |
|----------|------------------------|--------|
| README | RUN_SCRIPTS.md, DATA.md, ORCHESTRATION.md, GAME_BALANCE.md, MOBILE_AND_BOTS.md | ✅ |
| RUN_SCRIPTS.md | DATA.md, ORCHESTRATION.md, MOBILE_AND_BOTS.md, .env.example | ✅ |
| DATA.md | RUN_SCRIPTS.md, SERVER_API.md | ✅ |
| ORCHESTRATION.md | DATA.md, IMPROVEMENTS.md, AGENTS.md | ✅ |
| DEV_CYCLE.md | ORCHESTRATION.md, RUN_SCRIPTS.md, SPRINT_BRIEF.md, AGENTS_BRIEF.md, IMPROVEMENTS.md | ✅ |
| AGENTS.md | ORCHESTRATION.md, IMPROVEMENTS.md, slime-arena-bot.mdc | ✅ |
| BOT_AUTH_API.md | Редирект на SERVER_DEVELOPER_BOT_AUTH.md | ✅ |
| BOT_AUTH_AND_LEADERBOARD.md | SERVER_DEVELOPER_BOT_AUTH.md, SERVER_API.md | ✅ |

---

## 5. CI и сборка

| Проверка | Статус |
|----------|--------|
| .github/workflows/ci.yml: npm ci, npm test, npm run build, docker build | ✅ |
| npm test и npm run build присутствуют в package.json | ✅ |

---

## 6. Замечания и рекомендации

1. **Каталог `data/` в корне**  
   В репозитории может присутствовать каталог `data/` (артефакты старых запусков, analyze-agent-brief.md, stats.db и т.д.). Официальный каталог данных — **slimearena-data/** (см. docs/DATA.md). Каталог `data/` в .gitignore не указан; при желании можно добавить `data/` в .gitignore или перенести старые артефакты в slimearena-data и удалить data/.

2. **Порядок запуска сервисов**  
   Для надёжности swarm имеет `depends_on: [stats-writer]`, чтобы при `docker compose up -d` stats-writer поднимался перед swarm.

3. **Скрипты run-multi-bots, run-pack-20, run-until-10k**  
   Остаются в репозитории и могут вызываться из контейнера при необходимости (например, отдельный сервис в compose для раундов с анализом). В документации они не предлагаются как способ запуска с хоста.

---

## 7. Итог

- Запуск только через Docker зафиксирован в README, RUN_SCRIPTS, ORCHESTRATION, DEV_CYCLE, AGENTS и правилах.
- Пути данных унифицированы (db/, artifacts/); устаревшие упоминания в JSDoc и DATA.md исправлены.
- docker-compose дополнен зависимостью swarm от stats-writer.
- Перекрёстные ссылки между документами и спецификация BOT_AUTH (SERVER_DEVELOPER_BOT_AUTH) согласованы.
- CI и сборка проходят с текущим package.json.
