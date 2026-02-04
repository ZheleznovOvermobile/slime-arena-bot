# Запуск только через Docker

Справочник по сервисам и командам. Конфигурация — `.env` (см. `.env.example`). Данные: **docs/DATA.md**. Оркестрация до 10k: **docs/ORCHESTRATION.md**.

---

## Требования и подготовка

- Docker, Docker Compose
- **Указание IP сервера игры:** создай в корне проекта файл `.env` (скопируй из `.env.example`) и пропиши адреса своего сервера:
  - `WS_URL=ws://IP_СЕРВЕРА:2567` — WebSocket (Colyseus)
  - `META_URL=http://IP_СЕРВЕРА:3000` — MetaServer API  
  Пример для сервера на другом хосте: `WS_URL=ws://192.168.1.100:2567`, `META_URL=http://192.168.1.100:3000`. Если сервер на той же машине, что и Docker (Mac/Windows): `ws://host.docker.internal:2567`, `http://host.docker.internal:3000`.
- Файл **.env не обязателен**: если его нет, используются подстановки по умолчанию (`host.docker.internal` — подходит, когда сервер на той же машине).

---

## Запуск сервисов

Все сервисы собираются из одного образа `slime-arena-bot:latest`.

**По умолчанию** поднимается только **swarm** (рой ботов, без наблюдателя и без сбора статистики).

| Действие | Команда |
|----------|---------|
| Только боты (по умолчанию) | `docker compose up --build -d` |
| Всё: боты + сбор статистики + наблюдатель + room-filler + room-discovery | `docker compose --profile full up -d` |
| Логи | `docker compose logs -f` или `docker compose logs -f swarm` |
| Остановка | `docker compose down` |

---

## Сервисы (docker-compose.yml)

### stats-writer (порт 3005)

Принимает события от ботов (POST), пишет в `slimearena-data/db/stats.jsonl`. Отдаёт сводки по данным.

| Действие | Как |
|----------|-----|
| Health | `curl -s http://localhost:3005/health` |
| Сводка (сессии, max mass) | `curl -s http://localhost:3005/summary` |
| Анализ (max mass по боту, A/B, действия, фазы) | `curl -s http://localhost:3005/analysis` |
| Последние N строк JSONL | `curl -s "http://localhost:3005/lines?n=50"` |

Volume: `./slimearena-data:/app/slimearena-data`. Переменные: `STATS_WRITER_PATH`, `STATS_WRITER_DB_PATH` (в compose уже заданы).

### room-discovery (порт 3006)

Сервис «у кого в какой комнате»: GET /room?player=…, POST /report. Нужен для **watch-player**. Не публикует порт на хост по умолчанию; другие контейнеры обращаются по имени `room-discovery:3006`.

### watch-player

Наблюдатель за игроком: опрашивает room-discovery, подключается joinById, пишет срезы в `slimearena-data/db/watch.db`. ENV: `WATCH_PLAYER_NAME` (по умолчанию Player), `WATCH_DB_PATH`, `DISCOVERY_URL=http://room-discovery:3006`. Зависит от `room-discovery`.

### room-filler

Опрашивает доступные комнаты "arena", в каждую подключает N ботов (joinById). Для мобилки и matchmaking — чтобы боты были во всех комнатах. ENV: `WS_URL`, `META_URL`, `BOTS_PER_ROOM` (5), `ROOM_FILLER_POLL_MS` (15000). Подробнее: **docs/MOBILE_AND_BOTS.md**.

### swarm

Рой ботов (по умолчанию 10 с A/B, бесконечно). Пишет события в **stats-writer** (`STATS_WRITER_URL=http://stats-writer:3005`), при необходимости ingest в SQLite. ENV: `COLLECT_DB`, `STATS_WRITER_URL`, `BOT_FIRST_DELAY_MS`, `BOT_STAGGER_MS`. Volume: `./slimearena-data:/app/slimearena-data`.

Запуск только роя (и stats-writer): `docker compose up -d stats-writer swarm`.

---

## Данные и анализ

- **Работа с данными** — через сервис stats-writer (GET /summary, /analysis). Прямой доступ к файлам в `slimearena-data/` — только для отладки или скриптов внутри контейнера.
- Структура каталогов: **docs/DATA.md** (`db/` — БД и JSONL, `artifacts/` — артефакты раундов).

Проверка с хоста после `docker compose up -d`:

```bash
curl -s http://localhost:3005/summary
curl -s http://localhost:3005/analysis
```

---

## Переменные окружения (кратко)

Задаются в `.env` или в `environment` в docker-compose. Основные:

- **Сервер:** `GAME_URL`, `WS_URL`, `META_URL`
- **Бот:** `BOT_NAME`, `BOT_CLASS_ID`, `USE_MATCHMAKING`
- **Данные:** `SLIMEARENA_DATA_DIR` (по умолчанию `slimearena-data`), `STATS_WRITER_URL`, `WATCH_DB_PATH`, `WATCH_PLAYER_NAME`
- **ИИ:** `AI_*` (см. `.env.example` и **src/config.ts**)
- **Рой/filler:** `BOT_FIRST_DELAY_MS`, `BOT_STAGGER_MS`, `BOTS_PER_ROOM`, `ROOM_FILLER_POLL_MS`

Полный список — в **.env.example**.
