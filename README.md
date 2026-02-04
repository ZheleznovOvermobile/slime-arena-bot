# Slime Arena Bot

Бот для многопользовательской браузерной игры [Slime Arena](https://github.com/komleff/slime-arena) (Colyseus). **Запуск только через Docker.**

Режим работы в контейнере: **headless** (WebSocket к MatchServer, без браузера). ИИ: поведенческое дерево (орбы, игроки, охота, safe zone).

## Требования

- Docker и Docker Compose
- Доступ к серверу игры: `WS_URL` (Colyseus), `META_URL` (MetaServer API)

## Первый запуск (скачал репозиторий — как запустить ботов и указать IP сервера)

1. **Клонируй репозиторий** и зайди в каталог:
   ```bash
   git clone <url-репозитория> SlimeArenaBot && cd SlimeArenaBot
   ```

2. **Укажи адрес сервера игры** — создай файл `.env` в корне проекта и задай `WS_URL` и `META_URL` (IP или домен твоего сервера):
   ```bash
   cp .env.example .env
   ```
   Открой `.env` и пропиши (подставь свой IP или хост):
   ```env
   WS_URL=ws://192.168.1.100:2567
   META_URL=http://192.168.1.100:3000
   ```
   Если сервер на том же компьютере, что и Docker (Mac/Windows), можно оставить по умолчанию или указать:
   ```env
   WS_URL=ws://host.docker.internal:2567
   META_URL=http://host.docker.internal:3000
   ```
   Для сервера на другом хосте подставь его IP или домен, например: `ws://myserver.com:2567`, `http://myserver.com:3000`.

3. **Запусти ботов:**
   ```bash
   docker compose up --build -d
   ```
   Поднимется рой из 10 ботов (A/B), они подключатся к серверу по указанным `WS_URL` и `META_URL`.

4. **Логи:** `docker compose logs -f` или `docker compose logs -f swarm`. **Остановка:** `docker compose down`.

Без `.env` подставятся адреса по умолчанию (`host.docker.internal` — сервер на той же машине). Нужны сбор статистики, наблюдатель или заполнение всех комнат: `docker compose --profile full up -d`. Подробнее: **docs/RUN_SCRIPTS.md**.

## Конфигурация (.env)

Файл `.env` в корне проекта задаёт адреса сервера и опции ботов. Копируй из `.env.example`.

**Как указать IP сервера игры:** в `.env` пропиши:
- **WS_URL** — WebSocket сервера (Colyseus), порт обычно 2567. Пример: `ws://192.168.1.100:2567` или `ws://myserver.com:2567`.
- **META_URL** — HTTP API сервера (join token, auth), порт обычно 3000. Пример: `http://192.168.1.100:3000` или `http://myserver.com:3000`.

| Переменная | Описание | По умолчанию (в compose) |
|------------|----------|---------------------------|
| `WS_URL` | WebSocket MatchServer | `ws://host.docker.internal:2567` |
| `META_URL` | MetaServer API | `http://host.docker.internal:3000` |
| `GAME_URL` | URL веб-клиента (для справки) | `http://localhost:5173` |
| `BOT_NAME` | Имя бота в игре | `IronMan` |
| `BOT_CLASS_ID` | Класс: 0=Hunter, 1=Warrior, 2=Collector | `0` |

На Mac/Windows, если сервер крутится на той же машине, что и Docker, используй `host.docker.internal` вместо `localhost`. Секреты только через `.env`; в репозитории — `.env.example`.

## Сервисы (docker compose)

| Сервис | Назначение | Когда поднимается |
|--------|------------|-------------------|
| **swarm** | Рой ботов (10 шт., A/B). | По умолчанию (`docker compose up -d`) |
| **stats-writer** | Приём событий от ботов (POST), запись в JSONL; GET /summary, /analysis. Порт 3005. | Профиль `full` |
| **room-discovery** | Узнаёт, в какой комнате какой игрок. Нужен для watch-player. | Профиль `full` |
| **watch-player** | Наблюдатель: подключается к комнате игрока, пишет срезы в БД. | Профиль `full` |
| **room-filler** | Подключает ботов в **каждую** комнату "arena" (для мобилки/matchmaking). | Профиль `full` |

Только боты: `docker compose up -d`. Всё (статистика, наблюдатель, filler): `docker compose --profile full up -d`.

Данные на хосте в каталоге `./slimearena-data/` (volume): `db/` — БД и JSONL, `artifacts/` — артефакты раундов. Структура и работа через сервис: **docs/DATA.md**.

## Анализ и статистика

Сбор и чтение данных — через сервис **stats-writer** (порт 3005):

```bash
curl -s http://localhost:3005/health
curl -s http://localhost:3005/summary
curl -s http://localhost:3005/analysis
```

Подробнее: **docs/DATA.md**, **docs/RUN_SCRIPTS.md**.

## Цель и оркестрация до 10k

В логах бота: **\[maxMass]** — рекорд массы, **\[TARGET]** — достигнута цель 10 000.

Оркестрация (цикл раундов → анализ → смена параметров ИИ) ведётся по **docs/ORCHESTRATION.md** — только через Docker (запуск swarm, чтение через stats-writer, правка .env и перезапуск).

## Игра и баланс

Параметры игры (фазы, масса, классы, способности, safe zones): репозиторий [komleff/slime-arena](https://github.com/komleff/slime-arena). Сводка для бота: **docs/GAME_BALANCE.md**.

## ИИ бота

В headless используется библиотека **mistreevous** (Behaviour Tree). Файлы: `src/ai/blackboard.ts`, `src/ai/behaviourTree.ts`. Конфиг ИИ из ENV (`AI_*`), см. `src/config.ts` и `.env.example`.

## Структура проекта

- `src/config.ts` — конфиг из ENV
- `src/ai/` — blackboard, behaviourTree, strategy
- `src/meta/client.ts` — HTTP-клиент к MetaServer
- `src/runner/headless.ts` — Colyseus + цикл input/таланты
- `src/cli.ts` — точка входа (используется в контейнерах)
- `scripts/` — скрипты, запускаемые из docker-compose (stats-writer, run-swarm, room-filler и др.)

**Документация:** `docs/RUN_SCRIPTS.md` (запуск через Docker), `docs/DATA.md` (данные и сервис), `docs/ORCHESTRATION.md` (оркестрация до 10k).

## Почему не вижу ботов

1. **Тот же URL** — открывай игру по тому же адресу, что в `.env` (GAME_URL). С другого хоста — другой инстанс.

2. **Разные комнаты** — бот делает `joinOrCreate("arena")`. Если сервер создаёт несколько комнат "arena", боты могут быть в одной, ты — в другой. В логах: `[headless] Room joined: <roomId>`.

3. **С мобилки** — мобильный клиент часто заходит через matchmaking, боты — прямым входом. Чтобы боты были во всех комнатах: `docker compose up -d room-filler`. Подробнее: **docs/MOBILE_AND_BOTS.md**.

4. **Что сделать** — зайти в игру с того же GAME_URL и по возможности раньше ботов; затем `docker compose up -d swarm` (или сначала открыть арену, потом запускать контейнеры).

## Сборка образа без compose

```bash
docker build -t slime-arena-bot:latest .
docker run -d --name slime-arena-bot \
  -e WS_URL=ws://host.docker.internal:2567 \
  -e META_URL=http://host.docker.internal:3000 \
  -e BOT_NAME=IronMan \
  slime-arena-bot:latest
```

По умолчанию в контейнере запускается рой (run-swarm). Логи: `docker logs -f slime-arena-bot`.
