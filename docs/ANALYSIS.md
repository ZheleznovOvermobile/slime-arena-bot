# Анализ текущего состояния Slime Arena Bot

Сводка по кодовой базе, данным и результатам стаи 20 ботов (по состоянию на 2026-02-03).

---

## 1. Что имеем

### 1.1 Код

| Компонент | Назначение |
|-----------|------------|
| **AI** | `behaviourTree.ts` — дерево (mistreevous): Idle → Flee → StayInSafeZone → PreferHunt (Hunter ≥350) → Orb → Hunt → Wander. Blackboard + конфиг из env. |
| **Стратегии** | Документация в `docs/STRATEGIES.md` (движение, тактики, классы, слоты способностей). |
| **Runner** | Headless (Colyseus WS) — основной; browser (Playwright) — для визуальной проверки. |
| **Данные** | SQLite `slimearena-data/db/stats.db`: `sessions`, `stats` (тики с phase, action, mass, kills, x, y), `max_mass` (рекорд массы на бота). Запуск только через Docker. Чтение/анализ — через сервис: \`curl -s http://localhost:3005/analysis\` (см. docs/DATA.md). |
| **Конфиг** | `AI_*` в env, `BOT_CLASS_ID` (0=Hunter, 1=Warrior, 2=Collector). Пресеты в `run-until-10k.cjs` и `run-pack-20.cjs`. |

### 1.2 Скрипты и команды

| Команда | Описание |
|---------|----------|
| Сборка | В Docker: \`docker compose build\`. На хосте для тестов: \`npm run build\`. |
| `npm test` | Сборка + тесты БТ. |
| Запуск ботов | Только через Docker: \`docker compose up -d stats-writer swarm\` (см. docs/RUN_SCRIPTS.md). |
| Анализ | \`curl -s http://localhost:3005/analysis\` после раунда. |
| Оркестрация до 10k | Цикл по docs/ORCHESTRATION.md: перезапуск swarm с новыми AI_* в .env. |

### 1.3 Данные после стаи

- **slimearena-data/artifacts/pack-run.json** — метаданные последнего запуска стаи: для каждого индекса 0..19 — имя, classId, classLabel, preset.
- **slimearena-data/db/stats.db** — накопленные сессии и срезы; `max_mass` хранит все обновления рекорда (не только последнее на бота).
- **slimearena-data/artifacts/best.json** — лучший достигнутый max mass и env по результатам run-until-10k (сейчас maxMass: 250).

---

## 2. Результаты по данным БД (после pack-20 и прошлых раундов)

### 2.1 Топ по максимальной массе (max_mass, одна запись на бота)

| Класс (по pack-run) | Ботов | Avg max mass | Max max mass |
|--------------------|-------|--------------|--------------|
| **Hunter** | 7 | 226 | 602 (Luna) |
| **Warrior** | 7 | **338** | **907** (Anna_M) |
| **Collector** | 6 | 156 | 225 |

### 2.2 По пресетам (max mass на бота)

| Пресет | Ботов | Avg | Max |
|--------|-------|-----|-----|
| **default** | 4 | **385** | **907** |
| orb_focus | 4 | 296 | 602 |
| hunt_focus | 4 | 205 | 372 |
| aggressive | 4 | 183 | 269 |
| cautious | 4 | 153 | 195 |

### 2.3 Распределение действий (таблица stats)

- **Orb** — 415 (больше всего).
- **SafeZone** — 194.
- **Idle** — 113.
- **Flee** — 55.
- **Hunt** — 1.

Фазы: Final 237, Hunt 215, Growth 213, Results 113.

**Вывод по данным:** Warrior + пресет default дают лучшие рекорды. Охота (Hunt) почти не выбирается — либо мало съедобных в радиусе, либо орбы/зоны перебивают. Collector в среднем слабее; orb_focus лучше aggressive/cautious.

---

## 3. Разрывы и риски

1. **best.json (250)** не обновляется из run-pack-20 — только run-until-10k пишет туда. Рекорд 907 есть только в `max_mass` в БД.
2. **max_mass** — несколько строк на одного бота (каждое обновление рекорда); при анализе нужно брать `MAX(mass) GROUP BY bot_name`.
3. **Hunt** редко — стоит проверить пороги `AI_EDIBLE_MASS_RATIO`, `AI_HUNT_RADIUS` и приоритет ветки PreferHunt (масса 350).
4. **Collector** без отдельной логики в БТ — только общее дерево; при желании можно добавить «орб-приоритет» для classId 2.
5. **Способности** — слоты 0/1/2 задаются в БТ по контексту (Flee, SafeZone, охота), плюс fallback по шансу в headless; кулдауны с сервера не учитываются (см. IMPROVEMENTS.md).

---

## 4. Рекомендации по следующим шагам

| Приоритет | Действие | Цель |
|-----------|----------|------|
| 1 | Сравнивать стратегии в «чистом» раунде | Перед run-pack-20 использовать \`--fresh-db\` (БД \`db/pack-run.db\`) или писать анализ только по session_id последнего раунда. |
| 2 | Увеличить долю Hunt | Поднять `AI_HUNT_RADIUS` или снизить `AI_EDIBLE_MASS_RATIO` для теста; смотреть в stats рост доли Hunt и массы. |
| 3 | Синхронизировать best.json с pack-20 | После run-pack-20 при достижении нового рекорда писать в best.json (bot_name, maxMass, preset/class). |
| 4 | Документировать формат БД | В DATA.md описать схему stats/max_mass и примеры запросов для анализа по классам/пресетам. |

---

## 5. Краткая сводка

- **Есть:** БТ с Flee/SafeZone/Orb/Hunt/Wander, классы Hunter/Warrior/Collector, пресеты, стая 20 ботов, сбор в SQLite, разбор по классам и пресетам в run-pack-20.
- **Лучше всего в данных:** Warrior + default; orb_focus на втором месте по max.
- **Слабо:** почти нет Hunt, Collector без спец-логики, best.json не отражает рекорды стаи.

Для повторного анализа после новых раундов: \`curl -s http://localhost:3005/analysis\` (сервис stats-writer в Docker). См. docs/DATA.md и docs/RUN_SCRIPTS.md.
