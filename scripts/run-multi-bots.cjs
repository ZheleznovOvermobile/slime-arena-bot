#!/usr/bin/env node
/**
 * Запуск N инстансов бота с разными никами (--index 0..N-1).
 * Использование: node scripts/run-multi-bots.cjs [N] [--ab]
 * По умолчанию N=5. Каждый бот — отдельный процесс (node dist/cli.js --mode headless --index i).
 * --ab: A/B тест — первая половина control, вторая treatment (у treatment доп. env для усиления охоты).
 * Сбор в БД: задай COLLECT_DB=1 и при необходимости STATS_DB_PATH (по умолчанию slimearena-data/db/stats.db).
 */

const { spawn } = require("child_process");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const CLI = path.join(ROOT, "dist", "cli.js");

const args = process.argv.slice(2).filter((a) => a !== "--ab");
const useAb = process.argv.includes("--ab");
const n = Math.min(30, Math.max(1, parseInt(args[0], 10) || 5));

const TREATMENT_ENV = {
  AI_HUNT_TACTIC_MASS: "180",
  AI_HUNT_RADIUS: "550",
  AI_EDIBLE_MASS_RATIO: "0.88",
};

function getVariant(i) {
  return useAb && i >= n / 2 ? "treatment" : "control";
}

console.error("[multi] Starting", n, "bots (headless, names by --index 0.." + (n - 1) + ")" + (useAb ? " | A/B: control / treatment" : ""));
console.error("[multi] Build first: npm run build");

const children = [];

for (let i = 0; i < n; i++) {
  const variant = getVariant(i);
  const env = {
    ...process.env,
    STATS_VARIANT: variant,
    ...(variant === "treatment" ? TREATMENT_ENV : {}),
  };
  const child = spawn(
    process.execPath,
    [CLI, "--mode", "headless", "--index", String(i)],
    {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "pipe"],
      env,
    }
  );
  const prefix = "[" + i + "] ";
  child.stdout?.on("data", (chunk) => process.stdout.write(prefix + chunk.toString()));
  child.stderr?.on("data", (chunk) => process.stderr.write(prefix + chunk.toString()));
  child.on("error", (err) => console.error(prefix, "error:", err));
  child.on("exit", (code, signal) => {
    console.error(prefix, "exit", code ?? signal);
  });
  children.push(child);
}

process.on("SIGINT", () => {
  console.error("[multi] Stopping", children.length, "bots");
  children.forEach((c) => c.kill("SIGINT"));
  process.exit(0);
});
process.on("SIGTERM", () => {
  children.forEach((c) => c.kill("SIGTERM"));
  process.exit(0);
});
