# Авторизация ботов и накопление статистики/лидерборда

Чтобы боты заходили «под собой», а результаты матчей накапливались в лидерборде на сервере, нужно согласованно настроить **сервер (MetaServer + MatchServer)** и **сервис ботов**.

---

## Ограничение для гостя на текущем сервере

По документации сервера (`docs/SERVER_API.md`):

- **auth/guest** создаёт гостя **без записи в БД** — на сервере нет постоянного «аккаунта» гостя.
- **Сохранить результат** в лидерборд клиентом нельзя — API для этого нет; результаты попадают только через **submit** от MatchServer.
- **match-results/claim** — не «сохранить очки», а получение claimToken для последующего upgrade гостя в зарегистрированного пользователя.

**Итог:** на текущей реализации сервера для **гостя** может **не быть** ни полноценного «логина» (учётки в БД), ни накопления результата в лидерборде — лидерборд может вестись только по userId (зарегистрированные пользователи). Чтобы боты накапливали статистику на сервере, нужно либо **доработать сервер** (принимать guestSubjectId в submit и писать лидерборд по нему), либо авторизовать ботов как **полноценных пользователей** (логин/пароль или OAuth, если сервер это поддерживает).

---

## Текущая схема (кратко)

- **Бот** может получать у MetaServer **guestToken** (гостевая «личность») и **joinToken** (токен для входа в комнату Colyseus).
- **guestToken** бот сохраняет в `slimearena-data/tokens/<имя_бота>.txt` и при следующих заходах использует его снова → одна и та же «личность».
- **joinToken** передаётся в `joinOrCreate("arena", { name, classId, joinToken })` или `joinById(roomId, { … joinToken })`.
- Результаты матча в лидерборд на сервере попадают **не** от клиента, а от **MatchServer** через `POST /api/v1/match-results/submit` (см. `docs/SERVER_API.md`). То есть накопление очков возможно только если MatchServer при submit передаёт идентификатор игрока (guestSubjectId/userId).

---

## Что нужно на сервере

### 1. MetaServer (API v1)

- **POST /api/v1/auth/guest**  
  Возвращает `guestToken` (JWT) и **guestSubjectId** (UUID или иной стабильный id гостя). Один и тот же guestToken → один и тот же guestSubjectId при расшифровке.

- **POST /api/v1/auth/join-token**  
  Принимает `Authorization: Bearer <guestToken>` и тело `{ nickname }`.  
  Возвращает **joinToken** (JWT), в payload которого должен быть **guestSubjectId** (или userId), чтобы MatchServer мог однозначно привязать сессию к «личности» гостя.

- **POST /api/v1/match-results/submit** (вызывает MatchServer)  
  В каждом элементе `playerResults[]` должен быть **guestSubjectId** (или userId) того игрока, чтобы MetaServer записывал результат в лидерборд именно за этого гостя и накапливал статистику по одному и тому же аккаунту.

- **GET /api/v1/leaderboard**  
  Уже отдаёт лидерборд по накопленным данным (total/best). После корректного submit с guestSubjectId боты появятся в лидерборде под своими никами.

Итого по MetaServer: выдача guestToken с guestSubjectId, выдача joinToken с guestSubjectId внутри, приём submit с guestSubjectId в каждом PlayerResult и накопление лидерборда по этому id.

### 2. MatchServer (Colyseus / комната arena)

- **onAuth(options)**  
  В options приходит **joinToken** от клиента (бот передаёт его при join).  
  Нужно:
  - проверить JWT (подпись, срок);
  - извлечь из payload **guestSubjectId** (или userId);
  - сохранить этот id в сессии/игроке (например, в `session.metadata.guestSubjectId` или в состоянии игрока).

- **По окончании матча (submit)**  
  При вызове MetaServer `POST /api/v1/match-results/submit` в **MatchSummary** для каждого игрока в **playerResults[]** передавать:
  - **guestSubjectId** (или userId), взятый из сессии этого игрока (из onAuth);
  - sessionId, placement, finalMass, killCount и т.д. — как уже есть.

Без передачи guestSubjectId в submit MetaServer не сможет привязать результат к гостю, и накопление в лидерборде для ботов не заработает.

---

## Что нужно в сервисе ботов

Уже реализовано:

1. **Получение и хранение guestToken**  
   При первом заходе: `POST /api/v1/auth/guest` → сохраняем ответ в `slimearena-data/tokens/<имя_бота>.txt` (имя санитизируется, поддерживается кириллица). При следующих заходах используем сохранённый токен.

2. **Получение joinToken перед каждым входом в комнату**  
   `POST /api/v1/auth/join-token` с `Authorization: Bearer <guestToken>` и `{ nickname: botName }` → получаем joinToken и передаём его в `joinOrCreate("arena", { name, classId, joinToken })` или `joinById(roomId, { … joinToken })`.

3. **Один гость = один бот**  
   У каждого бота своё имя (например, из `botNames` по индексу). Один файл токена на имя → одна стабильная «личность» в рамках сервера.

Что нужно **настроить**:

1. **META_URL**  
   В окружении ботов (`.env` или `environment` в docker-compose) должен быть задан **META_URL** — базовый URL MetaServer (например `http://host:3000`).  
   Если META_URL не задан или пустой, боты подключаются без токена и без привязки к гостю на сервере.

2. **Доступ к MetaServer из контейнера**  
   В docker-compose для сервисов, где крутятся боты (swarm, room-filler и т.д.), нужно либо задать META_URL на хост (например `http://host.docker.internal:3000`), либо на внутреннее имя сервиса, если MetaServer в той же сети.

3. **Volume с данными бота**  
   Каталог `./slimearena-data` должен быть смонтирован в контейнер (как в docker-compose), чтобы `slimearena-data/tokens/` сохранялся между перезапусками и боты не теряли свои guestToken.

4. **USE_MATCHMAKING**  
   Для «quick play» и накопления по гостю достаточно входа по join-token (как сейчас при USE_MATCHMAKING=0). Matchmaking не обязателен.

Итого по ботам: включить Meta-авторизацию через **META_URL**, убедиться в доступности MetaServer и в том, что volume `./slimearena-data` смонтирован — тогда боты будут заходить под стабильным гостем; накопление в лидерборде станет возможным после доработки сервера (submit с guestSubjectId).

---

## Чеклист

| Где | Действие |
|-----|----------|
| **MetaServer** | auth/guest возвращает guestSubjectId; join-token выдаёт JWT с guestSubjectId; submit принимает playerResults[].guestSubjectId и пишет лидерборд по нему. |
| **MatchServer** | onAuth расшифровывает joinToken, сохраняет guestSubjectId в сессии; в submit передаёт guestSubjectId в каждом PlayerResult. |
| **Сервис ботов** | META_URL задан; volume ./slimearena-data смонтирован; боты используют getRoomJoinToken и сохраняют guestToken (уже реализовано). |

После этого боты будут авторизоваться как гости с постоянным guestSubjectId, а их результаты будут попадать в лидерборд и накапливаться под своими никами.

---

## Варианты, если сервер не поддерживает гостей в лидерборде

1. **Доработать сервер:** в submit принимать **guestSubjectId** в каждом PlayerResult и писать лидерборд по этому id (а не только по userId). Тогда боты как гости смогут накапливать статистику.
2. **Авторизовать ботов как пользователей:** если на сервере есть логин/пароль или OAuth — завести для каждого бота (или пула ботов) учётку и использовать accessToken вместо guestToken. Тогда результаты будут накапливаться по userId.
3. **Статистика только на стороне ботов:** продолжать собирать данные в `stats.jsonl` / `stats.db` через stats-writer и ingest; лидерборд на сервере для ботов не использовать.

4. **API создания и авторизации ботов:** реализовать на сервере API по спецификации `docs/SERVER_DEVELOPER_BOT_AUTH.md` (POST /api/v1/bots, POST /api/v1/bots/auth). Тогда боты смогут регистрироваться, авторизоваться и накапливать результаты в лидерборде; клиент в сервисе ботов уже поддерживает этот API (при наличии META_URL сначала пробует bot auth, при неудаче — гостевой поток).
