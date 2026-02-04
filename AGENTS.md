# Роли и подзадачи для разработки бота

Используй при распределении работы (в т.ч. subagents) и в правилах Cursor.

## Роли

| Роль | Область | Файлы / зона |
|------|--------|---------------|
| **AI / стратегия** | Поведенческое дерево, пороги, новые действия и условия | `src/ai/` (blackboard, behaviourTree, strategy), `src/config.ts` (AiConfig) |
| **Runner** | Подключение, тик, переподключение, сбор state | `src/runner/headless.ts`, `src/runner/browser.ts` |
| **Meta / сеть** | Join token, MetaServer API | `src/meta/client.ts` |
| **Тесты** | Unit-тесты БТ, сценарии (мок state → ожидаемый output) | `src/ai/*.test.ts`, при необходимости `tests/` |
| **Инфра** | Docker, конфиг, документация | `Dockerfile`, `docker-compose.yml`, `.env.example`, `README.md`, `docs/` |

## Skills (на что опираться)

- **Правила проекта** — `.cursor/rules/slime-arena-bot.mdc`: архитектура, где что лежит, как запускать и тестировать.
- **Улучшения** — `docs/IMPROVEMENTS.md`: список улучшений ИИ и процесса (P0/P1/P2).
- **TDD** — при изменении БТ или стратегии: сначала дописать/обновить тест в `behaviourTree.test.ts`, потом менять код.

## Оркестрация до 10k массы (Cursor ведёт цикл)

**Cursor Agent — оркестратор.** При запросе «добейся 10k», «крути оркестрацию», «оркестрируй агентами до 10k» — открыть \`docs/ORCHESTRATION.md\` и вести цикл от своего имени: **запуск только через Docker** (\`docker compose up -d stats-writer swarm\`), чтение данных через сервис (\`curl http://localhost:3005/analysis\`) и при необходимости \`slimearena-data/artifacts/best.json\`, \`slimearena-data/db/\`; решение следующих шагов (параметры ИИ в .env или правки кода); пересборка/перезапуск контейнеров; повтор до max mass ≥ 10 000. Использовать подзадачи из этого файла по необходимости. Оркестрация по умолчанию — агент Cursor по docs/ORCHESTRATION.md.

## Хуки

- **Спринт (код):** \`npm run sprint:start\` — генерирует \`docs/SPRINT_BRIEF.md\` (план из IMPROVEMENTS + логи бота + чеклист). Контекст для следующей итерации по коду.
- **Роли / rules / skills / subagents:** \`npm run agents:review\` — генерирует \`docs/AGENTS_BRIEF.md\` с чеклистом для ревью и создания ролей, правил Cursor, скиллов и шаблонов подзадач. Запускать при изменении структуры проекта или по мере необходимости.

## Подзадачи (subagents)

- **«Улучши ИИ»** — дать контекст: `src/ai/`, `docs/IMPROVEMENTS.md`, правило slime-arena-bot; цель — конкретный пункт из IMPROVEMENTS (например, умные способности или жадное движение к safe zone).
- **«Почини баг в headless»** — контекст: `src/runner/headless.ts`, правило; воспроизведение по логам/статам.
- **«Добавь тест»** — контекст: `src/ai/behaviourTree.test.ts`, текущая логика в `behaviourTree.ts`; сценарий: входной blackboard → ожидаемые lastAction и направление.
- **«Настрой Docker/конфиг»** — контекст: `Dockerfile`, `.env.example`, `README.md`; без изменения секретов в коде.

## Чеклист перед коммитом

- [ ] `npm run build` без ошибок
- [ ] `npm test` проходит
- [ ] Новые пороги/переменные добавлены в `.env.example` с комментарием
