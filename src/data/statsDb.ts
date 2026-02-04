/**
 * Сбор статистики ботов в SQLite.
 * Включается только при COLLECT_DB=1 (или true) и отсутствии STATS_WRITER_URL.
 * Если задан STATS_WRITER_URL — боты шлют в сервис, в локальную БД не пишем (избегаем многопроцессной записи в один файл).
 */

import path from "node:path";
import fs from "node:fs";
import { createRequire } from "node:module";
import { getDataDbDir } from "../config.js";

const require = createRequire(import.meta.url);

const COLLECT_ENV = "COLLECT_DB";
const PATH_ENV = "STATS_DB_PATH";
const WRITER_URL_ENV = "STATS_WRITER_URL";

export interface StatsEntry {
  t: number;
  phase: string;
  place: number | null;
  action: string;
  mass: number;
  kills: number;
  x: number;
  y: number;
  orbs: number;
  players: number;
  dangerCount?: number | null;
  nearestDangerDist?: number | null;
  nearestOrbDist?: number | null;
  safeZoneDist?: number | null;
  inSafeZone?: number | null;
}

/** Параметры сессии для корректировки поведения (класс, пресет, комната, вариант A/B). */
export interface SessionStartOptions {
  classId?: number;
  presetName?: string | null;
  colyseusSessionId?: string | null;
  /** Вариант для A/B теста (control, treatment). */
  variant?: string | null;
}

/** Итог сессии при отключении (причина, финальное состояние). */
export interface SessionEndOptions {
  reason?: string;
  leaveCode?: number;
  finalPhase?: string | null;
  finalMass?: number | null;
  finalPlace?: number | null;
}

let db: import("better-sqlite3").Database | null = null;
let currentSessionId: number | null = null;
/** Раз в N записей stats делаем checkpoint WAL → основной файл, чтобы размер .db рос. */
const CHECKPOINT_EVERY_STATS = 50;
let statsInsertCount = 0;

function shouldCollect(): boolean {
  if ((process.env[WRITER_URL_ENV] ?? "").trim()) return false;
  const env = process.env[COLLECT_ENV];
  if (env === "1" || env === "true") return true;
  if (process.env[PATH_ENV]) return true;
  return false;
}

function getDbPath(): string {
  const p = process.env[PATH_ENV];
  if (p) return path.resolve(process.cwd(), p);
  return path.join(getDataDbDir(), "stats.db");
}

/**
 * Инициализирует БД при первом вызове, если сбор включён. Вызывается из headless.
 */
export function getOrInitStatsDb(): {
  startSession: (botName: string, options?: SessionStartOptions) => number | null;
  endSession: (sessionId: number, options?: SessionEndOptions) => void;
  insertStats: (sessionId: number, entry: StatsEntry) => void;
  recordMaxMass: (botName: string, mass: number) => void;
} | null {
  if (!shouldCollect()) return null;
  if (db) {
    return {
      startSession: startSessionImpl,
      endSession: endSessionImpl,
      insertStats: insertStatsImpl,
      recordMaxMass: recordMaxMassImpl,
    };
  }
  try {
    const Database = require("better-sqlite3") as new (path: string, options?: { readonly?: boolean; timeout?: number }) => import("better-sqlite3").Database;
    const dbPath = getDbPath();
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    db = new Database(dbPath, { timeout: 30_000 });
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
    ensureSessionColumns();
    ensureStatsColumns();
    console.error("[statsDb] opened:", dbPath);
    return {
      startSession: startSessionImpl,
      endSession: endSessionImpl,
      insertStats: insertStatsImpl,
      recordMaxMass: recordMaxMassImpl,
    };
  } catch (err) {
    console.error("[statsDb] init failed:", err);
    return null;
  }
}

function ensureSessionColumns(): void {
  if (!db) return;
  const columns = (db.prepare("PRAGMA table_info(sessions)").all() as { name: string }[]).map((r) => r.name);
  const add = (col: string, sql: string) => {
    if (!columns.includes(col)) {
      try {
        db!.exec(sql);
        columns.push(col);
      } catch (e: unknown) {
        const err = e as { code?: string; message?: string };
        if (err.code !== "SQLITE_ERROR" || !String(err.message || "").includes("duplicate column")) {
          console.error("[statsDb] add column", col, e);
        }
      }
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

function ensureStatsColumns(): void {
  if (!db) return;
  const columns = (db.prepare("PRAGMA table_info(stats)").all() as { name: string }[]).map((r) => r.name);
  const add = (col: string, sql: string) => {
    if (!columns.includes(col)) {
      try {
        db!.exec(sql);
        columns.push(col);
      } catch (e: unknown) {
        const err = e as { code?: string; message?: string };
        if (err.code !== "SQLITE_ERROR" || !String(err.message || "").includes("duplicate column")) {
          console.error("[statsDb] add column", col, e);
        }
      }
    }
  };
  add("danger_count", "ALTER TABLE stats ADD COLUMN danger_count INTEGER");
  add("nearest_danger_dist", "ALTER TABLE stats ADD COLUMN nearest_danger_dist REAL");
  add("nearest_orb_dist", "ALTER TABLE stats ADD COLUMN nearest_orb_dist REAL");
  add("safe_zone_dist", "ALTER TABLE stats ADD COLUMN safe_zone_dist REAL");
  add("in_safe_zone", "ALTER TABLE stats ADD COLUMN in_safe_zone INTEGER");
}

function startSessionImpl(botName: string, options?: SessionStartOptions): number | null {
  if (!db) return null;
  try {
    const classId = options?.classId ?? null;
    const presetName = options?.presetName ?? null;
    const colyseusSessionId = options?.colyseusSessionId ?? null;
    const variant = options?.variant ?? null;
    const stmt = db.prepare(
      "INSERT INTO sessions (bot_name, started_at, class_id, preset_name, colyseus_session_id, variant) VALUES (?, ?, ?, ?, ?, ?)"
    );
    const info = stmt.run(botName, Date.now(), classId, presetName, colyseusSessionId, variant);
    currentSessionId = info.lastInsertRowid as number;
    return currentSessionId;
  } catch (err) {
    console.error("[statsDb] startSession failed:", err);
    closeDbOnCorrupt(err);
    return null;
  }
}

function endSessionImpl(sessionId: number, options?: SessionEndOptions): void {
  if (!db) return;
  try {
    const reason = options?.reason ?? null;
    const leaveCode = options?.leaveCode;
    const endReason = leaveCode != null ? `${reason ?? "leave"}_${leaveCode}` : (reason ?? null);
    db.prepare(
      "UPDATE sessions SET ended_at = ?, end_reason = ?, final_phase = ?, final_mass = ?, final_place = ? WHERE id = ?"
    ).run(
      Date.now(),
      endReason,
      options?.finalPhase ?? null,
      options?.finalMass ?? null,
      options?.finalPlace ?? null,
      sessionId
    );
    if (currentSessionId === sessionId) currentSessionId = null;
  } catch (err) {
    console.error("[statsDb] endSession failed:", err);
    closeDbOnCorrupt(err);
  }
}

function insertStatsImpl(sessionId: number, entry: StatsEntry): void {
  if (!db) return;
  try {
    db.prepare(
      "INSERT INTO stats (session_id, t, phase, place, action, mass, kills, x, y, orbs, players, danger_count, nearest_danger_dist, nearest_orb_dist, safe_zone_dist, in_safe_zone) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(
      sessionId,
      entry.t,
      entry.phase,
      entry.place,
      entry.action,
      entry.mass,
      entry.kills,
      entry.x,
      entry.y,
      entry.orbs,
      entry.players,
      entry.dangerCount ?? null,
      entry.nearestDangerDist ?? null,
      entry.nearestOrbDist ?? null,
      entry.safeZoneDist ?? null,
      entry.inSafeZone ?? null
    );
    statsInsertCount += 1;
    if (statsInsertCount >= CHECKPOINT_EVERY_STATS) {
      statsInsertCount = 0;
      try {
        db.pragma("wal_checkpoint(PASSIVE)");
      } catch (_) {
        // checkpoint не критичен
      }
    }
  } catch (err) {
    console.error("[statsDb] insertStats failed:", err);
    closeDbOnCorrupt(err);
  }
}

function closeDbOnCorrupt(err: unknown): void {
  const e = err as { code?: string };
  if (e?.code === "SQLITE_CORRUPT" && db) {
    try {
      db.close();
    } catch (_) {}
    db = null;
    console.error("[statsDb] DB corrupted, closed. Restart and replace stats DB file to resume collecting.");
  }
}

function recordMaxMassImpl(botName: string, mass: number): void {
  if (!db) return;
  try {
    db.prepare("INSERT INTO max_mass (bot_name, mass, at) VALUES (?, ?, ?)").run(botName, mass, Date.now());
  } catch (err) {
    console.error("[statsDb] recordMaxMass failed:", err);
    closeDbOnCorrupt(err);
  }
}
