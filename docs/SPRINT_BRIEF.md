# Sprint brief — 2026-02-03

Сгенерировано: `npm run sprint:start` (скрипт scripts/sprint-brief.cjs).

## Фокус этой итерации

Выбери 1–3 пункта из плана ниже и реализуй за спринт. Перед коммитом: `npm run validate`, пересборка Docker, проверка в игре.

## 4. Быстрый план внедрения

| Приоритет | Что сделать | Результат |
|-----------|-------------|-----------|
| P0 | Конфиг порогов (DANGER_RATIO, радиусы) в .env | Тюнинг без пересборки |
| P0 | Переподключение при onLeave/onError | Бот не падает при обрыве |
| P1 | Лог текущего действия (Flee/Orb/Hunt/Wander/SafeZone) в [stats] | Понятно, что делает бот |
| P1 | Unit-тесты на стратегию (мок state → ожидаемый output) | Регрессии при правках БТ |
| P2 | Умное использование способностей (щит при низкой массе) | Лучше выживание |
| P2 | Более жадное движение к safe zone в Final | Меньше потери массы в финале |

Если хочешь, могу расписать конкретные шаги/патчи по любому пункту (например, только P0 + P1).

## Последние логи бота (для анализа)

```
[heartbeat] tick
[stats] {"t":1770095739,"phase":"Hunt","place":null,"action":"Orb","mass":100,"kills":0,"x":-476,"y":166,"orbs":15,"players":2}
[heartbeat] tick
[stats] {"t":1770095754,"phase":"Hunt","place":null,"action":"Orb","mass":100,"kills":0,"x":-476,"y":166,"orbs":15,"players":2}
[heartbeat] tick
[heartbeat] tick
[stats] {"t":1770095769,"phase":"Final","place":null,"action":"SafeZone","mass":100,"kills":0,"x":-476,"y":166,"orbs":15,"players":2}
[heartbeat] tick
[stats] {"t":1770095784,"phase":"Final","place":null,"action":"SafeZone","mass":100,"kills":0,"x":-476,"y":166,"orbs":15,"players":2}
[heartbeat] tick
[heartbeat] tick
[stats] {"t":1770095799,"phase":"Results","place":null,"action":"Idle","mass":100,"kills":0,"x":-476,"y":166,"orbs":15,"players":1}
[heartbeat] tick
[stats] {"t":1770095814,"phase":"Growth","place":null,"action":"Orb","mass":100,"kills":0,"x":227,"y":357,"orbs":15,"players":1}
[heartbeat] tick
[heartbeat] tick
[stats] {"t":1770095829,"phase":"Growth","place":null,"action":"Orb","mass":100,"kills":0,"x":227,"y":357,"orbs":15,"players":1}
[heartbeat] tick
[stats] {"t":1770095844,"phase":"Hunt","place":null,"action":"Orb","mass":100,"kills":0,"x":227,"y":357,"orbs":15,"players":2}
[heartbeat] tick
[heartbeat] tick
[stats] {"t":1770095859,"phase":"Hunt","place":null,"action":"Orb","mass":100,"kills":0,"x":227,"y":357,"orbs":24,"players":3}
[heartbeat] tick
[stats] {"t":1770095874,"phase":"Final","place":null,"action":"SafeZone","mass":100,"kills":0,"x":227,"y":357,"orbs":32,"players":2}
[heartbeat] tick
[heartbeat] tick
[stats] {"t":1770095889,"phase":"Final","place":null,"action":"SafeZone","mass":100,"kills":0,"x":227,"y":357,"orbs":40,"players":3}
[heartbeat] tick
[stats] {"t":1770095904,"phase":"Results","place":null,"action":"Idle","mass":100,"kills":0,"x":227,"y":357,"orbs":40,"players":2}
[heartbeat] tick
[heartbeat] tick
[stats] {"t":1770095919,"phase":"Growth","place":null,"action":"Orb","mass":100,"kills":0,"x":386,"y":516,"orbs":15,"players":2}
[heartbeat] tick
[stats] {"t":1770095934,"phase":"Growth","place":null,"action":"Orb","mass":100,"kills":0,"x":386,"y":516,"orbs":15,"players":2}
[heartbeat] tick
[heartbeat] tick
[stats] {"t":1770095949,"phase":"Hunt","place":null,"action":"Orb","mass":100,"kills":0,"x":386,"y":516,"orbs":15,"players":2}
[heartbeat] tick
[stats] {"t":1770095964,"phase":"Hunt","place":null,"action":"Orb","mass":100,"kills":0,"x":386,"y":516,"orbs":15,"players":2}
[heartbeat] tick

```

## Чеклист спринта

- [ ] Задачи из плана выше выбраны и записаны (например в TODO)
- [ ] Реализация + тесты/правки
- [ ] `npm run validate` проходит
- [ ] Проверка в Docker / в игре
- [ ] Коммит с осмысленным сообщением
