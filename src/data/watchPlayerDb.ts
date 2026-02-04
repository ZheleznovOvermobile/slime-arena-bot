/**
 * БД для наблюдения за игроком по имени (WATCH_PLAYER_NAME).
 * Один процесс — одна БД, без гонок с основной статистикой.
 */

import path from "node:path";
import fs from "node:fs";
import { createRequire } from "node:module";
import { getDataDbDir } from "../config.js";

const require = createRequire(import.meta.url);

const PATH_ENV = "WATCH_DB_PATH";

export interface WatchSnapshot {
  t: number;
  phase: string;
  x: number;
  y: number;
  mass: number;
  kills: number;
  place: number | null;
  orbsCount: number;
  playersCount: number;
  nearestOrbDist?: number | null;
  nearestDangerDist?: number | null;
  dangerCount?: number | null;
  safeZoneDist?: number | null;
  inSafeZone?: number | null;
}

let db: import("better-sqlite3").Database | null = null;
let currentSessionId: number | null = null;

function getDbPath(): string {
  const p = process.env[PATH_ENV];
  if (p) return path.resolve(process.cwd(), p);
  return path.join(getDataDbDir(), "watch.db");
}

export function getOrInitWatchDb(): {
  startSession: (roomId: string) => number | null;
  endSession: (sessionId: number) => void;
  insertSnapshot: (sessionId: number, entry: WatchSnapshot) => void;
} | null {
  if (db) {
    return {
      startSession: startSessionImpl,
      endSession: endSessionImpl,
      insertSnapshot: insertSnapshotImpl,
    };
  }
  try {
    const Database = require("better-sqlite3") as new (
      path: string,
      options?: { readonly?: boolean; timeout?: number }
    ) => import("better-sqlite3").Database;
    const dbPath = getDbPath();
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    db = new Database(dbPath, { timeout: 30_000 });
    db.pragma("journal_mode = WAL");
    db.pragma("busy_timeout = 30000");
    db.exec(`
      CREATE TABLE IF NOT EXISTS watch_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        room_id TEXT,
        started_at INTEGER NOT NULL,
        ended_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS watch_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id INTEGER NOT NULL REFERENCES watch_sessions(id),
        t INTEGER NOT NULL,
        phase TEXT,
        x INTEGER NOT NULL,
        y INTEGER NOT NULL,
        mass INTEGER NOT NULL,
        kills INTEGER NOT NULL,
        place INTEGER,
        orbs_count INTEGER NOT NULL,
        players_count INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_watch_session ON watch_snapshots(session_id);
    `);
    ensureWatchSnapshotColumns();
    console.error("[watchDb] opened:", dbPath);
    return {
      startSession: startSessionImpl,
      endSession: endSessionImpl,
      insertSnapshot: insertSnapshotImpl,
    };
  } catch (err) {
    console.error("[watchDb] init failed:", err);
    return null;
  }
}

function ensureWatchSnapshotColumns(): void {
  if (!db) return;
  const columns = (db.prepare("PRAGMA table_info(watch_snapshots)").all() as { name: string }[]).map((r) => r.name);
  const add = (col: string, sql: string) => {
    if (!columns.includes(col)) {
      try {
        db!.exec(sql);
        columns.push(col);
      } catch (e: unknown) {
        const err = e as { code?: string; message?: string };
        if (err?.code !== "SQLITE_ERROR" || !String(err.message || "").includes("duplicate column")) {
          console.error("[watchDb] add column", col, e);
        }
      }
    }
  };
  add("nearest_orb_dist", "ALTER TABLE watch_snapshots ADD COLUMN nearest_orb_dist REAL");
  add("nearest_danger_dist", "ALTER TABLE watch_snapshots ADD COLUMN nearest_danger_dist REAL");
  add("danger_count", "ALTER TABLE watch_snapshots ADD COLUMN danger_count INTEGER");
  add("safe_zone_dist", "ALTER TABLE watch_snapshots ADD COLUMN safe_zone_dist REAL");
  add("in_safe_zone", "ALTER TABLE watch_snapshots ADD COLUMN in_safe_zone INTEGER");
}

function startSessionImpl(roomId: string): number | null {
  if (!db) return null;
  try {
    const stmt = db.prepare("INSERT INTO watch_sessions (room_id, started_at) VALUES (?, ?)");
    const info = stmt.run(roomId, Date.now());
    currentSessionId = info.lastInsertRowid as number;
    return currentSessionId;
  } catch (err) {
    console.error("[watchDb] startSession failed:", err);
    return null;
  }
}

function endSessionImpl(sessionId: number): void {
  if (!db) return;
  try {
    db.prepare("UPDATE watch_sessions SET ended_at = ? WHERE id = ?").run(Date.now(), sessionId);
    if (currentSessionId === sessionId) currentSessionId = null;
  } catch (err) {
    console.error("[watchDb] endSession failed:", err);
  }
}

function insertSnapshotImpl(sessionId: number, entry: WatchSnapshot): void {
  if (!db) return;
  try {
    db.prepare(
      "INSERT INTO watch_snapshots (session_id, t, phase, x, y, mass, kills, place, orbs_count, players_count, nearest_orb_dist, nearest_danger_dist, danger_count, safe_zone_dist, in_safe_zone) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(
      sessionId,
      entry.t,
      entry.phase,
      entry.x,
      entry.y,
      entry.mass,
      entry.kills,
      entry.place,
      entry.orbsCount,
      entry.playersCount,
      entry.nearestOrbDist ?? null,
      entry.nearestDangerDist ?? null,
      entry.dangerCount ?? null,
      entry.safeZoneDist ?? null,
      entry.inSafeZone ?? null
    );
  } catch (err) {
    console.error("[watchDb] insertSnapshot failed:", err);
  }
}
