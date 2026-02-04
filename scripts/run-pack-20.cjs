#!/usr/bin/env node
/**
 * Стая 20 ботов с разными стратегиями (класс + пресет), сбор в БД, анализ по классам и пресетам.
 * Использование: node scripts/run-pack-20.cjs [--round-min M] [--fresh-db]
 * --fresh-db: использовать slimearena-data/db/pack-run.db (чистый раунд, не смешивать с основной БД).
 * По умолчанию раунд 8 мин. Остановка: Ctrl+C.
 */

const { spawnSync, spawn } = require("child_process");
const path = require("path");
const fs = require("fs");

const ROOT = path.resolve(__dirname, "..");
const DATA_DIR = path.join(ROOT, process.env.SLIMEARENA_DATA_DIR || "slimearena-data");
const DATA_DB_DIR = path.join(DATA_DIR, "db");
const DATA_ARTIFACTS_DIR = path.join(DATA_DIR, "artifacts");
const CLI = path.join(ROOT, "dist", "cli.js");
const DEFAULT_STATS_DB = path.join(DATA_DB_DIR, "stats.db");
const PACK_RUN_DB = path.join(DATA_DB_DIR, "pack-run.db");
const PACK_RUN_PATH = path.join(DATA_ARTIFACTS_DIR, "pack-run.json");
const BEST_PATH = path.join(DATA_ARTIFACTS_DIR, "best.json");
const WRITER_JSONL_PATH = process.env.STATS_WRITER_PATH || path.join(DATA_DB_DIR, "stats.jsonl");
const WRITER_DB_PATH = process.env.STATS_WRITER_DB_PATH || path.join(DATA_DB_DIR, "stats-writer.db");
const USE_WRITER = Boolean(process.env.STATS_WRITER_URL);
const AUTO_INGEST = /^(1|true|yes)$/i.test(process.env.STATS_AUTO_INGEST ?? "");

const NAMES = [
  "Король орбов", "Слизень-обжора", "Призрак буфета", "Пончик-ниндзя", "Хрумзик вечности",
  "Тень арены", "Пушистый пират", "Звезда побега", "Мастер хруста", "Крошка-убийца",
  "Громозека космоса", "Нямка торнадо", "Охотник за орбами", "Плюшка хаоса", "Комета обжорства",
  "Шалун под прикрытием", "Милашка с когтями", "Толстяк-невидимка", "Кусь вселенной", "Разбойник арены",
];

const CLASS_NAMES = ["Hunter", "Warrior", "Collector"];

const PRESETS = [
  { name: "default", env: {} },
  { name: "aggressive", env: { AI_HUNT_RADIUS: "550", AI_EDIBLE_MASS_RATIO: "0.88", AI_WANDER_SPEED: "0.95", AI_DANGER_RADIUS: "400" } },
  { name: "cautious", env: { AI_DANGER_RADIUS: "420", AI_HUNT_RADIUS: "400", AI_EDIBLE_MASS_RATIO: "0.84" } },
  { name: "orb_focus", env: { AI_HUNT_RADIUS: "400", AI_EDIBLE_MASS_RATIO: "0.8", AI_ABILITY_CHANCE: "0.08" } },
  { name: "hunt_focus", env: { AI_HUNT_RADIUS: "500", AI_EDIBLE_MASS_RATIO: "0.88", AI_DANGER_MASS_RATIO: "1.4" } },
  { name: "hunt_early", env: { AI_HUNT_RADIUS: "520", AI_EDIBLE_MASS_RATIO: "0.88", AI_HUNT_TACTIC_MASS: "280" } },
];

const N_BOTS = 20;
const args = process.argv.slice(2);
const roundMinIdx = args.indexOf("--round-min");
const roundMin = roundMinIdx >= 0 && args[roundMinIdx + 1] != null
  ? Math.max(1, parseInt(args[roundMinIdx + 1], 10) || 8)
  : 8;
const useFreshDb = args.includes("--fresh-db");
const useAb = args.includes("--ab");
const STATS_DB_PATH = useFreshDb ? PACK_RUN_DB : DEFAULT_STATS_DB;
const ROUND_MS = roundMin * 60 * 1000;

/** Доп. env для варианта treatment при A/B тесте (больше охота, раньше Hunt). */
const TREATMENT_ENV = {
  AI_HUNT_TACTIC_MASS: "180",
  AI_HUNT_RADIUS: "550",
  AI_EDIBLE_MASS_RATIO: "0.88",
};

function getPresetForIndex(i) {
  return PRESETS[Math.floor(i / (N_BOTS / PRESETS.length)) % PRESETS.length];
}

function getVariantForIndex(i) {
  if (!useAb) return "control";
  return i < N_BOTS / 2 ? "control" : "treatment";
}

function writePackRunMeta() {
  const bots = [];
  for (let i = 0; i < N_BOTS; i++) {
    const classId = i % 3;
    const preset = getPresetForIndex(i);
    const variant = getVariantForIndex(i);
    bots.push({
      index: i,
      name: NAMES[i % NAMES.length],
      classId,
      classLabel: CLASS_NAMES[classId],
      preset: preset.name,
      variant,
    });
  }
  const meta = { startTime: new Date().toISOString(), roundMin, abTest: useAb, bots };
  fs.writeFileSync(PACK_RUN_PATH, JSON.stringify(meta, null, 2), "utf8");
  return meta;
}

function runAnalysisWithPath(dbPath) {
  let meta;
  try {
    meta = JSON.parse(fs.readFileSync(PACK_RUN_PATH, "utf8"));
  } catch (e) {
    console.error("[pack-20] No pack-run.json, skip analysis");
    return;
  }
  if (!fs.existsSync(dbPath)) {
    console.error("[pack-20] No stats db, skip analysis:", dbPath);
    return;
  }
  const Database = require("better-sqlite3");
  const db = new Database(dbPath, { readonly: true });
  const rows = db.prepare("SELECT bot_name, MAX(mass) AS mass FROM max_mass GROUP BY bot_name").all();
  function findMeta(botName) {
    return meta.bots.find((b) => botName === b.name || botName.startsWith(b.name + "_"));
  }

  const byClass = { Hunter: [], Warrior: [], Collector: [] };
  const byPreset = {};
  const byVariant = { control: [], treatment: [] };
  for (const p of PRESETS) byPreset[p.name] = [];

  for (const r of rows) {
    const m = findMeta(r.bot_name);
    if (!m) continue;
    const mass = r.mass ?? 0;
    byClass[m.classLabel].push(mass);
    byPreset[m.preset].push(mass);
    const v = m.variant ?? "control";
    if (byVariant[v]) byVariant[v].push(mass);
  }

  function avg(arr) {
    if (arr.length === 0) return 0;
    return arr.reduce((a, b) => a + b, 0) / arr.length;
  }
  function maxArr(arr) {
    return arr.length === 0 ? 0 : Math.max(...arr);
  }

  console.error("\n--- Анализ стаи (max_mass по боту, один раунд) ---\n");

  console.error("По классам:");
  for (const [label, masses] of Object.entries(byClass)) {
    console.error(`  ${label}: n=${masses.length}, avg=${Math.round(avg(masses))}, max=${maxArr(masses)}`);
  }

  console.error("\nПо пресетам:");
  for (const [presetName, masses] of Object.entries(byPreset)) {
    if (masses.length === 0) continue;
    console.error(`  ${presetName}: n=${masses.length}, avg=${Math.round(avg(masses))}, max=${maxArr(masses)}`);
  }

  if (meta.abTest) {
    console.error("\nПо вариантам (A/B):");
    for (const [v, masses] of Object.entries(byVariant)) {
      if (masses.length === 0) continue;
      console.error(`  ${v}: n=${masses.length}, avg=${Math.round(avg(masses))}, max=${maxArr(masses)}`);
    }
  }

  const allMasses = rows.map((r) => r.mass ?? 0).filter(Boolean);
  const globalMax = allMasses.length ? Math.max(...allMasses) : 0;
  console.error("\nВсего ботов с записью:", rows.length, "| общий max mass:", globalMax);

  const topRow = db.prepare("SELECT bot_name, MAX(mass) AS m FROM max_mass GROUP BY bot_name ORDER BY m DESC LIMIT 1").get();
  db.close();

  if (topRow && topRow.m > 0) {
    const winner = findMeta(topRow.bot_name);
    let best = { maxMass: 0 };
    try {
      if (fs.existsSync(BEST_PATH)) best = JSON.parse(fs.readFileSync(BEST_PATH, "utf8"));
    } catch (_) {}
    if (topRow.m > (best.maxMass ?? 0)) {
      const presetEnv = winner?.preset ? (PRESETS.find((p) => p.name === winner.preset)?.env ?? {}) : {};
      const next = {
        maxMass: topRow.m,
        botName: topRow.bot_name,
        preset: winner?.preset ?? "",
        classLabel: winner?.classLabel ?? "",
        at: new Date().toISOString(),
        env: Object.keys(presetEnv).length > 0 ? presetEnv : (best.env ?? {}),
      };
      fs.writeFileSync(BEST_PATH, JSON.stringify(next, null, 2), "utf8");
      console.error("\n[pack-20] best.json обновлён: maxMass=" + next.maxMass + ", bot=" + next.botName + ", preset=" + next.preset + ", class=" + next.classLabel);
    }
  }
}

function maybeIngestWriter() {
  if (!USE_WRITER && !AUTO_INGEST) return null;
  if (!fs.existsSync(WRITER_JSONL_PATH)) {
    console.error("[pack-20] No stats.jsonl, skip ingest:", WRITER_JSONL_PATH);
    return null;
  }
  const ingestScript = path.join(__dirname, "ingest-stats-jsonl.cjs");
  const r = spawnSync(process.execPath, [ingestScript, "--jsonl", WRITER_JSONL_PATH, "--db", WRITER_DB_PATH], {
    cwd: ROOT,
    stdio: "inherit",
  });
  if (r.status !== 0) {
    console.error("[pack-20] ingest failed");
    return null;
  }
  return WRITER_DB_PATH;
}

function killChildren(children) {
  children.forEach((c) => { try { c.kill("SIGTERM"); } catch (_) {} });
}

function main() {
  if (!fs.existsSync(DATA_DB_DIR)) fs.mkdirSync(DATA_DB_DIR, { recursive: true });
  if (!fs.existsSync(DATA_ARTIFACTS_DIR)) fs.mkdirSync(DATA_ARTIFACTS_DIR, { recursive: true });
  if (useFreshDb && fs.existsSync(PACK_RUN_DB)) {
    try { fs.unlinkSync(PACK_RUN_DB); } catch (_) {}
    console.error("[pack-20] --fresh-db: очищен", PACK_RUN_DB);
  }

  console.error("[pack-20] Bots:", N_BOTS, "| round:", roundMin, "min | DB:", useFreshDb ? "pack-run.db (чистый раунд)" : "stats.db", useAb ? "| A/B: 10 control, 10 treatment" : "| classes 0,1,2 round-robin | presets by group");

  writePackRunMeta();

  const build = spawnSync("npm", ["run", "build"], { cwd: ROOT, stdio: "inherit" });
  if (build.status !== 0) {
    console.error("[pack-20] build failed");
    process.exit(1);
  }

  const collectDb = process.env.COLLECT_DB ?? (USE_WRITER ? "0" : "1");
  const baseEnv = { ...process.env, COLLECT_DB: collectDb, STATS_DB_PATH: STATS_DB_PATH };
  const children = [];

  for (let i = 0; i < N_BOTS; i++) {
    const classId = i % 3;
    const preset = getPresetForIndex(i);
    const variant = getVariantForIndex(i);
    const env = {
      ...baseEnv,
      BOT_CLASS_ID: String(classId),
      STATS_PRESET: preset.name,
      STATS_VARIANT: variant,
      ...preset.env,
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
    child.on("exit", (code, signal) => console.error(prefix, "exit", code ?? signal));
    children.push(child);
  }

  const roundEnd = Date.now() + ROUND_MS;
  const t = setTimeout(() => {
    console.error("[pack-20] Round time over, stopping bots...");
    killChildren(children);
    setTimeout(() => {
      const analysisDbPath = maybeIngestWriter() || STATS_DB_PATH;
      runAnalysisWithPath(analysisDbPath);
      process.exit(0);
    }, 2000);
  }, ROUND_MS + 1000);

  process.on("SIGINT", () => {
    clearTimeout(t);
    console.error("[pack-20] Interrupted, stopping bots...");
    killChildren(children);
    setTimeout(() => {
      const analysisDbPath = maybeIngestWriter() || STATS_DB_PATH;
      runAnalysisWithPath(analysisDbPath);
      process.exit(130);
    }, 2000);
  });
  process.on("SIGTERM", () => {
    clearTimeout(t);
    killChildren(children);
    process.exit(0);
  });
}

main();
