#!/usr/bin/env node
/**
 * Заполнение всех комнат "arena" ботами: опрашивает Colyseus getAvailableRooms("arena"),
 * для каждой новой комнаты запускает N ботов с ROOM_ID=roomId (joinById).
 * Чтобы боты были везде (браузер, мобилка, matchmaking) — запусти этот скрипт вместе с swarm или вместо него.
 *
 * Использование: node scripts/run-room-filler.cjs [--bots-per-room N] [--poll-ms M]
 * ENV: WS_URL, META_URL, BOT_FIRST_DELAY_MS, BOTS_PER_ROOM (по умолчанию 5), ROOM_FILLER_POLL_MS (15000).
 */

const { spawn } = require("child_process");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const CLI = path.join(ROOT, "dist", "cli.js");
const ROOM_NAME = "arena";

const args = process.argv.slice(2);
const botsPerRoomIdx = args.indexOf("--bots-per-room");
const pollMsIdx = args.indexOf("--poll-ms");
const BOTS_PER_ROOM = Math.min(20, Math.max(1, botsPerRoomIdx >= 0 && args[botsPerRoomIdx + 1] != null ? parseInt(args[botsPerRoomIdx + 1], 10) : parseInt(process.env.BOTS_PER_ROOM || "5", 10)));
const POLL_MS = Math.max(5000, pollMsIdx >= 0 && args[pollMsIdx + 1] != null ? parseInt(args[pollMsIdx + 1], 10) : parseInt(process.env.ROOM_FILLER_POLL_MS || "15000", 10));

const WS_URL = (process.env.WS_URL || "ws://localhost:2567").trim();
const baseEnv = { ...process.env, USE_MATCHMAKING: "0" };

/** roomId -> Set of child processes (или просто флаг: мы уже заполнили эту комнату) */
const filledRooms = new Set();
const roomChildren = new Map();

let Client;
try {
  Client = require("colyseus.js").Client;
} catch (e) {
  console.error("[room-filler] colyseus.js not found. npm install");
  process.exit(1);
}

function hashRoomId(roomId) {
  let h = 0;
  for (let i = 0; i < roomId.length; i++) {
    h = ((h << 5) - h) + roomId.charCodeAt(i) | 0;
  }
  return Math.abs(h);
}

function startBotsForRoom(roomId) {
  if (filledRooms.has(roomId)) return;
  filledRooms.add(roomId);
  const baseIndex = hashRoomId(roomId) % Math.max(1, 100 - BOTS_PER_ROOM);
  const children = [];
  for (let i = 0; i < BOTS_PER_ROOM; i++) {
    const idx = baseIndex + i;
    const env = {
      ...baseEnv,
      ROOM_ID: roomId,
      BOT_CLASS_ID: String(i % 3),
    };
    const child = spawn(process.execPath, [CLI, "--mode", "headless", "--index", String(idx)], {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "pipe"],
      env,
    });
    const prefix = `[${roomId.slice(0, 8)}:${i}] `;
    child.stdout?.on("data", (chunk) => process.stdout.write(prefix + chunk.toString()));
    child.stderr?.on("data", (chunk) => process.stderr.write(prefix + chunk.toString()));
    child.on("error", (err) => console.error(prefix, "error:", err));
    child.on("exit", (code, signal) => {
      console.error(prefix, "exit", code ?? signal);
    });
    children.push(child);
  }
  roomChildren.set(roomId, children);
  console.error("[room-filler] room", roomId.slice(0, 12) + "...", "filled with", BOTS_PER_ROOM, "bots");
}

function stopBotsForRoom(roomId) {
  const children = roomChildren.get(roomId);
  if (children) {
    children.forEach((c) => { try { c.kill("SIGTERM"); } catch (_) {} });
    roomChildren.delete(roomId);
  }
  filledRooms.delete(roomId);
}

async function poll() {
  const client = new Client(WS_URL);
  try {
    const rooms = await client.getAvailableRooms(ROOM_NAME);
    const currentIds = new Set(rooms.map((r) => r.roomId));
    for (const r of rooms) {
      if (!filledRooms.has(r.roomId)) startBotsForRoom(r.roomId);
    }
    for (const roomId of filledRooms) {
      if (!currentIds.has(roomId)) {
        console.error("[room-filler] room", roomId.slice(0, 12) + "...", "ended, stop bots");
        stopBotsForRoom(roomId);
      }
    }
  } catch (err) {
    console.error("[room-filler] poll error:", err.message);
  }
}

async function main() {
  console.error("[room-filler] WS_URL=" + WS_URL + " | bots per room=" + BOTS_PER_ROOM + " | poll every " + POLL_MS / 1000 + "s");
  console.error("[room-filler] Build first: npm run build");
  await poll();
  const t = setInterval(poll, POLL_MS);
  process.on("SIGINT", () => {
    clearInterval(t);
    roomChildren.forEach((children) => children.forEach((c) => { try { c.kill("SIGTERM"); } catch (_) {} }));
    process.exit(0);
  });
  process.on("SIGTERM", () => {
    clearInterval(t);
    roomChildren.forEach((children) => children.forEach((c) => { try { c.kill("SIGTERM"); } catch (_) {} }));
    process.exit(0);
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
