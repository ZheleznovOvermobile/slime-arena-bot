#!/usr/bin/env node
/**
 * Всё само: sprint:start (опционально) → build → запуск N ботов.
 * Использование: node scripts/run-all.cjs [N] [--sprint]
 * По умолчанию N=5. С --sprint сначала генерируется docs/SPRINT_BRIEF.md.
 * Сбор в БД: задай COLLECT_DB=1 и при необходимости STATS_DB_PATH (см. docs/RUN_SCRIPTS.md).
 */

const { spawnSync, spawn } = require("child_process");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const CLI = path.join(ROOT, "dist", "cli.js");

const args = process.argv.slice(2);
const withSprint = args.includes("--sprint");
const numArg = args.find((a) => !a.startsWith("--"));
const n = Math.min(30, Math.max(1, parseInt(numArg, 10) || 5));

console.error("[run-all] 1. Sprint brief:", withSprint ? "yes" : "skip");
if (withSprint) {
  const r = spawnSync("node", [path.join(__dirname, "sprint-brief.cjs")], { cwd: ROOT, stdio: "inherit" });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

console.error("[run-all] 2. Build");
const build = spawnSync("npm", ["run", "build"], { cwd: ROOT, stdio: "inherit" });
if (build.status !== 0) process.exit(build.status ?? 1);

console.error("[run-all] 3. Starting", n, "bots");
const children = [];
for (let i = 0; i < n; i++) {
  const child = spawn(process.execPath, [CLI, "--mode", "headless", "--index", String(i)], {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env },
  });
  const prefix = "[" + i + "] ";
  child.stdout?.on("data", (chunk) => process.stdout.write(prefix + chunk.toString()));
  child.stderr?.on("data", (chunk) => process.stderr.write(prefix + chunk.toString()));
  child.on("error", (err) => console.error(prefix, "error:", err));
  child.on("exit", (code, signal) => console.error(prefix, "exit", code ?? signal));
  children.push(child);
}

process.on("SIGINT", () => {
  console.error("[run-all] Stopping", children.length, "bots");
  children.forEach((c) => c.kill("SIGINT"));
  process.exit(0);
});
process.on("SIGTERM", () => {
  children.forEach((c) => c.kill("SIGTERM"));
  process.exit(0);
});
