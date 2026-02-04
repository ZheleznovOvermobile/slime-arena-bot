#!/usr/bin/env node
/**
 * Рой ботов: N процессов (по умолчанию 20), сбор в БД, автоперезапуск при падении.
 * Рекомендуется для ~10 игроков на комнату и матча 180 с: N=10, BOT_STAGGER_MS=20000 (новый бот раз в 20 с).
 * Классы по кругу: 0 Hunter, 1 Warrior, 2 Collector.
 * Использование: node scripts/run-swarm.cjs [N] [--ab] [--infinite] [--hours H]
 * --ab: A/B тест — первая половина control, вторая treatment (у treatment доп. env для охоты).
 * ENV: COLLECT_DB, STATS_WRITER_URL, BOT_FIRST_DELAY_MS, BOT_STAGGER_MS.
 */

const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");

const ROOT = path.resolve(__dirname, "..");
const CLI = path.join(ROOT, "dist", "cli.js");
const DATA_DIR = path.join(ROOT, process.env.SLIMEARENA_DATA_DIR || "slimearena-data");
const DATA_DB_DIR = path.join(DATA_DIR, "db");
const DEFAULT_DB = path.join(DATA_DB_DIR, "stats.db");
const WRITER_JSONL_PATH = process.env.STATS_WRITER_PATH || path.join(DATA_DB_DIR, "stats.jsonl");
const WRITER_DB_PATH = process.env.STATS_WRITER_DB_PATH || path.join(DATA_DB_DIR, "stats-writer.db");
const USE_WRITER = Boolean(process.env.STATS_WRITER_URL);
const AUTO_INGEST = /^(1|true|yes)$/i.test(process.env.STATS_AUTO_INGEST ?? "");

const args = process.argv.slice(2).filter((a) => a !== "--ab" && !a.startsWith("--"));
const useAb = process.argv.includes("--ab");
const infinite = process.argv.includes("--infinite");
const hoursIdx = process.argv.indexOf("--hours");
const hours = infinite
  ? 0
  : (hoursIdx >= 0 && process.argv[hoursIdx + 1] != null
    ? Math.max(0.1, parseFloat(process.argv[hoursIdx + 1]) || 6)
    : 6);
const nBots = Math.min(150, Math.max(1, parseInt(args[0], 10) || 20));
const DURATION_MS = hours > 0 ? Math.round(hours * 60 * 60 * 1000) : 0;
const RESTART_DELAY_MS = 3000;

const statsDbPath = process.env.STATS_DB_PATH || DEFAULT_DB;
const firstDelayMs = Math.max(0, parseInt(process.env.BOT_FIRST_DELAY_MS || "0", 10));
const staggerMs = Math.max(0, parseInt(process.env.BOT_STAGGER_MS || "4000", 10));
const collectDb = process.env.COLLECT_DB ?? (USE_WRITER ? "0" : "1");
const baseEnv = {
  ...process.env,
  COLLECT_DB: collectDb,
  ...(collectDb === "1" ? { STATS_DB_PATH: statsDbPath } : {}),
};

const children = [];
let endAt = DURATION_MS > 0 ? Date.now() + DURATION_MS : Infinity;
let timerId = null;

/** Классы: 0 = Hunter, 1 = Warrior, 2 = Collector. Распределяем по кругу для разнообразия. */
const CLASS_IDS = [0, 1, 2];

/** Доп. env для варианта treatment при A/B (больше охота, раньше Hunt). */
const TREATMENT_ENV = {
  AI_HUNT_TACTIC_MASS: "180",
  AI_HUNT_RADIUS: "550",
  AI_EDIBLE_MASS_RATIO: "0.88",
};

function getVariant(i) {
  return useAb && i >= nBots / 2 ? "treatment" : "control";
}

function startBot(i) {
  const variant = getVariant(i);
  const env = {
    ...baseEnv,
    BOT_CLASS_ID: String(CLASS_IDS[i % CLASS_IDS.length]),
    STATS_VARIANT: variant,
    ...(variant === "treatment" ? TREATMENT_ENV : {}),
  };
  const child = spawn(process.execPath, [CLI, "--mode", "headless", "--index", String(i)], {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "pipe"],
    env,
  });
  const prefix = "[" + i + "] ";
  child.stdout?.on("data", (chunk) => process.stdout.write(prefix + chunk.toString()));
  child.stderr?.on("data", (chunk) => process.stderr.write(prefix + chunk.toString()));
  child.on("error", (err) => console.error(prefix, "error:", err));
  child.on("exit", (code, signal) => {
    console.error(prefix, "exit", code ?? signal);
    children[i] = null;
    const stillRunning = DURATION_MS > 0 ? Date.now() < endAt : true;
    if (stillRunning) {
      console.error(prefix, "restart in", RESTART_DELAY_MS / 1000, "s");
      setTimeout(() => {
        if (children[i] === null && (DURATION_MS === 0 || Date.now() < endAt)) startBot(i);
      }, RESTART_DELAY_MS);
    }
  });
  children[i] = child;
  return child;
}

function stopAll() {
  if (timerId) clearTimeout(timerId);
  timerId = null;
  console.error("[swarm] Stopping", children.filter(Boolean).length, "bots, data in", statsDbPath);
  children.forEach((c) => c && c.kill("SIGTERM"));
  // 5s: дать writer дописать последние POST'ы с ботов перед импортом
  setTimeout(() => {
    const analysisDbPath = maybeIngestWriter();
    if (analysisDbPath) {
      console.error("[swarm] JSONL imported into:", analysisDbPath);
    }
    process.exit(0);
  }, 5000);
}

console.error("[swarm] Bots:", nBots, useAb ? "| A/B: control / treatment" : "", "| duration:", DURATION_MS > 0 ? hours + " h" : "infinite", "| firstDelay:", firstDelayMs, "ms | stagger:", staggerMs, "ms | data:", statsDbPath);
const dataDir = path.dirname(statsDbPath);
try {
  require("fs").mkdirSync(dataDir, { recursive: true });
} catch (_) {}

for (let i = 0; i < nBots; i++) {
  const delayMs = firstDelayMs + i * staggerMs;
  if (delayMs <= 0) {
    startBot(i);
  } else {
    setTimeout(() => startBot(i), delayMs);
  }
}

if (DURATION_MS > 0) timerId = setTimeout(stopAll, DURATION_MS);

process.on("SIGINT", stopAll);
process.on("SIGTERM", stopAll);

function maybeIngestWriter() {
  if (!USE_WRITER && !AUTO_INGEST) return null;
  if (!fs.existsSync(WRITER_JSONL_PATH)) {
    console.error("[swarm] No stats.jsonl, skip ingest:", WRITER_JSONL_PATH);
    return null;
  }
  const ingestScript = path.join(__dirname, "ingest-stats-jsonl.cjs");
  const r = require("child_process").spawnSync(process.execPath, [ingestScript, "--jsonl", WRITER_JSONL_PATH, "--db", WRITER_DB_PATH], {
    cwd: ROOT,
    stdio: "inherit",
  });
  if (r.status !== 0) {
    console.error("[swarm] ingest failed");
    return null;
  }
  return WRITER_DB_PATH;
}
