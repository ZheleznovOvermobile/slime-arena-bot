#!/usr/bin/env node
/**
 * Проверка: зашёл ли наблюдаемый игрок (WATCH_PLAYER_NAME) в комнату и идёт ли запись в БД (WATCH_DB_PATH).
 * Использование: node scripts/check-watch.cjs
 * ENV: DISCOVERY_URL, WATCH_PLAYER_NAME (default Player), WATCH_DB_PATH (default slimearena-data/db/watch.db), SLIMEARENA_DATA_DIR
 */

const path = require("path");
const fs = require("fs");

const DATA_DIR = path.join(process.cwd(), process.env.SLIMEARENA_DATA_DIR || "slimearena-data");
const DATA_DB_DIR = path.join(DATA_DIR, "db");
const DISCOVERY_URL = (process.env.DISCOVERY_URL || process.env.ROOM_DISCOVERY_URL || "http://localhost:3006").replace(/\/$/, "");
const PLAYER_NAME = (process.env.WATCH_PLAYER_NAME || "Player").trim();
const DB_PATH = process.env.WATCH_DB_PATH || path.join(DATA_DB_DIR, "watch.db");

async function main() {
  console.log("Проверка наблюдаемого игрока:", PLAYER_NAME);
  console.log("Discovery:", DISCOVERY_URL);
  console.log("");

  let inRoom = false;
  let roomId = null;
  let roomAt = null;

  try {
    const res = await fetch(`${DISCOVERY_URL}/room?player=${encodeURIComponent(PLAYER_NAME)}`);
    const data = await res.json();
    if (res.ok && data.roomId) {
      inRoom = true;
      roomId = data.roomId;
      roomAt = data.at;
    }
  } catch (e) {
    console.log("Discovery недоступен:", e.message);
    console.log("Запусти discovery: npm run discovery");
    process.exit(1);
  }

  if (inRoom) {
    console.log("✓", PLAYER_NAME, "в комнате с ботами");
    console.log("  roomId:", roomId);
    if (roomAt) console.log("  обновлено:", new Date(roomAt).toISOString());
    console.log("");
    console.log("Наблюдатель подключится по joinById и пишет срезы в:");
    console.log("  ", DB_PATH);
    console.log("Интервал записи: каждые", process.env.WATCH_INTERVAL_MS || "15000", "мс");
  } else {
    console.log("✗", PLAYER_NAME, "пока не в комнате с ботами");
    console.log("");
    console.log("Когда зайдёт в ту же комнату, что и боты:");
    console.log("  1) Боты отправят состав комнаты в discovery (~20 с)");
    console.log("  2) Наблюдатель узнает roomId и подключится (~10 с)");
    console.log("  3) Начнётся запись в", DB_PATH);
  }

  if (fs.existsSync(DB_PATH)) {
    try {
      const Database = require("better-sqlite3");
      const db = new Database(DB_PATH, { readonly: true });
      const tableName = "watch_snapshots";
      const tableExists = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(tableName);
      if (!tableExists) {
        db.close();
        console.log("");
        console.log("Таблица", tableName, "в БД не найдена (старый формат?). Ожидаем запись от наблюдателя.");
        process.exit(0);
      }
      const cols = db.prepare("PRAGMA table_info(" + tableName + ")").all().map((r) => r.name);
      const hasTactical = cols.includes("nearest_orb_dist");
      const last = db.prepare(
        hasTactical
          ? "SELECT id, session_id, t, phase, mass, place, orbs_count, players_count, nearest_orb_dist, nearest_danger_dist, danger_count, safe_zone_dist, in_safe_zone FROM " + tableName + " ORDER BY id DESC LIMIT 1"
          : "SELECT id, session_id, t, phase, mass, place, orbs_count, players_count FROM " + tableName + " ORDER BY id DESC LIMIT 1"
      ).get();
      const sessionCount = db.prepare("SELECT COUNT(*) AS c FROM watch_sessions").get().c;
      const snapshotCount = db.prepare("SELECT COUNT(*) AS c FROM " + tableName).get().c;
      db.close();
      console.log("");
      console.log("--- БД наблюдателя ---");
      console.log("  Сессий:", sessionCount, "| срезов:", snapshotCount);
      if (last) {
        const tDate = new Date(last.t * 1000);
        let line = "  Последний срез: " + tDate.toISOString() + " | масса: " + last.mass + " | фаза: " + last.phase + " | место: " + last.place;
        if (last.nearest_orb_dist != null) {
          line += " | до орба: " + last.nearest_orb_dist + " | до угрозы: " + (last.nearest_danger_dist ?? "—") + " | угроз: " + (last.danger_count ?? "—") + " | в зоне: " + (last.in_safe_zone ?? "—");
        }
        console.log(line);
      } else {
        console.log("  Срезов пока нет (ожидаем появления", PLAYER_NAME, "в комнате)");
      }
    } catch (e) {
      console.log("");
      console.log("БД не прочитана:", e.message);
    }
  } else {
    console.log("");
    console.log("Файл БД пока не создан:", DB_PATH);
  }

  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
