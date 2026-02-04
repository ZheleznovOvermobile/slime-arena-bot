#!/usr/bin/env node
/**
 * Авто-итерации до 10k массы: раунды с подбором параметров агентом (или пресетами), сбор в БД.
 * Использование: node scripts/run-until-10k.cjs [N ботов] [--round-min M] [--no-agent] [--cursor-agent]
 * По умолчанию 5 ботов, раунд 8 мин, агент включён. --cursor-agent — после раунда вызывать Cursor CLI (agent chat). Остановка: Ctrl+C.
 */

const { spawnSync, spawn } = require("child_process");
const path = require("path");
const fs = require("fs");

const ROOT = path.resolve(__dirname, "..");
const DATA_DIR = path.join(ROOT, process.env.SLIMEARENA_DATA_DIR || "slimearena-data");
const DATA_DB_DIR = path.join(DATA_DIR, "db");
const DATA_ARTIFACTS_DIR = path.join(DATA_DIR, "artifacts");
const CLI = path.join(ROOT, "dist", "cli.js");
const STATS_DB_PATH = path.join(DATA_DB_DIR, "stats.db");
const WRITER_JSONL_PATH = process.env.STATS_WRITER_PATH || path.join(DATA_DB_DIR, "stats.jsonl");
const WRITER_DB_PATH = process.env.STATS_WRITER_DB_PATH || path.join(DATA_DB_DIR, "stats-writer.db");
const LAST_ROUND_PATH = path.join(DATA_ARTIFACTS_DIR, "last-round.json");
const CURSOR_AGENT_BRIEF_PATH = path.join(DATA_ARTIFACTS_DIR, "cursor-agent-brief.md");
const CURSOR_AGENT_OUTPUT_PATH = path.join(DATA_ARTIFACTS_DIR, "agent-next-env.json");
const BEST_PATH = path.join(DATA_ARTIFACTS_DIR, "best.json");
const AGENT_SCRIPT = path.join(__dirname, "agent-params.cjs");
const TARGET_MASS = 10_000;
const DEFAULT_ROUND_MIN = 8;
const MAX_ITERATIONS = 200;
const USE_WRITER = Boolean(process.env.STATS_WRITER_URL);
const AUTO_INGEST = /^(1|true|yes)$/i.test(process.env.STATS_AUTO_INGEST ?? "");

const args = process.argv.slice(2);
const useAgent = !args.includes("--no-agent");
const useCursorAgent = args.includes("--cursor-agent") || process.env.CURSOR_AGENT === "1";
const roundMinIdx = args.indexOf("--round-min");
const roundMin = roundMinIdx >= 0 && args[roundMinIdx + 1] != null
  ? Math.max(1, parseInt(args[roundMinIdx + 1], 10) || DEFAULT_ROUND_MIN)
  : DEFAULT_ROUND_MIN;
const numArg = args.find((a) => !a.startsWith("--") && a !== "--no-agent" && a !== "--cursor-agent");
const nBots = Math.min(30, Math.max(1, parseInt(numArg, 10) || 5));
const ROUND_MS = roundMin * 60 * 1000;

const PRESETS = [
  { name: "default", env: {} },
  { name: "aggressive", env: { AI_HUNT_RADIUS: "550", AI_EDIBLE_MASS_RATIO: "0.88", AI_WANDER_SPEED: "0.95", AI_DANGER_RADIUS: "400" } },
  { name: "cautious", env: { AI_DANGER_RADIUS: "420", AI_HUNT_RADIUS: "400", AI_EDIBLE_MASS_RATIO: "0.84" } },
  { name: "orb_focus", env: { AI_HUNT_RADIUS: "400", AI_EDIBLE_MASS_RATIO: "0.8", AI_ABILITY_CHANCE: "0.08" } },
  { name: "hunt_focus", env: { AI_HUNT_RADIUS: "500", AI_EDIBLE_MASS_RATIO: "0.88", AI_DANGER_MASS_RATIO: "1.4" } },
  { name: "hunt_early", env: { AI_HUNT_RADIUS: "520", AI_EDIBLE_MASS_RATIO: "0.88", AI_HUNT_TACTIC_MASS: "280" } },
];

function getAgentNextEnv(iteration, lastPresetName, maxMass, dbPath) {
  try {
    const r = spawnSync(process.execPath, [AGENT_SCRIPT, String(iteration), lastPresetName, String(maxMass), dbPath], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (r.status !== 0 || !r.stdout) return null;
    const env = JSON.parse(r.stdout.trim());
    return typeof env === "object" && env !== null ? env : null;
  } catch (e) {
    return null;
  }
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

function writeCursorAgentBrief(iteration, presetName, maxMass, dbPath) {
  const best = loadBest();
  const brief = `# Cursor Agent brief — iteration ${iteration + 1}

## Результат раунда
- Preset: ${presetName}
- Max mass в этом раунде: ${maxMass}
- Лучший max mass за всё время: ${best.maxMass}
- Лучший env: \`${JSON.stringify(best.env)}\`

## Задача
Предложи следующий набор параметров ИИ для бота Slime Arena, чтобы увеличить массу (цель 10k).

Запиши **только** JSON в файл \`slimearena-data/artifacts/agent-next-env.json\` с ключами (значения — строки):
- AI_HUNT_RADIUS (350–600)
- AI_EDIBLE_MASS_RATIO (0.75–0.95)
- AI_DANGER_RADIUS (300–500)
- AI_DANGER_MASS_RATIO (1.2–1.6)
- AI_BITE_THRESHOLD (1.05–1.2)
- AI_WANDER_SPEED (0.7–1)
- AI_ABILITY_CHANCE (0.05–0.2)
- AI_LOW_MASS_THRESHOLD (150–500)

БД со статистикой: \`${dbPath}\`. Не меняй код — только параметры в JSON.
`;
  try {
    fs.writeFileSync(CURSOR_AGENT_BRIEF_PATH, brief, "utf8");
  } catch (e) {
    console.error("[run-until-10k] writeCursorAgentBrief failed:", e.message);
  }
}

function runCursorAgentChat() {
  const prompt = "Read slimearena-data/artifacts/cursor-agent-brief.md. Follow the task: write next AI parameters as JSON to slimearena-data/artifacts/agent-next-env.json. Keys: AI_HUNT_RADIUS, AI_EDIBLE_MASS_RATIO, AI_DANGER_RADIUS, AI_DANGER_MASS_RATIO, AI_BITE_THRESHOLD, AI_WANDER_SPEED, AI_ABILITY_CHANCE, AI_LOW_MASS_THRESHOLD. Values as strings. Do not change code.";
  try {
    const r = spawnSync("agent", ["chat", prompt], { cwd: ROOT, stdio: "inherit", shell: false });
    return r.status === 0;
  } catch (e) {
    if (e.code === "ENOENT") console.error("[run-until-10k] Cursor CLI not found (agent). Install: curl https://cursor.com/install -fsS | bash");
    return false;
  }
}

function readCursorAgentOutput() {
  try {
    if (!fs.existsSync(CURSOR_AGENT_OUTPUT_PATH)) return null;
    const data = JSON.parse(fs.readFileSync(CURSOR_AGENT_OUTPUT_PATH, "utf8"));
    return typeof data === "object" && data !== null ? data : null;
  } catch (e) {
    return null;
  }
}

function getMaxMassFromDb(dbPath) {
  try {
    if (!fs.existsSync(dbPath)) return 0;
    const Database = require("better-sqlite3");
    const db = new Database(dbPath, { readonly: true });
    const row = db.prepare("SELECT MAX(mass) AS m FROM max_mass").get();
    db.close();
    return row?.m ?? 0;
  } catch (e) {
    return 0;
  }
}

function maybeIngestWriter() {
  if (!USE_WRITER && !AUTO_INGEST) return null;
  if (!fs.existsSync(WRITER_JSONL_PATH)) {
    console.error("[run-until-10k] No stats.jsonl, skip ingest:", WRITER_JSONL_PATH);
    return null;
  }
  const ingestScript = path.join(__dirname, "ingest-stats-jsonl.cjs");
  const r = spawnSync(process.execPath, [ingestScript, "--jsonl", WRITER_JSONL_PATH, "--db", WRITER_DB_PATH], {
    cwd: ROOT,
    stdio: "inherit",
  });
  if (r.status !== 0) {
    console.error("[run-until-10k] ingest failed");
    return null;
  }
  return WRITER_DB_PATH;
}

function killChildren(children) {
  children.forEach((c) => { try { c.kill("SIGTERM"); } catch (_) {} });
}

function runRound(preset, onStderrChunk) {
  const baseEnv = {
    ...process.env,
    COLLECT_DB: process.env.COLLECT_DB ?? (USE_WRITER ? "0" : "1"),
    STATS_DB_PATH: STATS_DB_PATH,
    STATS_PRESET: preset.name,
    ...preset.env,
  };
  const children = [];
  for (let i = 0; i < nBots; i++) {
    const child = spawn(process.execPath, [CLI, "--mode", "headless", "--index", String(i)], {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "pipe"],
      env: baseEnv,
    });
    const prefix = "[" + i + "] ";
    child.stdout?.on("data", (chunk) => process.stdout.write(prefix + chunk.toString()));
    child.stderr?.on("data", (chunk) => {
      const s = chunk.toString();
      process.stderr.write(prefix + s);
      if (onStderrChunk) onStderrChunk(s);
    });
    child.on("error", (err) => console.error(prefix, "error:", err));
    child.on("exit", (code, signal) => console.error(prefix, "exit", code ?? signal));
    children.push(child);
  }
  return children;
}

function main() {
  if (!fs.existsSync(DATA_DB_DIR)) fs.mkdirSync(DATA_DB_DIR, { recursive: true });
  if (!fs.existsSync(DATA_ARTIFACTS_DIR)) fs.mkdirSync(DATA_ARTIFACTS_DIR, { recursive: true });

  console.error("[run-until-10k] target mass:", TARGET_MASS, "| bots:", nBots, "| round:", roundMin, "min | agent:", useAgent, useCursorAgent ? "| Cursor CLI: on" : "");

  let iter = 0;
  let agentPresetForNext = null;
  function runNext() {
    if (iter >= MAX_ITERATIONS) {
      console.error("[run-until-10k] max iterations reached, stopping");
      process.exit(1);
      return;
    }

    let preset;
    if (useAgent && agentPresetForNext) {
      preset = agentPresetForNext;
      agentPresetForNext = null;
    } else if (useAgent && iter === 0) {
      const env = getAgentNextEnv(0, "default", 0, USE_WRITER ? WRITER_DB_PATH : STATS_DB_PATH);
      preset = env ? { name: "agent", env } : PRESETS[0];
    } else {
      preset = PRESETS[iter % PRESETS.length];
    }
    try { fs.writeFileSync(LAST_ROUND_PATH, JSON.stringify(preset.env), "utf8"); } catch (_) {}

    console.error("[run-until-10k] iteration", iter + 1, "preset:", preset.name, useAgent ? "(agent)" : "");

    const build = spawnSync("npm", ["run", "build"], { cwd: ROOT, stdio: "inherit" });
    if (build.status !== 0) {
      console.error("[run-until-10k] build failed");
      process.exit(1);
      return;
    }

    let targetReached = false;
    const children = runRound(preset, (chunk) => {
      if (chunk.includes("REACHED " + TARGET_MASS) || chunk.includes("[TARGET]")) targetReached = true;
    });

    let roundEnded = false;
    function endRound() {
      if (roundEnded) return;
      roundEnded = true;
      clearInterval(checkInterval);
      killChildren(children);
      setTimeout(() => {
        const analysisDbPath = maybeIngestWriter() || STATS_DB_PATH;
        const maxMass = getMaxMassFromDb(analysisDbPath);
        console.error("[run-until-10k] round end, max mass in DB:", maxMass);

        if (maxMass >= TARGET_MASS) {
          console.error("[run-until-10k] SUCCESS: reached", TARGET_MASS, "mass");
          process.exit(0);
          return;
        }
        iter++;
        if (useAgent) {
          if (useCursorAgent) {
            writeCursorAgentBrief(iter - 1, preset.name, maxMass, analysisDbPath);
            console.error("[run-until-10k] running Cursor CLI (agent chat)...");
            if (runCursorAgentChat()) {
              const cursorEnv = readCursorAgentOutput();
              if (cursorEnv && Object.keys(cursorEnv).length > 0) {
                agentPresetForNext = { name: "cursor-agent", env: cursorEnv };
              }
            }
          }
          if (!agentPresetForNext) {
            const nextEnv = getAgentNextEnv(iter, preset.name, maxMass, analysisDbPath);
            agentPresetForNext = nextEnv ? { name: "agent", env: nextEnv } : null;
          }
          if (!agentPresetForNext) agentPresetForNext = { name: PRESETS[iter % PRESETS.length].name, env: PRESETS[iter % PRESETS.length].env };
        }
        runNext();
      }, 2500);
    }

    const roundEnd = Date.now() + ROUND_MS;
    const checkInterval = setInterval(() => {
      if (targetReached || Date.now() >= roundEnd) endRound();
    }, 5000);
    setTimeout(endRound, ROUND_MS + 1000);
  }

  runNext();
}

process.on("SIGINT", () => {
  console.error("[run-until-10k] interrupted");
  process.exit(130);
});
process.on("SIGTERM", () => process.exit(0));

main();
