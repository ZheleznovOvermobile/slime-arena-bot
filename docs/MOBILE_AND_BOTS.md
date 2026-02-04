# Почему с мобилки не видно ботов

## Как подключаются боты

При **USE_MATCHMAKING=0** (по умолчанию в docker-compose и скриптах):

1. Бот запрашивает у MetaServer **join token** (POST /api/v1/auth/join-token).
2. Подключается к **Colyseus** (WS_URL, обычно `ws://host:2567`).
3. Вызывает **joinOrCreate("arena", { name, classId, joinToken })**.

В итоге бот попадает в комнату с именем **"arena"**. Какую именно — решает сервер Colyseus: одна общая комната на всех или новая комната на каждый вызов.

При **USE_MATCHMAKING=1** бот идёт в очередь matchmaking (POST /api/v1/matchmaking/join, опрос status), получает **roomId + joinToken** и делает **joinById(roomId)**. Комната выдаётся матчмейкингом.

## Почему мобильный клиент может быть не в той же комнате

1. **Разный способ входа**
   - Боты: **прямой** вход — joinOrCreate("arena") с joinToken (quick play).
   - Мобильный клиент: часто использует **matchmaking** (очередь → выданная комната → joinById).  
   Если сервер создаёт отдельные комнаты для matchmaking и для прямого joinOrCreate("arena"), боты и мобильные игроки оказываются в **разных** комнатах.

2. **Разные комнаты по типу клиента**
   - Сервер может разделять игроков по платформе (мобильный / десктоп), по roomName или по опциям при join. Тогда мобильный и боты не встречаются.

3. **Одна комната, но мобильный не в неё**
   - Если у Colyseus одна глобальная комната "arena" и все joinOrCreate("arena") попадают в неё, то мобильный должен заходить **так же** — joinOrCreate("arena") с тем же WS_URL и joinToken (quick play), а не через отдельный matchmaking-путь.

## Что проверить

- **Сервер (Slime Arena / Colyseus):**
  - Есть ли одна общая комната "arena" для всех, или комната создаётся под каждое подключение / под matchmaking?
  - Не разделяются ли мобильные и десктопные клиенты по разным комнатам или разным roomName?

- **Мобильный клиент:**
  - Какой способ входа: matchmaking (очередь) или быстрый вход (quick play / direct join)?
  - При быстром входе вызывается ли тот же joinOrCreate("arena") к тому же WS_URL с joinToken от MetaServer?

- **Боты:**
  - Сейчас по умолчанию **USE_MATCHMAKING=0** — прямой joinOrCreate("arena"). Чтобы боты могли попадать в комнаты, которые раздаёт matchmaking (и туда же мобильные), можно попробовать **USE_MATCHMAKING=1** у ботов. Тогда боты и мобильные будут в одной очереди матчмейкинга — при условии, что сервер не разделяет их по платформе.

## Режим «боты везде»: room-filler

Чтобы **боты были во всех комнатах** (и с браузера, и с мобилки, и из matchmaking):

1. Запусти **room-filler** — он опрашивает Colyseus `getAvailableRooms("arena")` и в **каждую** найденную комнату подключает N ботов через `joinById(roomId)`.
2. Любой клиент (браузер, мобильный, matchmaking) попадает в какую-то комнату "arena"; filler увидит её при следующем опросе и добавит ботов.

**Запуск (только через Docker):** в `docker-compose.yml` есть сервис **room-filler**:
```bash
docker compose up -d room-filler
# или room-filler + swarm: боты и в новых комнатах (filler), и в одной общей (swarm)
docker compose up -d room-filler swarm
```
Параметры (BOTS_PER_ROOM, ROOM_FILLER_POLL_MS) — в `.env` или в `environment` сервиса в docker-compose.

Переменные: `WS_URL`, `META_URL`, `BOTS_PER_ROOM` (по умолчанию 5), `ROOM_FILLER_POLL_MS` (15000). Боты получают `ROOM_ID` и делают `joinById(roomId)` — см. `src/runner/headless.ts` (ветка при `config.roomId`).

## Итог

Обычно «с мобилки ботов нет» из‑за того, что **мобильный заходит через matchmaking в одни комнаты, а боты — прямым joinOrCreate("arena") в другие**. Режим **room-filler** решает это: боты подключаются в **каждую** комнату "arena", поэтому откуда бы ни зашёл игрок — в его комнате появятся боты после ближайшего опроса (15 с по умолчанию).
