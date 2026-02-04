#!/usr/bin/env node
/**
 * Анализ stats.db (или через сервис данных) по классам и пресетам.
 * Использование: node scripts/analyze-stats.cjs [путь/к/stats.db] [--agent]
 *   node scripts/analyze-stats.cjs --from-service  — запрос к сервису (STATS_SERVICE_URL, по умолчанию http://localhost:3005).
 * --agent: после вывода записать бриф в slimearena-data/artifacts/analyze-agent-brief.md и вызвать Cursor CLI.
 * По умолчанию: slimearena-data/db/stats.db, pack-run: slimearena-data/artifacts/pack-run.json.
 */

const path = require("path");
const fs = require("fs");
const http = require("http");
const { spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const DATA_DIR = path.join(ROOT, process.env.SLIMEARENA_DATA_DIR || "slimearena-data");
const DATA_DB_DIR = path.join(DATA_DIR, "db");
const DATA_ARTIFACTS_DIR = path.join(DATA_DIR, "artifacts");
const DEFAULT_DB = path.join(DATA_DB_DIR, "stats.db");
const PACK_RUN_PATH = path.join(DATA_ARTIFACTS_DIR, "pack-run.json");
const AGENT_BRIEF_PATH = path.join(DATA_ARTIFACTS_DIR, "analyze-agent-brief.md");
const STATS_SERVICE_URL = (process.env.STATS_SERVICE_URL || "http://localhost:3005").replace(/\/$/, "");

const args = process.argv.slice(2).filter((a) => a !== "--agent");
const useAgent = process.argv.includes("--agent");
const fromService = process.argv.includes("--from-service");

if (fromService) {
  const url = STATS_SERVICE_URL + "/analysis";
  http.get(url, (res) => {
    let body = "";
    res.on("data", (chunk) => { body += chunk; });
    res.on("end", () => {
      if (res.statusCode !== 200) {
        console.error("Service error:", res.statusCode, body || "");
        process.exit(1);
      }
      try {
        const data = JSON.parse(body);
        if (data.error) {
          console.error(data.error);
          process.exit(1);
        }
        console.log("--- Max mass по боту ---");
        console.table((data.maxMassByBot || []).map((r) => ({ bot_name: r.bot_name, mass: r.mass })));
        if (data.byVariant && data.byVariant.length) {
          console.log("\n--- По вариантам (A/B) ---");
          console.table(data.byVariant);
        }
        console.log("\n--- Действия ---");
        console.table(data.actions || []);
        console.log("--- Фазы ---");
        console.table(data.phases || []);
        console.log("\nСессий:", data.totalSessions, "| срезов stats:", data.totalStats);
        process.exit(0);
      } catch (e) {
        console.error("Parse error:", e.message);
        process.exit(1);
      }
    });
  }).on("error", (e) => {
    console.error("Request failed:", e.message);
    process.exit(1);
  });
  return;
}

const dbPath = args[0] || DEFAULT_DB;

if (!fs.existsSync(dbPath)) {
  console.error("DB not found:", dbPath);
  process.exit(1);
}

let meta;
try {
  meta = JSON.parse(fs.readFileSync(PACK_RUN_PATH, "utf8"));
} catch (e) {
  console.error("pack-run.json not found or invalid, will show only per-bot max.");
}

const Database = require("better-sqlite3");
const db = new Database(dbPath, { readonly: true });

const rows = db.prepare("SELECT bot_name, MAX(mass) AS mass FROM max_mass GROUP BY bot_name ORDER BY mass DESC").all();

const byClass = { Hunter: [], Warrior: [], Collector: [] };
const byPreset = {};
const byVariant = { control: [], treatment: [] };

console.log("--- Max mass по боту ---");
console.table(rows.map((r) => ({ bot_name: r.bot_name, mass: r.mass })));

if (meta && meta.bots && meta.bots.length) {
  function findMeta(botName) {
    return meta.bots.find((b) => botName === b.name || botName.startsWith(b.name + "_"));
  }
  for (const b of meta.bots) {
    if (!byPreset[b.preset]) byPreset[b.preset] = [];
    const v = b.variant ?? "control";
    if (!byVariant[v]) byVariant[v] = [];
  }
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
    return arr.length === 0 ? 0 : arr.reduce((a, b) => a + b, 0) / arr.length;
  }
  function maxArr(arr) {
    return arr.length === 0 ? 0 : Math.max(...arr);
  }
  console.log("\n--- По классам ---");
  for (const [label, masses] of Object.entries(byClass)) {
    console.log(`${label}: n=${masses.length}, avg=${Math.round(avg(masses))}, max=${maxArr(masses)}`);
  }
  console.log("\n--- По пресетам ---");
  for (const [presetName, masses] of Object.entries(byPreset)) {
    if (masses.length === 0) continue;
    console.log(`${presetName}: n=${masses.length}, avg=${Math.round(avg(masses))}, max=${maxArr(masses)}`);
  }
  const hasVariants = Object.keys(byVariant).some((k) => byVariant[k].length > 0);
  if (meta.abTest || hasVariants) {
    console.log("\n--- По вариантам (A/B) ---");
    for (const [variantName, masses] of Object.entries(byVariant)) {
      if (masses.length === 0) continue;
      console.log(`${variantName}: n=${masses.length}, avg=${Math.round(avg(masses))}, max=${maxArr(masses)}`);
    }
  }
}

const actions = db.prepare("SELECT action, COUNT(*) AS c FROM stats GROUP BY action ORDER BY c DESC").all();
console.log("\n--- Распределение действий (stats) ---");
console.table(actions);

const phases = db.prepare("SELECT phase, COUNT(*) AS c FROM stats GROUP BY phase ORDER BY c DESC").all();
console.log("--- Фазы ---");
console.table(phases);

const totalSessions = db.prepare("SELECT COUNT(*) AS c FROM sessions").get().c;
const totalStats = db.prepare("SELECT COUNT(*) AS c FROM stats").get().c;
console.log("\nСессий:", totalSessions, "| срезов stats:", totalStats);

// Варианты A/B из БД (sessions.variant + max_mass)
const sessionCols = db.prepare("PRAGMA table_info(sessions)").all().map((r) => r.name);
if (sessionCols.includes("variant")) {
  try {
    const variantRows = db.prepare(`
      WITH bot_variant AS (
        SELECT bot_name, variant FROM sessions WHERE variant IS NOT NULL AND variant != '' GROUP BY bot_name
      ),
      mass_per_bot AS (SELECT bot_name, MAX(mass) AS m FROM max_mass GROUP BY bot_name)
      SELECT bv.variant, COUNT(*) AS n, AVG(mp.m) AS avg_mass, MAX(mp.m) AS max_mass
      FROM bot_variant bv JOIN mass_per_bot mp ON bv.bot_name = mp.bot_name
      GROUP BY bv.variant
    `).all();
    if (variantRows.length > 0) {
      console.log("\n--- По вариантам (из БД) ---");
      console.table(variantRows);
    }
    const actionsByVariant = db.prepare(`
      SELECT s.variant, st.action, COUNT(*) AS c
      FROM stats st JOIN sessions s ON st.session_id = s.id
      WHERE s.variant IS NOT NULL AND s.variant != ''
      GROUP BY s.variant, st.action ORDER BY s.variant, c DESC
    `).all();
    if (actionsByVariant.length > 0) {
      console.log("\n--- Действия по вариантам (из БД) ---");
      const byVar = {};
      for (const r of actionsByVariant) {
        if (!byVar[r.variant]) byVar[r.variant] = [];
        byVar[r.variant].push(`${r.action}: ${r.c}`);
      }
      for (const [v, lines] of Object.entries(byVar)) {
        console.log(v + ":", lines.join(", "));
      }
    }
  } catch (e) {
    // SQLite без WITH или старая схема
  }
}
if (sessionCols.includes("class_id") && sessionCols.includes("preset_name")) {
  const classLabels = { 0: "Hunter", 1: "Warrior", 2: "Collector" };
  const byClassSess = db.prepare(
    "SELECT class_id, COUNT(*) AS n, AVG(final_mass) AS avg_final FROM sessions WHERE class_id IS NOT NULL GROUP BY class_id"
  ).all();
  console.log("\n--- Сессии по классу (из БД) ---");
  for (const r of byClassSess) {
    const label = classLabels[r.class_id] ?? "?";
    console.log(`${label} (class_id=${r.class_id}): сессий=${r.n}, avg final_mass=${r.avg_final != null ? Math.round(r.avg_final) : "—"}`);
  }
  const byPresetSess = db.prepare(
    "SELECT preset_name, COUNT(*) AS n, AVG(final_mass) AS avg_final FROM sessions WHERE preset_name IS NOT NULL AND preset_name != '' GROUP BY preset_name"
  ).all();
  console.log("\n--- Сессии по пресету (из БД) ---");
  for (const r of byPresetSess) {
    console.log(`${r.preset_name}: сессий=${r.n}, avg final_mass=${r.avg_final != null ? Math.round(r.avg_final) : "—"}`);
  }
}
if (sessionCols.includes("end_reason")) {
  const reasons = db.prepare("SELECT end_reason, COUNT(*) AS c FROM sessions WHERE end_reason IS NOT NULL GROUP BY end_reason ORDER BY c DESC").all();
  if (reasons.length) {
    console.log("\n--- Причины выхода (end_reason) ---");
    console.table(reasons);
  }
}

const globalMax = rows.length ? Math.max(...rows.map((r) => r.mass ?? 0)) : 0;
const topBot = rows[0] ? rows[0].bot_name : null;

db.close();

if (useAgent) {
  const lines = [
    "# Бриф для агента: анализ стаи Slime Arena",
    "",
    "## Источник",
    "- БД: " + dbPath,
    "- pack-run.json: " + (meta ? "есть" : "нет"),
    "",
    "## Сводка",
    "- Всего ботов с записью: " + rows.length,
    "- Общий max mass: " + globalMax + (topBot ? " (топ: " + topBot + ")" : ""),
    "- Сессий: " + totalSessions + ", срезов stats: " + totalStats,
    "",
  ];
  if (meta && meta.bots && meta.bots.length) {
    lines.push("## По классам");
    for (const [label, masses] of Object.entries(byClass)) {
      const avg = masses.length ? masses.reduce((a, b) => a + b, 0) / masses.length : 0;
      const max = masses.length ? Math.max(...masses) : 0;
      lines.push("- " + label + ": n=" + masses.length + ", avg=" + Math.round(avg) + ", max=" + max);
    }
    lines.push("");
    lines.push("## По пресетам");
    for (const [presetName, masses] of Object.entries(byPreset)) {
      if (masses.length === 0) continue;
      const avg = masses.reduce((a, b) => a + b, 0) / masses.length;
      const max = Math.max(...masses);
      lines.push("- " + presetName + ": n=" + masses.length + ", avg=" + Math.round(avg) + ", max=" + max);
    }
    lines.push("");
  }
  lines.push("## Действия (stats)");
  for (const r of actions) {
    lines.push("- " + r.action + ": " + r.c);
  }
  lines.push("");
  lines.push("## Фазы");
  for (const r of phases) {
    lines.push("- " + r.phase + ": " + r.c);
  }
  lines.push("");
  lines.push("## Задача для агента");
  lines.push("Цель: достичь 10k массы. По данным выше предложи: 1) какой класс/пресет усилить или изменить; 2) изменения AI_* параметров (env); 3) при необходимости — правки кода (behaviourTree, headless). Ответь кратко и по делу.");
  const brief = lines.join("\n");
  try {
    fs.writeFileSync(AGENT_BRIEF_PATH, brief, "utf8");
    console.log("\n[analyze] Бриф записан: " + AGENT_BRIEF_PATH);
  } catch (e) {
    console.error("[analyze] Не удалось записать бриф:", e.message);
    process.exit(1);
  }
  try {
    const prompt = "Read slimearena-data/artifacts/analyze-agent-brief.md. Based on the pack run analysis, suggest: 1) which class/preset to favor or change, 2) AI_* parameter changes (env), 3) optional code changes (behaviourTree, headless). Goal: 10k mass. Reply briefly.";
    const r = spawnSync("agent", ["chat", prompt], { cwd: ROOT, stdio: "inherit", shell: false });
    if (r.status !== 0 && r.signal) {
      console.error("[analyze] agent exit:", r.signal);
    }
  } catch (e) {
    if (e.code === "ENOENT") {
      console.error("[analyze] Cursor CLI (agent) не найден. Установка: curl https://cursor.com/install -fsS | bash");
      console.error("[analyze] Либо открой " + AGENT_BRIEF_PATH + " и вставь содержимое в чат с агентом.");
    } else {
      console.error("[analyze] Ошибка вызова агента:", e.message);
    }
  }
}
