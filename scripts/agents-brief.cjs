#!/usr/bin/env node
/**
 * Хук «ревью/создание roles, skills, subagents»: генерирует docs/AGENTS_BRIEF.md
 * с чеклистом и путями к файлам. Запуск: npm run agents:review
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const AGENTS_MD = path.join(ROOT, "AGENTS.md");
const RULES_DIR = path.join(ROOT, ".cursor", "rules");
const OUT = path.join(ROOT, "docs", "AGENTS_BRIEF.md");

function listRules() {
  if (!fs.existsSync(RULES_DIR)) return [];
  return fs.readdirSync(RULES_DIR).filter((f) => f.endsWith(".mdc") || f.endsWith(".md"));
}

const rules = listRules();
const date = new Date().toISOString().slice(0, 10);

const brief = `# Agents brief — ${date}

Сгенерировано: \`npm run agents:review\` (скрипт scripts/agents-brief.cjs).
Используй для ревью и улучшения **ролей**, **правил (rules)**, **скиллов** и **субагентов**.

## Роли (AGENTS.md)

| Файл | Назначение |
|------|------------|
| \`AGENTS.md\` | Таблица ролей (AI, Runner, Meta, Тесты, Инфра), зоны ответственности, подзадачи |

**Чеклист**
- [ ] Роли соответствуют текущей структуре кода (файлы/зоны актуальны)
- [ ] Добавлены новые роли, если появились новые области (например отдельный «Игра/фазы»)
- [ ] В таблице указаны конкретные файлы или каталоги

## Rules (.cursor/rules)

| Файл | Назначение |
|------|------------|
${rules.map((f) => `| \`.cursor/rules/${f}\` | Правило для контекста Cursor |`).join("\n") || "| (нет .mdc/.md в .cursor/rules) | Добавить правило при необходимости |"}

**Чеклист**
- [ ] Правила покрывают архитектуру, тесты, конфиг, спринт
- [ ] globs в правиле соответствуют зонам (например \`src/**/*\`, \`docs/**/*\`)
- [ ] При появлении новых подсистем — новое правило или обновление существующего
- Создание правила: Cursor → create-rule skill или вручную \`.cursor/rules/*.mdc\`

## Skills (ссылки и скиллы Cursor)

В AGENTS.md перечислены **на что опираться** (правила проекта, IMPROVEMENTS, TDD). Отдельные Cursor Skills (SKILL.md) живут в \`~/.cursor/skills\` или \`~/.codex/skills\` и подключаются глобально.

**Чеклист**
- [ ] В AGENTS.md раздел «Skills» актуален (список правил, IMPROVEMENTS, TDD)
- [ ] При необходимости: создать проектный скилл (см. create-skill) или добавить ссылку в AGENTS.md
- [ ] Если добавили глобальный скилл для бота — упомянуть в AGENTS.md в «Skills»

## Subagents (подзадачи в AGENTS.md)

В AGENTS.md секция «Подзадачи (subagents)» задаёт контекст и цель для точечных задач (Улучши ИИ, Почини баг в headless, Добавь тест, Настрой Docker/конфиг).

**Чеклист**
- [ ] Подзадачи соответствуют реальным сценариям (что часто просишь агента делать)
- [ ] Для каждой подзадачи указаны контекст (файлы) и цель
- [ ] Добавлены новые шаблоны подзадач при появлении повторяющихся запросов

## Быстрые команды

| Действие | Команда / путь |
|----------|----------------|
| Открыть роли и подзадачи | \`AGENTS.md\` |
| Правила Cursor | \`.cursor/rules/\` |
| Создать правило | Cursor: «создай правило» (create-rule skill) |
| Создать скилл | Cursor: «создай скилл» (create-skill skill) |
| Старт спринта по коду | \`npm run sprint:start\` → \`docs/SPRINT_BRIEF.md\` |
`;

if (!fs.existsSync(path.dirname(OUT))) {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
}
fs.writeFileSync(OUT, brief, "utf8");
console.log("Agents brief записан: docs/AGENTS_BRIEF.md");
console.log("Открой файл для ревью roles, rules, skills, subagents.");