#!/usr/bin/env node
/**
 * Копирует post-merge хук в .git/hooks.
 * После git pull будет выводиться напоминание: npm run sprint:start
 * Запуск: npm run sprint:install-hook
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const HOOK_SOURCE = path.join(ROOT, "scripts", "git-hooks", "post-merge");
const HOOK_DIR = path.join(ROOT, ".git", "hooks");
const HOOK_DEST = path.join(HOOK_DIR, "post-merge");

if (!fs.existsSync(path.join(ROOT, ".git"))) {
  console.error("Не найден каталог .git. Запускайте из корня репозитория.");
  process.exit(1);
}

if (!fs.existsSync(HOOK_SOURCE)) {
  console.error("Не найден скрипт хука:", HOOK_SOURCE);
  process.exit(1);
}

try {
  if (!fs.existsSync(HOOK_DIR)) {
    fs.mkdirSync(HOOK_DIR, { recursive: true });
  }
  fs.copyFileSync(HOOK_SOURCE, HOOK_DEST);
  fs.chmodSync(HOOK_DEST, 0o755);
  console.log("Хук установлен: .git/hooks/post-merge");
  console.log("После git pull: напоминания про npm run sprint:start и npm run agents:review");
} catch (err) {
  console.error("Ошибка установки хука:", err.message);
  process.exit(1);
}
