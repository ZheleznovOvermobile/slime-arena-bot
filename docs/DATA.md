# Данные: структура и работа через сервис

## Структура каталогов (по смыслу)

Корень данных задаётся **SLIMEARENA_DATA_DIR** (по умолчанию \`slimearena-data\`). Внутри:

| Каталог / файлы | Назначение |
|------------------|------------|
| **db/** | БД и потоковый лог: \`stats.db\`, \`pack-run.db\`, \`stats-writer.db\`, \`watch.db\`, \`stats.jsonl\` (и ротации \`.1\`, \`.2\`). |
| **artifacts/** | Артефакты раундов и оркестрации: \`best.json\`, \`pack-run.json\`, \`last-round.json\`, \`cursor-agent-brief.md\`, \`agent-next-env.json\`, \`analyze-agent-brief.md\`, \`leaderboard.json\`. |
| **tokens/** | Токены гостя (по одному файлу на бота). |
| **bots/** | Учётные записи ботов (botId, secret), если используется Bot Auth API. |
| **bot-name-0.txt**, … | Постоянные имена ботов по индексу (в корне данных). |

В Docker volume \`./slimearena-data:/app/slimearena-data\` — те же пути в контейнере.

## Работа с данными через сервис (рекомендуется)

**Чтение и анализ данных** выполняются через **сервис stats-writer** (порт 3005), а не прямым доступом к файлам. Так один контейнер отдаёт сводки по БД и JSONL.

| Действие | Как |
|----------|-----|
| Проверка и сводка | \`curl -s http://localhost:3005/health\`, \`curl -s http://localhost:3005/summary\` |
| Анализ (max mass, A/B, действия, фазы) | \`curl -s http://localhost:3005/analysis\` |
| Последние события | \`curl -s "http://localhost:3005/lines?n=50"\` |

Сервис stats-writer запускается через Docker (см. **docs/RUN_SCRIPTS.md**). Прямой доступ к \`slimearena-data/db/*.db\` и \`artifacts/*\` — только для отладки или скриптов внутри контейнера.

## Куда что сохраняется

| Кто / режим | Куда | Что |
|-------------|------|-----|
| **stats-writer** (Docker) | \`slimearena-data/db/stats.jsonl\` | Строки JSONL. Ротация: \`stats.jsonl.1\`, \`.2\`, … |
| **Боты (headless)** | При writer — POST на \`STATS_WRITER_URL\` | При \`COLLECT_DB=1\` ещё пишут в \`STATS_DB_PATH\` (SQLite). |
| **Импорт (ingest)** | \`slimearena-data/db/stats-writer.db\` | SQLite после \`npm run stats:ingest\` или авто-импорт по окончании раунда. |
| **Токены** | \`slimearena-data/tokens/<имя>.txt\` | guestToken (tokenStorage). |
| **Имена по индексу** | \`slimearena-data/bot-name-0.txt\`, … | Постоянное имя бота (botNamesPersist). |
| **Скрипты раундов** | \`slimearena-data/db/stats.db\`, \`pack-run.db\`; \`slimearena-data/artifacts/best.json\`, \`pack-run.json\` и др. | БД и метаданные раундов. |
| **Наблюдатель за игроком** | \`slimearena-data/db/watch.db\` | Срезы игрока (\`WATCH_PLAYER_NAME\`). Таблицы \`watch_sessions\`, \`watch_snapshots\`. |
| **room-discovery** | HTTP :3006 | Сервис «у кого в какой комнате»: POST /report, GET /room?player=… |
| **Проверка наблюдателя** | В контейнере watch-player; при необходимости запрос к room-discovery | Зашёл ли игрок в комнату, идёт ли запись в \`WATCH_DB_PATH\`. |

### Где и как хранится информация наблюдателя (не затирается)

- **Файл:** \`./slimearena-data/db/watch.db\` (или путь из \`WATCH_DB_PATH\`). В Docker тот же файл на хосте за счёт volume.
- **Когда пишется:**
  - **watch_sessions** — одна строка при каждом входе наблюдателя в комнату (\`startSession(roomId)\`).
  - **watch_snapshots** — одна строка примерно **каждые 15 секунд** (\`WATCH_INTERVAL_MS\`), только если в комнате найден игрок с именем \`WATCH_PLAYER_NAME\`. При выходе из комнаты вызывается \`endSession\` (обновляется \`ended_at\` у сессии).
- **Затирание:** в коде проекта **нет** удаления или очистки БД наблюдателя. Используются только \`CREATE TABLE IF NOT EXISTS\` и \`INSERT\`; старые данные не удаляются. Скрипт \`run-pack-20 --fresh-db\` трогает только \`slimearena-data/db/pack-run.db\`.
- **Чтобы не потерять данные:** сделай резервную копию файла (например \`cp slimearena-data/db/watch.db slimearena-data/db/backups/watch-$(date +%Y%m%d).db\`). Каталог \`slimearena-data/\` целиком в \`.gitignore\` — в репозиторий не попадёт, хранится только локально.

**Проверка:** после \`docker compose up -d\` на хосте: \`./slimearena-data/db/stats.jsonl\` (stats-writer), при остановке swarm — \`./slimearena-data/db/stats-writer.db\` (ingest при \`STATS_AUTO_INGEST=1\`). Токены и имена — \`./slimearena-data/tokens/\`, \`./slimearena-data/bot-name-*.txt\`.

## Single-writer JSONL (для Docker volume)

Чтобы избежать гонок записи в общий файл на volume, есть режим single-writer:
- сервис `scripts/stats-writer.cjs` принимает POST и пишет **одной очередью** в `slimearena-data/db/stats.jsonl`;
- боты отправляют события, если задан `STATS_WRITER_URL`.

### Эндпоинты сервиса stats-writer (порт 3005)

| Метод | URL | Описание |
|-------|-----|----------|
| GET | `/` или `/health` | Health: `{ ok, service, path }` |
| GET | `/lines?n=100` | Последние N строк из `db/stats.jsonl`. Ответ: `{ count, lines }` |
| GET | `/summary` | Сводка: `sessions`, `statsRows`, `maxMass` (топ-50). Нужен ingest. |
| GET | `/analysis` | Полный анализ: max mass по боту, по вариантам A/B, действия, фазы. Опция `?db=путь` — другая БД. |

Примеры:

```bash
curl -s http://localhost:3005/health
curl -s "http://localhost:3005/lines?n=20"
curl -s http://localhost:3005/summary
curl -s http://localhost:3005/analysis
```

Из другого контейнера: \`http://stats-writer:3005/analysis\`. URL задаётся **STATS_SERVICE_URL** (по умолчанию \`http://localhost:3005\`).

Переменные:
- `STATS_WRITER_URL` — URL сервиса (например `http://stats-writer:3005`)
- `STATS_WRITER_TIMEOUT_MS` — таймаут запроса (мс)
- `STATS_WRITER_PATH` — путь файла для сервиса (в контейнере)
- `STATS_WRITER_DB_PATH` — путь БД для импорта JSONL
- `STATS_WRITER_ROTATE_MB` — размер файла для ротации (MB)
- `STATS_WRITER_ROTATE_KEEP` — сколько файлов ротации хранить
- `STATS_AUTO_INGEST` — автo‑импорт JSONL → SQLite после раунда (1/true)

Формат JSONL (одна строка = одно событие):
- `session_start`: старт сессии (`botName`, `classId`, `presetName`, `sessionId`, `variant` для A/B)
- `stats`: срезы статистики (`entry` как в таблице `stats`)
- `max_mass`: новый рекорд массы (`mass`)
- `session_end`: завершение сессии (`reason`, `finalMass`, `finalPlace`, `variant`)

## Импорт JSONL в SQLite

Чтобы использовать стандартные отчёты (`analyze:stats`), импортируй JSONL в SQLite:

```bash
npm run stats:ingest -- --jsonl ./slimearena-data/db/stats.jsonl --db ./slimearena-data/db/stats-writer.db
```

Далее — через сервис (рекомендуется) или по файлу:

```bash
curl -s http://localhost:3005/analysis
# Или по файлу внутри контейнера: node scripts/analyze-stats.cjs ./slimearena-data/db/stats-writer.db
```

**Постоянные имена ботов:** для накопления результата по одному нику при перезапусках используется файл по индексу: \`slimearena-data/bot-name-0.txt\`, \`slimearena-data/bot-name-1.txt\`, … При первом запуске с \`--index N\` берётся имя из списка (\`src/botNames.ts\`) и сохраняется; при следующих запусках с тем же индексом читается то же имя. Сервер различает ботов по guestToken, суффиксы в никах не используются. Чтобы перейти на «чистые» ники после старых запусков с суффиксами, удалите \`slimearena-data/bot-name-*.txt\` (и при необходимости \`slimearena-data/tokens/*\`).

**Токен сервера (зачёт на сервере):** чтобы сервер воспринимал бота как «того же игрока», используется MetaServer API v1: сначала \`POST /api/v1/auth/guest\` (если токена ещё нет), затем \`POST /api/v1/auth/join-token\` с Bearer guestToken. **guestToken** (долгоживущий) сохраняется в \`slimearena-data/tokens/<имя_бота>.txt\`; при следующих подключениях по нему запрашивается свежий joinToken для комнаты. Схемы API: \`docs/SERVER_API.md\`.

**Чистый раунд стаи:** при запуске скрипта run-pack-20 с \`--fresh-db\` (в контейнере при необходимости) используется \`slimearena-data/db/pack-run.db\` (перед раундом очищается). Анализ и обновление \`artifacts/best.json\` — по этому файлу.

**A/B тест:** вариант бота (\`control\` / \`treatment\`) задаётся через \`BOT_VARIANT\` или \`STATS_VARIANT\` и пишется в \`sessions.variant\` и в JSONL. Сравнение по вариантам:
- \`node scripts/run-pack-20.cjs --ab [--fresh-db]\` — 10 ботов control, 10 treatment (у treatment усилена охота: \`AI_HUNT_TACTIC_MASS=180\`, \`AI_HUNT_RADIUS=550\` и др.). В \`pack-run.json\` у каждого бота поле \`variant\`.
- В контейнере при необходимости: \`node scripts/run-multi-bots.cjs 20 --ab\` — первая половина control, вторая treatment.
Сервис \`/analysis\` выводит блок «По вариантам (A/B)» по \`pack-run.json\` и при наличии \`sessions.variant\` — «По вариантам (из БД)» и «Действия по вариантам».

## Агент подбора параметров

При запуске \`run-until-10k.cjs\` (в контейнере при необходимости) после каждого раунда может вызываться **скрипт** \`scripts/agent-params.cjs\`: читает \`slimearena-data/artifacts/best.json\`, \`last-round.json\` и при необходимости БД (\`stats\`); при новом рекорде сохраняет env в \`artifacts/best.json\`, иначе мутирует лучший или случайный env в заданных границах; при доминировании Orb/Hunt слегка сдвигает hunt/edible. Выдаёт следующий набор AI_* на stdout (JSON). Это не Cursor IDE — просто Node-скрипт в репо.

**Cursor CLI:** при \`--cursor-agent\` после раунда дополнительно вызывается \`agent chat\`: бриф в \`slimearena-data/artifacts/cursor-agent-brief.md\`, ответ — \`slimearena-data/artifacts/agent-next-env.json\`. Если CLI нет или файл не создан — используется вывод \`agent-params.cjs\`.

## Схема

- **sessions** — сессии бота (каждое подключение/переподключение = новая сессия)
  - `id`, `bot_name`, `started_at`, `ended_at`
  - Для корректировки поведения (добавляются миграцией при первом открытии БД):
    - `class_id` (0=Hunter, 1=Warrior, 2=Collector) — из `BOT_CLASS_ID`
    - `preset_name` — из `STATS_PRESET` (передаётся скриптами run-pack-20, run-until-10k)
    - `colyseus_session_id` — id сессии в комнате (для отладки)
    - `variant` — вариант A/B теста (`control`, `treatment`), из `BOT_VARIANT` / `STATS_VARIANT`
    - при завершении: `end_reason` (например `leave_4002`), `final_phase`, `final_mass`, `final_place`
- **stats** — срезы раз в ~15 с (то же, что в логе `[stats]`)
  - `session_id`, `t` (unix sec), `phase`, `place`, `action`, `mass`, `kills`, `x`, `y`, `orbs`, `players`
  - расширение: `danger_count`, `nearest_danger_dist`, `nearest_orb_dist`, `safe_zone_dist`, `in_safe_zone`
- **max_mass** — каждое новое рекордное значение массы по нику
  - `bot_name`, `mass`, `at` (unix ms)

## Примеры запросов (sqlite3)

```bash
sqlite3 slimearena-data/db/stats.db
```

- Максимальная масса по нику:
  ```sql
  SELECT bot_name, MAX(mass) AS max_mass FROM max_mass GROUP BY bot_name ORDER BY max_mass DESC;
  ```
- Последние срезы по сессии:
  ```sql
  SELECT s.t, s.phase, s.place, s.mass, s.action FROM stats s
  JOIN sessions sess ON s.session_id = sess.id
  WHERE sess.bot_name = 'Viktor_R' ORDER BY s.t DESC LIMIT 20;
  ```
- Динамика массы по времени (по одной сессии):
  ```sql
  SELECT s.t, s.mass FROM stats s WHERE session_id = 1 ORDER BY s.t;
  ```
- Распределение действий (частота Flee/Orb/Hunt/SafeZone/Idle):
  ```sql
  SELECT action, COUNT(*) AS c FROM stats GROUP BY action ORDER BY c DESC;
  ```
- Распределение по фазам:
  ```sql
  SELECT phase, COUNT(*) AS c FROM stats GROUP BY phase ORDER BY c DESC;
  ```

## Анализ после стаи

**Анализ через сервис (рекомендуется):** \`curl -s http://localhost:3005/analysis\` — max mass по боту, по вариантам A/B, действия, фазы. Запуск stats-writer — через Docker (см. **docs/RUN_SCRIPTS.md**).

Внутри контейнера при отладке: \`node scripts/analyze-stats.cjs [путь/к/stats.db]\` (по умолчанию \`slimearena-data/db/stats.db\`; для чистого раунда — \`pack-run.db\`). С флагом \`--agent\` формируется бриф в \`slimearena-data/artifacts/analyze-agent-brief.md\` и вызывается Cursor CLI (\`agent chat\`).
