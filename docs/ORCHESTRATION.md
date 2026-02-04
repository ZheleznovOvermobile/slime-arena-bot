# Оркестрация до 10k массы — только Docker

**Цель:** Cursor (агент) крутит цикл: раунды ботов в Docker → сбор данных через stats-writer → анализ → правки параметров или кода → пересборка/перезапуск → повтор, пока max mass ≥ 10 000.

Запуск ботов — **только через Docker**. Данные читаются через сервис stats-writer.

## Цикл (повторять пока max_mass < 10_000)

1. **Запустить сбор и рой**
   ```bash
   docker compose up -d stats-writer swarm
   ```
   Боты пишут в stats-writer (JSONL); при необходимости включён авто-импорт в SQLite.

2. **Дождаться раунда**
   Скажи пользователю, сколько ждать (например 5–8 мин), или смотри логи: `docker compose logs -f swarm`.

3. **Прочитать данные**
   - Сводка и анализ через сервис (с хоста):
     ```bash
     curl -s http://localhost:3005/summary
     curl -s http://localhost:3005/analysis
     ```
   - Лучший результат в артефактах (если писался скриптом в контейнере): `slimearena-data/artifacts/best.json`. БД и JSONL: `slimearena-data/db/` (см. **docs/DATA.md**).

4. **Проверить цель**
   Если max mass ≥ 10 000 — закончить, сообщить результат.

5. **Решить следующие шаги**
   - Параметры ИИ: править `.env` (AI_HUNT_RADIUS, AI_EDIBLE_MASS_RATIO, AI_DANGER_RADIUS, …). Границы — в `src/config.ts` и **docs/IMPROVEMENTS.md**.
   - Поведение: менять `src/ai/behaviourTree.ts`, blackboard; по TDD — сначала тесты в `src/ai/behaviourTree.test.ts`.

6. **Применить изменения**
   - Сохранить правки в `.env` или в коде.
   - Пересобрать и перезапустить:
     ```bash
     docker compose build swarm && docker compose up -d swarm
     ```
   - При изменении кода: `npm run validate` (на хосте, для проверки перед коммитом).

7. **Перейти к шагу 2**
   Новый раунд с обновлёнными параметрами/кодом.

## Полезные файлы

| Файл | Назначение |
|------|------------|
| `slimearena-data/artifacts/best.json` | Лучший maxMass и env (если пишется скриптом/агентом) |
| `slimearena-data/db/stats.db`, `stats.jsonl` | Сессии, срезы, max_mass (через ingest и stats-writer) |
| `src/ai/behaviourTree.ts` | Дерево решений бота |
| `src/config.ts` | AiConfig, границы параметров из ENV |
| **docs/IMPROVEMENTS.md** | Идеи по ИИ и процессу |
| **AGENTS.md** | Роли и подзадачи |

## Запуск только роя на 6 часов

Сборка и запуск сервиса swarm на 6 часов (лимит по времени задаётся в command, при необходимости изменить в docker-compose или через override):

```bash
docker compose up --build -d stats-writer swarm
```

Данные пишутся в `./slimearena-data/` (volume). Анализ — `curl http://localhost:3005/analysis`.

## Если пользователь просит «добейся 10k» / «крути оркестрацию»

Открой этот файл (**docs/ORCHESTRATION.md**) и веди цикл: запускай `docker compose up -d stats-writer swarm`, читай данные через `curl localhost:3005/analysis`, меняй `.env` или код, перезапускай swarm. Используй подзадачи из AGENTS.md по необходимости. Результат — достижение 10k массы или остановка пользователем.
