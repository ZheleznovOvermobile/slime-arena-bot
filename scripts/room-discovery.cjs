#!/usr/bin/env node
/**
 * Сервис «у кого в комнате какой игрок».
 * Боты шлют POST /report { roomId, playerNames: string[] }.
 * Наблюдатель спрашивает GET /room?player=<WATCH_PLAYER_NAME> → { roomId } или 404.
 */

const http = require("http");
const url = require("url");

const PORT = parseInt(process.env.ROOM_DISCOVERY_PORT || "3006", 10);
const TTL_MS = parseInt(process.env.ROOM_DISCOVERY_TTL_MS || "60000", 10); // 1 min

/** roomId -> { playerNames: string[], at: number } */
const rooms = new Map();

function prune() {
  const now = Date.now();
  for (const [id, data] of rooms.entries()) {
    if (now - data.at > TTL_MS) rooms.delete(id);
  }
}

const server = http.createServer((req, res) => {
  const parsed = url.parse(req.url, true);
  const pathname = parsed.pathname || "";
  const query = parsed.query || {};

  res.setHeader("Content-Type", "application/json");

  if (req.method === "GET" && pathname === "/rooms") {
    prune();
    const list = [];
    for (const [roomId, data] of rooms.entries()) {
      list.push({ roomId, playerNames: data.playerNames || [], at: data.at });
    }
    res.statusCode = 200;
    res.end(JSON.stringify({ rooms: list }));
    return;
  }

  if (req.method === "GET" && (pathname === "/room" || pathname === "/")) {
    prune();
    const player = (query.player || "").trim();
    if (!player) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: "missing query: player" }));
      return;
    }
    const playerLower = player.toLowerCase();
    for (const [roomId, data] of rooms.entries()) {
      if (data.playerNames && data.playerNames.some((n) => (n || "").trim().toLowerCase() === playerLower)) {
        res.statusCode = 200;
        res.end(JSON.stringify({ roomId, at: data.at }));
        return;
      }
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: "room not found for player", player }));
    return;
  }

  if (req.method === "POST" && pathname === "/report") {
    let body = "";
    req.on("data", (chunk) => { body += chunk.toString(); });
    req.on("end", () => {
      prune();
      let payload;
      try {
        payload = JSON.parse(body || "{}");
      } catch {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: "invalid JSON" }));
        return;
      }
      const roomId = payload.roomId || payload.room_id;
      const playerNames = Array.isArray(payload.playerNames)
        ? payload.playerNames
        : Array.isArray(payload.player_names)
          ? payload.player_names
          : [];
      if (!roomId) {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: "missing roomId" }));
        return;
      }
      rooms.set(roomId, { playerNames, at: Date.now() });
      res.statusCode = 200;
      res.end(JSON.stringify({ ok: true, roomId }));
    });
    return;
  }

  res.statusCode = 404;
  res.end(JSON.stringify({ error: "not found" }));
});

server.listen(PORT, () => {
  console.error("[room-discovery] listening on", PORT, "TTL", TTL_MS, "ms");
});

function shutdown() {
  console.error("[room-discovery] shutdown");
  server.close(() => process.exit(0));
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
