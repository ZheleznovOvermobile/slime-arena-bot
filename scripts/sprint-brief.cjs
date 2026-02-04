#!/usr/bin/env node
/**
 * Хук «старт спринта»: генерирует docs/SPRINT_BRIEF.md для новой итерации улучшений бота.
 * Запуск: npm run sprint:start
 */

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const IMPROVEMENTS = path.join(ROOT, "docs/IMPROVEMENTS.md");
const OUT = path.join(ROOT, "docs/SPRINT_BRIEF.md");

function readImprovements() {
  if (!fs.existsSync(IMPROVEMENTS)) return "";
  return fs.readFileSync(IMPROVEMENTS, "utf8");
}

function getBotLogsTail(lines = 40) {
  try {
    return execSync(
      `docker logs --tail ${lines} slime-arena-bot 2>&1`,
      { encoding: "utf8", timeout: 5000 }
    );
  } catch {
    return "(контейнер slime-arena-bot не запущен или недоступен)";
  }
}

function extractTable(md) {
  const start = md.indexOf("## 4. Быстрый план");
  if (start === -1) return "";
  const afterSection = md.slice(start);
  const endMarker = afterSection.indexOf("\n---");
  const end = endMarker === -1 ? md.length : start + endMarker;
  return md.slice(start, end).trim();
}

const improvements = readImprovements();
const table = extractTable(improvements);
const logs = getBotLogsTail(40);
const date = new Date().toISOString().slice(0, 10);

const brief = `# Sprint brief — ${date}

Сгенерировано: \`npm run sprint:start\` (скрипт scripts/sprint-brief.cjs).

## Фокус этой итерации

Выбери 1–3 пункта из плана ниже и реализуй за спринт. Перед коммитом: \`npm run validate\`, пересборка Docker, проверка в игре.

${table || "См. docs/IMPROVEMENTS.md целиком."}

## Последние логи бота (для анализа)

\`\`\`
${logs}
\`\`\`

## Чеклист спринта

- [ ] Задачи из плана выше выбраны и записаны (например в TODO)
- [ ] Реализация + тесты/правки
- [ ] \`npm run validate\` проходит
- [ ] Проверка в Docker / в игре
- [ ] Коммит с осмысленным сообщением
`;

fs.writeFileSync(OUT, brief, "utf8");
console.log("Sprint brief записан: docs/SPRINT_BRIEF.md");
console.log("Открой файл и используй как контекст для новой итерации (агент/ручная работа).");
