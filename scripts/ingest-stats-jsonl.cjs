#!/usr/bin/env node
/**
 * Импорт JSONL (writer) -> SQLite (sessions/stats/max_mass).
 * Использование:
 *   node scripts/ingest-stats-jsonl.cjs [--jsonl path] [--db path]
 */

const fs = require("fs");
const path = require("path");
const readline = require("readline");

const args = process.argv.slice(2);
const jsonlIdx = args.indexOf("--jsonl");
const dbIdx = args.indexOf("--db");
const DATA_DIR = path.join(process.cwd(), process.env.SLIMEARENA_DATA_DIR || "slimearena-data");
const DATA_DB_DIR = path.join(DATA_DIR, "db");
const jsonlPath = jsonlIdx >= 0 && args[jsonlIdx + 1]
  ? args[jsonlIdx + 1]
  : path.join(DATA_DB_DIR, "stats.jsonl");
const dbPath = dbIdx >= 0 && args[dbIdx + 1]
  ? args[dbIdx + 1]
  : path.join(DATA_DB_DIR, "stats-writer.db");

if (!fs.existsSync(jsonlPath)) {
  console.error("[ingest-jsonl] no file:", jsonlPath);
  process.exit(1);
}

const Database = require("better-sqlite3");
const db = new Database(dbPath, { timeout: 30000 });
db.pragma("journal_mode = WAL");
db.pragma("busy_timeout = 30000");

db.exec(`
  CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bot_name TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    ended_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS stats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL REFERENCES sessions(id),
    t INTEGER NOT NULL,
    phase TEXT,
    place INTEGER,
    action TEXT,
    mass INTEGER NOT NULL,
    kills INTEGER NOT NULL,
    x INTEGER NOT NULL,
    y INTEGER NOT NULL,
    orbs INTEGER NOT NULL,
    players INTEGER NOT NULL,
    danger_count INTEGER,
    nearest_danger_dist REAL,
    nearest_orb_dist REAL,
    safe_zone_dist REAL,
    in_safe_zone INTEGER
  );
  CREATE TABLE IF NOT EXISTS max_mass (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bot_name TEXT NOT NULL,
    mass INTEGER NOT NULL,
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_stats_session ON stats(session_id);
  CREATE INDEX IF NOT EXISTS idx_max_mass_bot ON max_mass(bot_name);
`);

function ensureSessionColumns() {
  const columns = db.prepare("PRAGMA table_info(sessions)").all().map((r) => r.name);
  const add = (col, sql) => {
    if (!columns.includes(col)) {
      db.exec(sql);
      columns.push(col);
    }
  };
  add("class_id", "ALTER TABLE sessions ADD COLUMN class_id INTEGER");
  add("preset_name", "ALTER TABLE sessions ADD COLUMN preset_name TEXT");
  add("colyseus_session_id", "ALTER TABLE sessions ADD COLUMN colyseus_session_id TEXT");
  add("end_reason", "ALTER TABLE sessions ADD COLUMN end_reason TEXT");
  add("final_phase", "ALTER TABLE sessions ADD COLUMN final_phase TEXT");
  add("final_mass", "ALTER TABLE sessions ADD COLUMN final_mass INTEGER");
  add("final_place", "ALTER TABLE sessions ADD COLUMN final_place INTEGER");
  add("variant", "ALTER TABLE sessions ADD COLUMN variant TEXT");
}
ensureSessionColumns();

function ensureStatsColumns() {
  const columns = db.prepare("PRAGMA table_info(stats)").all().map((r) => r.name);
  const add = (col, sql) => {
    if (!columns.includes(col)) {
      db.exec(sql);
      columns.push(col);
    }
  };
  add("danger_count", "ALTER TABLE stats ADD COLUMN danger_count INTEGER");
  add("nearest_danger_dist", "ALTER TABLE stats ADD COLUMN nearest_danger_dist REAL");
  add("nearest_orb_dist", "ALTER TABLE stats ADD COLUMN nearest_orb_dist REAL");
  add("safe_zone_dist", "ALTER TABLE stats ADD COLUMN safe_zone_dist REAL");
  add("in_safe_zone", "ALTER TABLE stats ADD COLUMN in_safe_zone INTEGER");
}
ensureStatsColumns();

const insertSession = db.prepare(
  "INSERT INTO sessions (bot_name, started_at, class_id, preset_name, colyseus_session_id, variant) VALUES (?, ?, ?, ?, ?, ?)"
);
const updateSession = db.prepare(
  "UPDATE sessions SET ended_at = ?, end_reason = ?, final_phase = ?, final_mass = ?, final_place = ? WHERE id = ?"
);
const insertStats = db.prepare(
  "INSERT INTO stats (session_id, t, phase, place, action, mass, kills, x, y, orbs, players, danger_count, nearest_danger_dist, nearest_orb_dist, safe_zone_dist, in_safe_zone) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
);
const insertMax = db.prepare("INSERT INTO max_mass (bot_name, mass, at) VALUES (?, ?, ?)");

const sessionMap = new Map(); // key: botName|sessionId -> session_id

function keyFor(botName, sessionId) {
  return `${botName}||${sessionId || ""}`;
}

function toUnixMs(at) {
  if (!at) return Date.now();
  const n = Date.parse(at);
  return Number.isFinite(n) ? n : Date.now();
}

const tx = db.transaction((handler) => handler());

let total = 0;
let statsCount = 0;
let sessionCount = 0;
let maxCount = 0;

async function run() {
  const rl = readline.createInterface({
    input: fs.createReadStream(jsonlPath, "utf8"),
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    if (!line.trim()) continue;
    let payload;
    try {
      payload = JSON.parse(line);
    } catch {
      continue;
    }
    total += 1;
    const type = payload.type;
    const botName = payload.botName || "unknown";
    const sessionId = payload.sessionId || null;
    const key = keyFor(botName, sessionId);
    const atMs = toUnixMs(payload.at);

    if (type === "session_start") {
      const id = tx(() => insertSession.run(
        botName,
        atMs,
        payload.classId ?? null,
        payload.presetName ?? null,
        payload.colyseusSessionId ?? sessionId,
        payload.variant ?? null
      ).lastInsertRowid);
      sessionMap.set(key, Number(id));
      sessionCount += 1;
      continue;
    }

    let sessionRowId = sessionMap.get(key);
    if (!sessionRowId) {
      // fallback: создаём сессию на лету
      const id = tx(() => insertSession.run(
        botName,
        atMs,
        payload.classId ?? null,
        payload.presetName ?? null,
        payload.colyseusSessionId ?? sessionId,
        payload.variant ?? null
      ).lastInsertRowid);
      sessionRowId = Number(id);
      sessionMap.set(key, sessionRowId);
      sessionCount += 1;
    }

    if (type === "stats") {
      const e = payload.entry || {};
      tx(() => insertStats.run(
        sessionRowId,
        e.t ?? Math.round(atMs / 1000),
        e.phase ?? null,
        e.place ?? null,
        e.action ?? null,
        e.mass ?? 0,
        e.kills ?? 0,
        e.x ?? 0,
        e.y ?? 0,
        e.orbs ?? 0,
        e.players ?? 0,
        e.dangerCount ?? null,
        e.nearestDangerDist ?? null,
        e.nearestOrbDist ?? null,
        e.safeZoneDist ?? null,
        e.inSafeZone ?? null
      ));
      statsCount += 1;
      continue;
    }

    if (type === "max_mass") {
      tx(() => insertMax.run(botName, payload.mass ?? 0, atMs));
      maxCount += 1;
      continue;
    }

    if (type === "session_end") {
      const reason = payload.reason ?? null;
      const leaveCode = payload.leaveCode;
      const endReason = leaveCode != null ? `${reason ?? "leave"}_${leaveCode}` : (reason ?? null);
      tx(() => updateSession.run(
        atMs,
        endReason,
        payload.finalPhase ?? null,
        payload.finalMass ?? null,
        payload.finalPlace ?? null,
        sessionRowId
      ));
      continue;
    }
  }

  console.error("[ingest-jsonl] done:", {
    total,
    sessions: sessionCount,
    stats: statsCount,
    maxMass: maxCount,
    db: dbPath,
  });
  db.close();
}

run().catch((err) => {
  console.error("[ingest-jsonl] failed:", err);
  process.exit(1);
});
