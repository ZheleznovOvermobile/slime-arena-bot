#!/usr/bin/env node
/**
 * Проверка записи в stats.db: размеры файлов, число строк, включён ли сбор.
 * Использование: node scripts/check-stats-db.cjs [путь/к/stats.db]
 * Без аргумента — slimearena-data/db/stats.db.
 */

const path = require("path");
const fs = require("fs");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_DB = path.join(ROOT, process.env.SLIMEARENA_DATA_DIR || "slimearena-data", "db", "stats.db");
const dbPath = path.resolve(ROOT, process.argv[2] || DEFAULT_DB);

const collectDb = process.env.COLLECT_DB;
const statsDbPath = process.env.STATS_DB_PATH;
const wouldCollect = collectDb === "1" || collectDb === "true" || Boolean(statsDbPath);

console.log("--- Сбор в SQLite ---");
console.log("COLLECT_DB:", collectDb ?? "(не задан)");
console.log("STATS_DB_PATH:", statsDbPath ?? "(не задан)");
console.log("Сбор включён (боты пишут в БД):", wouldCollect ? "да" : "нет");
console.log("");

if (!fs.existsSync(dbPath)) {
  console.log("Файл БД не найден:", dbPath);
  console.log("При COLLECT_DB=1 или заданном STATS_DB_PATH боты создадут его при первом тике.");
  process.exit(0);
}

function size(path) {
  try {
    const s = fs.statSync(path);
    return s.size;
  } catch {
    return null;
  }
}

const main = size(dbPath);
const wal = size(dbPath + "-wal");
const shm = size(dbPath + "-shm");
const fmt = (n) => (n == null ? "—" : (n / 1024).toFixed(1) + " KB");

console.log("--- Размеры (при WAL рост может быть в .db-wal до checkpoint) ---");
console.log(dbPath + ":", fmt(main));
console.log(dbPath + "-wal:", fmt(wal));
console.log(dbPath + "-shm:", fmt(shm));
console.log("сумма:", fmt(main != null && wal != null ? main + (wal || 0) + (shm || 0) : null));
console.log("");

let db;
try {
  const Database = require("better-sqlite3");
  db = new Database(dbPath, { readonly: true });
} catch (e) {
  console.error("Не удалось открыть БД:", e.message);
  process.exit(1);
}

const sessions = db.prepare("SELECT COUNT(*) AS c FROM sessions").get().c;
const stats = db.prepare("SELECT COUNT(*) AS c FROM stats").get().c;
const maxMass = db.prepare("SELECT COUNT(*) AS c FROM max_mass").get().c;
const lastSession = db.prepare("SELECT id, bot_name, started_at, ended_at FROM sessions ORDER BY id DESC LIMIT 1").get();
const lastStats = db.prepare("SELECT id, session_id, t, action, mass FROM stats ORDER BY id DESC LIMIT 1").get();
db.close();

console.log("--- Записи ---");
console.log("sessions:", sessions);
console.log("stats (срезы ~каждые 15 с):", stats);
console.log("max_mass:", maxMass);
console.log("");
console.log("Последняя сессия:", lastSession ? `${lastSession.bot_name} id=${lastSession.id}` : "—");
console.log("Последний срез stats:", lastStats ? `id=${lastStats.id} t=${lastStats.t} action=${lastStats.action} mass=${lastStats.mass}` : "—");
console.log("");
console.log("Если размер .db почти не растёт при работающих ботах: 1) проверь COLLECT_DB=1 и STATS_DB_PATH; 2) в Docker swarm по умолчанию COLLECT_DB=0 (пишут в writer), тогда растёт stats.jsonl; 3) при WAL смотри также размер .db-wal.");
