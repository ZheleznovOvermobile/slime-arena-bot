# Схемы API сервера Slime Arena (komleff/slime-arena)

Референс по MetaServer API из репозитория [komleff/slime-arena](https://github.com/komleff/slime-arena). Базовый путь MetaServer: **`/api/v1`**.

## Базовый URL

- MetaServer: `META_URL` (например `http://localhost:3000`)
- Все роуты ниже относительно базового URL: `{META_URL}/api/v1/...`

---

## 1. Авторизация (auth)

### POST /api/v1/auth/guest

Создать гостевой аккаунт **(без записи в БД)**.

**Важно:** гость не сохраняется на сервере — выдаётся только JWT. Нет «логина» гостя как постоянного аккаунта; нет клиентского API для сохранения результата гостя в лидерборд (результаты идут только через submit от MatchServer). Лидерборд на текущей реализации может вестись только для зарегистрированных пользователей (userId). Для накопления статистики ботов как гостей сервер нужно доработать (см. `docs/BOT_AUTH_AND_LEADERBOARD.md`).

**Тело:** пустое или `{}`

**Ответ 200:**
```json
{
  "guestToken": "<JWT, 7 дней>",
  "guestSubjectId": "<UUID>",
  "expiresAt": "<ISO date>"
}
```

**Использование в боте:** один раз получить и сохранять `guestToken` по имени бота; использовать для `/auth/join-token` и для claim.

---

### POST /api/v1/auth/join-token

Получить joinToken для входа в комнату Colyseus (dev / quick play, без matchmaking).

**Заголовки:** `Authorization: Bearer <guestToken или accessToken>`

**Тело (опционально):**
```json
{ "nickname": "Имя игрока" }
```

**Ответ 200:**
```json
{
  "joinToken": "<JWT, ~5 мин>",
  "expiresIn": 300
}
```

**Использование в боте:** перед каждым `client.joinOrCreate("arena", { name, classId, joinToken })` вызывать с сохранённым guestToken и `nickname: botName`. JoinToken передаётся в комнату; ArenaRoom.onAuth() проверяет его.

---

## 2. Matchmaking (опционально)

Если сервер требует вход только через matchmaking:

- **POST /api/v1/matchmaking/join** — встать в очередь  
  `Authorization: Bearer <guestToken>`, body: `{ nickname?, rating? }`
- **GET /api/v1/matchmaking/status** — статус; при `matched: true` в ответе `assignment.joinToken`, `assignment.roomHost`, `assignment.roomPort`, `assignment.matchId`

Бот может работать в режиме quick play через `/auth/join-token` без matchmaking.

---

## 3. Результаты матча (match-results)

### POST /api/v1/match-results/submit (MatchServer → MetaServer)

Вызывается **MatchServer’ом**, не клиентом. Заголовок: `Authorization: ServerToken <MATCH_SERVER_TOKEN>`.  
Тело: `MatchSummary` (matchId, mode, startedAt, endedAt, playerResults[], …). Результаты пишутся в БД и в лидерборд.

### POST /api/v1/match-results/claim (клиент)

Получить **claimToken** для матча (для последующего upgrade гостя в пользователя).

**Заголовки:** `Authorization: Bearer <guestToken или accessToken>`

**Тело:**
```json
{ "matchId": "<id матча>", "skinId": "slime_green" }
```
`skinId` опционально (для гостей).

**Ответ 200:**
```json
{
  "claimToken": "<JWT>",
  "expiresAt": "<ISO date>"
}
```

**Важно:** это не «сохранить массу в лидерборд». Результаты в лидерборд попадают из MatchServer через `submit`. Claim нужен для конвертации гостя в зарегистрированного пользователя (OAuth + claimToken).

---

## 4. Лидерборд (leaderboard)

### GET /api/v1/leaderboard

**Query (обязательно):**
- `mode`: `"total"` | `"best"` (обязательный)
- `limit`: число (по умолчанию 100, макс 100)
- `offset`: число (по умолчанию 0)

**Заголовки:** `Authorization: Bearer <token>` — опционально; если передан, в ответе добавляются `myPosition`, `myValue`, `myMatchesPlayed` (для total).

**Ответ 200:**
```json
{
  "mode": "total",
  "entries": [
    {
      "position": 1,
      "userId": "<uuid>",
      "nickname": "Игрок",
      "skinId": "slime_green",
      "value": 15000,
      "matchesPlayed": 42
    }
  ],
  "myPosition": 5,
  "myValue": 12000,
  "myMatchesPlayed": 30
}
```

Для `mode=best` в записях нет `matchesPlayed`; `value` — лучшая масса за матч.

---

## 5. Типы (shared)

- **PlayerResult:** userId?, guestSubjectId?, sessionId, placement, finalMass, killCount, deathCount, level, classId, isDead
- **MatchSummary:** matchId, mode, startedAt, endedAt, configVersion, buildVersion, playerResults[], matchStats?, guestSubjectId?

---

## Соответствие бота и сервера

| Действие бота              | Эндпоинт сервера                    | Примечание                                      |
|---------------------------|-------------------------------------|-------------------------------------------------|
| Получить «личность»       | POST /api/v1/auth/guest             | Один раз, сохранять guestToken                  |
| Токен для входа в комнату | POST /api/v1/auth/join-token        | Bearer guestToken, body { nickname }            |
| Сохранить результат       | —                                   | Нет клиентского API; результаты идут только через submit от MatchServer. Для гостя на текущем сервере сохранения в лидерборд может не быть (гость без записи в БД). |
| Claim (кнопка на сайте)   | POST /api/v1/match-results/claim    | Bearer guestToken, body { matchId }; нужен matchId. Claim — для upgrade гостя в пользователя, не для записи очков в лидерборд. |
| Лидерборд                 | GET /api/v1/leaderboard?mode=total\|best | Обязательный query `mode`                      |
