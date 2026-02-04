#!/usr/bin/env node
/**
 * Single-writer сервис для записи JSONL в файл.
 * Принимает POST с JSON и пишет одну строку на запись.
 */

const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = parseInt(process.env.STATS_WRITER_PORT || "3005", 10);
const DATA_DIR = path.join(process.cwd(), process.env.SLIMEARENA_DATA_DIR || "slimearena-data");
const DATA_DB_DIR = path.join(DATA_DIR, "db");
const OUT_PATH = process.env.STATS_WRITER_PATH || path.join(DATA_DB_DIR, "stats.jsonl");
const MAX_BODY_BYTES = 1024 * 1024;
const DEFAULT_ROTATE_MB = 256;
const DEFAULT_ROTATE_KEEP = 5;
const ROTATE_MB = parseInt(process.env.STATS_WRITER_ROTATE_MB || String(DEFAULT_ROTATE_MB), 10);
const ROTATE_KEEP = parseInt(process.env.STATS_WRITER_ROTATE_KEEP || String(DEFAULT_ROTATE_KEEP), 10);
const ROTATE_BYTES = ROTATE_MB > 0 ? ROTATE_MB * 1024 * 1024 : 0;

const dir = path.dirname(OUT_PATH);
if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
let stream = fs.createWriteStream(OUT_PATH, { flags: "a" });

function writeLine(line) {
  return new Promise((resolve, reject) => {
    const ok = stream.write(line + "\n", (err) => {
      if (err) reject(err);
    });
    if (ok) resolve();
    else stream.once("drain", resolve);
  });
}

let writeChain = Promise.resolve();
function enqueueLine(line) {
  writeChain = writeChain
    .then(() => rotateIfNeeded())
    .then(() => writeLine(line));
  return writeChain;
}

function rotateIfNeeded() {
  if (!ROTATE_BYTES || ROTATE_KEEP <= 0) return Promise.resolve();
  let size = 0;
  try {
    size = fs.statSync(OUT_PATH).size;
  } catch (_) {
    size = 0;
  }
  if (size < ROTATE_BYTES) return Promise.resolve();
  return new Promise((resolve) => {
    stream.end(() => {
      try {
        for (let i = ROTATE_KEEP - 1; i >= 1; i -= 1) {
          const src = `${OUT_PATH}.${i}`;
          const dst = `${OUT_PATH}.${i + 1}`;
          if (fs.existsSync(src)) fs.renameSync(src, dst);
        }
        if (fs.existsSync(OUT_PATH)) fs.renameSync(OUT_PATH, `${OUT_PATH}.1`);
      } catch (err) {
        console.error("[stats-writer] rotate failed:", err);
      }
      stream = fs.createWriteStream(OUT_PATH, { flags: "a" });
      resolve();
    });
  });
}

function sendJson(res, code, obj) {
  res.statusCode = code;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(obj));
}

function getLastLines(filePath, n) {
  if (!fs.existsSync(filePath)) return [];
  const content = fs.readFileSync(filePath, "utf8");
  const lines = content.split("\n").filter((l) => l.trim());
  return lines.slice(-Math.max(1, parseInt(n, 10) || 100)).map((l) => {
    try {
      return JSON.parse(l);
    } catch {
      return { raw: l };
    }
  });
}

function getSummary(dbPath) {
  if (!fs.existsSync(dbPath)) return null;
  try {
    const Database = require("better-sqlite3");
    const db = new Database(dbPath, { readonly: true });
    const sessions = db.prepare("SELECT COUNT(*) AS c FROM sessions").get().c;
    const statsRows = db.prepare("SELECT COUNT(*) AS c FROM stats").get().c;
    let maxMass = [];
    try {
      maxMass = db.prepare("SELECT bot_name, MAX(mass) AS mass FROM max_mass GROUP BY bot_name ORDER BY mass DESC LIMIT 50").all();
    } catch (_) {}
    db.close();
    return { sessions, statsRows, maxMass };
  } catch (e) {
    return { error: String(e.message || e) };
  }
}

function getAnalysis(dbPath, packRunPath) {
  if (!fs.existsSync(dbPath)) return null;
  try {
    const Database = require("better-sqlite3");
    const db = new Database(dbPath, { readonly: true });
    const rows = db.prepare("SELECT bot_name, MAX(mass) AS mass FROM max_mass GROUP BY bot_name ORDER BY mass DESC").all();
    const actions = db.prepare("SELECT action, COUNT(*) AS c FROM stats GROUP BY action ORDER BY c DESC").all();
    const phases = db.prepare("SELECT phase, COUNT(*) AS c FROM stats GROUP BY phase ORDER BY c DESC").all();
    const totalSessions = db.prepare("SELECT COUNT(*) AS c FROM sessions").get().c;
    const totalStats = db.prepare("SELECT COUNT(*) AS c FROM stats").get().c;
    let byVariant = [];
    const sessionCols = db.prepare("PRAGMA table_info(sessions)").all().map((r) => r.name);
    if (sessionCols.includes("variant")) {
      try {
        byVariant = db.prepare(`
          WITH bot_variant AS (SELECT bot_name, variant FROM sessions WHERE variant IS NOT NULL AND variant != '' GROUP BY bot_name),
          mass_per_bot AS (SELECT bot_name, MAX(mass) AS m FROM max_mass GROUP BY bot_name)
          SELECT bv.variant AS variant, COUNT(*) AS n, AVG(mp.m) AS avg_mass, MAX(mp.m) AS max_mass
          FROM bot_variant bv JOIN mass_per_bot mp ON bv.bot_name = mp.bot_name GROUP BY bv.variant
        `).all();
      } catch (_) {}
    }
    db.close();
    let meta = null;
    if (packRunPath && fs.existsSync(packRunPath)) {
      try {
        meta = JSON.parse(fs.readFileSync(packRunPath, "utf8"));
      } catch (_) {}
    }
    return { maxMassByBot: rows, actions, phases, totalSessions, totalStats, byVariant, packRun: meta ? { abTest: meta.abTest, botsCount: meta.bots && meta.bots.length } : null };
  } catch (e) {
    return { error: String(e.message || e) };
  }
}

const WRITER_DB_PATH = process.env.STATS_WRITER_DB_PATH || path.join(DATA_DB_DIR, "stats-writer.db");
const DATA_ARTIFACTS_DIR = path.join(DATA_DIR, "artifacts");
const PACK_RUN_PATH = path.join(DATA_ARTIFACTS_DIR, "pack-run.json");

const server = http.createServer((req, res) => {
  const url = new URL(req.url || "/", "http://localhost");
  const pathname = url.pathname;

  if (req.method === "GET") {
    if (pathname === "/" || pathname === "/health") {
      sendJson(res, 200, { ok: true, service: "stats-writer", path: OUT_PATH });
      return;
    }
    if (pathname === "/lines") {
      const n = url.searchParams.get("n") || "100";
      const lines = getLastLines(OUT_PATH, n);
      sendJson(res, 200, { count: lines.length, lines });
      return;
    }
    if (pathname === "/summary") {
      const summary = getSummary(WRITER_DB_PATH);
      if (!summary) {
        sendJson(res, 404, { error: "stats-writer.db not found (run ingest first)" });
        return;
      }
      sendJson(res, 200, summary);
      return;
    }
    if (pathname === "/analysis") {
      const dbPath = url.searchParams.get("db") || WRITER_DB_PATH;
      const analysis = getAnalysis(dbPath, PACK_RUN_PATH);
      if (!analysis || analysis.error) {
        sendJson(res, 404, { error: analysis && analysis.error ? analysis.error : "db not found (run ingest first)" });
        return;
      }
      sendJson(res, 200, analysis);
      return;
    }
    res.statusCode = 404;
    res.end("Not found");
    return;
  }

  if (req.method !== "POST") {
    res.statusCode = 405;
    res.end("Method not allowed");
    return;
  }

  let body = "";
  req.on("data", (chunk) => {
    body += chunk.toString();
    if (body.length > MAX_BODY_BYTES) {
      req.destroy();
    }
  });
  req.on("end", async () => {
    let payload;
    try {
      payload = JSON.parse(body || "{}");
    } catch {
      res.statusCode = 400;
      res.end("Invalid JSON");
      return;
    }
    if (!payload || typeof payload !== "object") payload = { value: payload };
    if (!payload.at) payload.at = new Date().toISOString();

    try {
      await enqueueLine(JSON.stringify(payload));
      res.statusCode = 200;
      res.end("ok");
    } catch (err) {
      console.error("[stats-writer] write failed:", err);
      res.statusCode = 500;
      res.end("write failed");
    }
  });
});

server.listen(PORT, () => {
  console.error("[stats-writer] listening on", PORT, "->", OUT_PATH);
});

function shutdown() {
  console.error("[stats-writer] shutdown");
  server.close(() => {
    stream.end(() => process.exit(0));
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
