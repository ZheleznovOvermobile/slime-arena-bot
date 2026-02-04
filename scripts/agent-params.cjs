#!/usr/bin/env node
/**
 * Агент подбора параметров ИИ: читает результат раунда и БД, выдаёт следующий env для раунда.
 * Вызов: node scripts/agent-params.cjs <iteration> <lastPresetName> <maxMass> [statsDbPath]
 * Вход: slimearena-data/artifacts/best.json (best maxMass, bestEnv). Выход: JSON env на stdout.
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const DATA_DIR = path.join(ROOT, process.env.SLIMEARENA_DATA_DIR || "slimearena-data");
const DATA_DB_DIR = path.join(DATA_DIR, "db");
const DATA_ARTIFACTS_DIR = path.join(DATA_DIR, "artifacts");
const BEST_PATH = path.join(DATA_ARTIFACTS_DIR, "best.json");
const LAST_ROUND_PATH = path.join(DATA_ARTIFACTS_DIR, "last-round.json");
const STATS_DB_PATH_DEFAULT = path.join(DATA_DB_DIR, "stats.db");

const PARAM_BOUNDS = {
  AI_DANGER_MASS_RATIO: { min: 1.2, max: 1.6, default: 1.35 },
  AI_DANGER_RADIUS: { min: 300, max: 500, default: 380 },
  AI_BITE_THRESHOLD: { min: 1.05, max: 1.2, default: 1.1 },
  AI_HUNT_RADIUS: { min: 350, max: 600, default: 450 },
  AI_EDIBLE_MASS_RATIO: { min: 0.75, max: 0.95, default: 0.85 },
  AI_WANDER_SPEED: { min: 0.7, max: 1, default: 0.9 },
  AI_ABILITY_CHANCE: { min: 0.05, max: 0.2, default: 0.12 },
  AI_LOW_MASS_THRESHOLD: { min: 150, max: 500, default: 300 },
};

function clamp(val, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return (min + max) / 2;
  return Math.max(min, Math.min(max, n));
}

function randomIn(min, max) {
  return min + Math.random() * (max - min);
}

function roundParam(val, key) {
  const b = PARAM_BOUNDS[key];
  const n = clamp(val, b.min, b.max);
  if (key.includes("RATIO") || key.includes("SPEED") || key.includes("CHANCE")) return n.toFixed(2);
  return String(Math.round(n));
}

function envFromNumbers(obj) {
  const out = {};
  for (const [key, val] of Object.entries(obj)) {
    if (PARAM_BOUNDS[key]) out[key] = roundParam(val, key);
  }
  return out;
}

function randomEnv() {
  const out = {};
  for (const [key, b] of Object.entries(PARAM_BOUNDS)) {
    const v = randomIn(b.min, b.max);
    out[key] = (key.includes("RATIO") || key.includes("SPEED") || key.includes("CHANCE")) ? v.toFixed(2) : String(Math.round(v));
  }
  return out;
}

function mutateEnv(env, scale = 0.15) {
  const out = {};
  for (const [key, b] of Object.entries(PARAM_BOUNDS)) {
    const current = env[key] != null ? Number(env[key]) : b.default;
    const delta = (b.max - b.min) * scale * (Math.random() * 2 - 1);
    const v = clamp(current + delta, b.min, b.max);
    out[key] = (key.includes("RATIO") || key.includes("SPEED") || key.includes("CHANCE")) ? v.toFixed(2) : String(Math.round(v));
  }
  return out;
}

function blendEnv(envA, envB, t) {
  const out = {};
  for (const key of Object.keys(PARAM_BOUNDS)) {
    const a = envA[key] != null ? Number(envA[key]) : PARAM_BOUNDS[key].default;
    const b = envB[key] != null ? Number(envB[key]) : PARAM_BOUNDS[key].default;
    const v = a + (b - a) * t;
    out[key] = roundParam(v, key);
  }
  return out;
}

function loadBest() {
  try {
    if (fs.existsSync(BEST_PATH)) {
      const data = JSON.parse(fs.readFileSync(BEST_PATH, "utf8"));
      return { maxMass: data.maxMass ?? 0, env: data.env ?? {} };
    }
  } catch (e) {}
  return { maxMass: 0, env: {} };
}

function saveBest(maxMass, env) {
  try {
    const dir = path.dirname(BEST_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(BEST_PATH, JSON.stringify({ maxMass, env, at: new Date().toISOString() }, null, 2), "utf8");
  } catch (e) {
    console.error("[agent-params] saveBest failed:", e.message);
  }
}

function getStatsFromDb(dbPath) {
  try {
    if (!fs.existsSync(dbPath)) return null;
    const Database = require("better-sqlite3");
    const db = new Database(dbPath, { readonly: true });
    const massRow = db.prepare("SELECT MAX(mass) AS m, bot_name FROM max_mass GROUP BY bot_name ORDER BY m DESC LIMIT 1").get();
    const actionRow = db.prepare(
      "SELECT action, COUNT(*) AS c FROM stats GROUP BY action ORDER BY c DESC LIMIT 5"
    ).all();
    db.close();
    return { topBot: massRow, actions: actionRow };
  } catch (e) {
    return null;
  }
}

function main() {
  const iter = parseInt(process.argv[2], 10) || 0;
  const lastPresetName = process.argv[3] || "default";
  const maxMass = parseInt(process.argv[4], 10) || 0;
  const dbPath = process.argv[5] || STATS_DB_PATH_DEFAULT;

  const best = loadBest();
  const stats = getStatsFromDb(dbPath);

  let lastRoundEnv = {};
  try {
    if (fs.existsSync(LAST_ROUND_PATH)) lastRoundEnv = JSON.parse(fs.readFileSync(LAST_ROUND_PATH, "utf8"));
  } catch (e) {}

  if (maxMass > best.maxMass) {
    best.maxMass = maxMass;
    best.env = Object.keys(lastRoundEnv).length ? lastRoundEnv : best.env;
    saveBest(best.maxMass, best.env);
  }

  let nextEnv;
  if (iter === 0) {
    nextEnv = randomEnv();
  } else if (best.maxMass > 0 && Object.keys(best.env).length > 0) {
    const exploit = Math.random() < 0.7;
    if (exploit) {
      nextEnv = mutateEnv(best.env, 0.12);
    } else {
      nextEnv = mutateEnv(randomEnv(), 0.3);
    }
  } else {
    nextEnv = mutateEnv(randomEnv(), 0.2);
  }

  if (stats?.actions?.length) {
    const topAction = stats.actions[0]?.action;
    if (topAction === "Orb" && Math.random() < 0.3) {
      nextEnv.AI_HUNT_RADIUS = String(clamp(Number(nextEnv.AI_HUNT_RADIUS) - 30, PARAM_BOUNDS.AI_HUNT_RADIUS.min, PARAM_BOUNDS.AI_HUNT_RADIUS.max));
      nextEnv.AI_EDIBLE_MASS_RATIO = String(clamp(Number(nextEnv.AI_EDIBLE_MASS_RATIO) - 0.03, 0.75, 0.95));
    }
    if (topAction === "Hunt" && Math.random() < 0.3) {
      nextEnv.AI_HUNT_RADIUS = String(clamp(Number(nextEnv.AI_HUNT_RADIUS) + 25, PARAM_BOUNDS.AI_HUNT_RADIUS.min, PARAM_BOUNDS.AI_HUNT_RADIUS.max));
    }
  }

  for (const key of Object.keys(nextEnv)) {
    if (key.includes("RATIO") || key.includes("SPEED") || key.includes("CHANCE")) {
      const n = Number(nextEnv[key]);
      if (Number.isFinite(n)) nextEnv[key] = n.toFixed(2);
    }
  }
  console.log(JSON.stringify(nextEnv));
}

main();
