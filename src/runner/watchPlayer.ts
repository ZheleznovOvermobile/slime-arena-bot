/**
 * Наблюдатель за игроком: подключается к комнате по имени (WATCH_PLAYER_NAME),
 * не играет (идл), находит игрока и пишет срезы в БД (WATCH_DB_PATH).
 */

import { Client } from "colyseus.js";
import type { BotConfig } from "../config.js";
import { getOrInitWatchDb } from "../data/watchPlayerDb.js";

const ROOM_NAME = "arena";
const WATCH_PLAYER_NAME = (process.env.WATCH_PLAYER_NAME || "Player").trim();
const WATCH_PLAYER_NAME_LOWER = WATCH_PLAYER_NAME.toLowerCase();
const WATCH_INTERVAL_MS = Math.max(5000, parseInt(process.env.WATCH_INTERVAL_MS || "15000", 10));
const RECONNECT_DELAY_MS = 5000;
const DISCOVERY_URL = (process.env.DISCOVERY_URL || process.env.ROOM_DISCOVERY_URL || "").trim();
const DISCOVERY_POLL_MS = Math.max(5000, parseInt(process.env.DISCOVERY_POLL_MS || "10000", 10));
const WATCH_ABSENT_LEAVE_MS = parseInt(process.env.WATCH_ABSENT_LEAVE_MS || "120000", 10);

interface RoomStateLike {
  phase?: string;
  players: { entries?: () => IterableIterator<[string, unknown]>; forEach?: (cb: (v: unknown, k: string) => void) => void; get?: (k: string) => unknown; [k: string]: unknown };
  orbs?: { entries?: () => IterableIterator<[string, unknown]> };
  leaderboard?: string[];
  [key: string]: unknown;
}

interface PlayerStateLike {
  x: number;
  y: number;
  mass: number;
  name?: string;
  nickname?: string;
  killCount?: number;
}

function mapEntries<K, V>(map: { entries?: () => IterableIterator<[K, V]>; forEach?: (cb: (v: V, k: K) => void) => void }): [K, V][] {
  if (!map) return [];
  if (typeof map.entries === "function") return [...map.entries()];
  if (typeof map.forEach === "function") {
    const out: [K, V][] = [];
    map.forEach((v, k) => out.push([k as K, v]));
    return out;
  }
  return [];
}

function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

const DANGER_MASS_RATIO = 1.35;
const DANGER_RADIUS = 400;

function collectOrbs(state: RoomStateLike): { x: number; y: number }[] {
  const orbs = state.orbs as { entries?: () => IterableIterator<[string, unknown]> } | undefined;
  if (!orbs) return [];
  return mapEntries<string, unknown>(orbs).map(([, o]) => {
    const obj = o as { x?: number; y?: number };
    return { x: obj.x ?? 0, y: obj.y ?? 0 };
  });
}

function collectSafeZones(state: RoomStateLike): { x: number; y: number; radius: number }[] {
  const out: { x: number; y: number; radius: number }[] = [];
  const hotZones = state.hotZones as { entries?: () => IterableIterator<[string, unknown]> } | undefined;
  if (hotZones) {
    for (const [, z] of mapEntries<string, unknown>(hotZones)) {
      const zone = z as { x?: number; y?: number; radius?: number };
      out.push({ x: zone.x ?? 0, y: zone.y ?? 0, radius: zone.radius ?? 150 });
    }
  }
  const safeZones = state.safeZones as Array<{ x?: number; y?: number; radius?: number }> | undefined;
  if (Array.isArray(safeZones)) {
    for (const z of safeZones) {
      out.push({ x: z.x ?? 0, y: z.y ?? 0, radius: z.radius ?? 200 });
    }
  }
  return out;
}

export async function runWatchPlayer(config: BotConfig): Promise<void> {
  const watchDb = getOrInitWatchDb();
  if (!watchDb) {
    console.error("[watch] WATCH_DB_PATH not set or DB init failed");
    return;
  }
  const db = watchDb;

  const client = new Client(config.wsUrl);

  async function discoverRoom(): Promise<string | null> {
    if (!DISCOVERY_URL) return null;
    try {
      const u = `${DISCOVERY_URL.replace(/\/$/, "")}/room?player=${encodeURIComponent(WATCH_PLAYER_NAME)}`;
      const res = await fetch(u);
      if (!res.ok) return null;
      const data = (await res.json()) as { roomId?: string };
      return data.roomId ?? null;
    } catch {
      return null;
    }
  }

  async function runSession(roomIdFromDiscovery: string | null = null) {
    try {
      let room: Awaited<ReturnType<Client["joinOrCreate"]>>;
      if (roomIdFromDiscovery) {
        room = await client.joinById(roomIdFromDiscovery, {
          name: config.botName,
          classId: config.classId,
        });
        console.error("[watch] Room joined by id:", room.id, "watching for:", WATCH_PLAYER_NAME);
      } else {
        room = await client.joinOrCreate(ROOM_NAME, {
          name: config.botName,
          classId: config.classId,
        });
        console.error("[watch] Room joined:", room.id, "watching for:", WATCH_PLAYER_NAME);
      }

      const state = room.state as RoomStateLike;
      const dbSessionId = db.startSession(room.id);
      let lastSnapshotAt = 0;
      let lastTargetSeenAt = Date.now();
      let lastNoTargetLogAt = 0;

      const sendIdle = () => {
        try {
          room.send("input", { seq: Date.now(), moveX: 0, moveY: 0 });
        } catch (_) {}
      };

      const tick = () => {
        try {
          const now = Date.now();
          if (now - lastSnapshotAt < WATCH_INTERVAL_MS) {
            sendIdle();
            return;
          }
          lastSnapshotAt = now;

          const players = state.players;
          if (!players) {
            sendIdle();
            return;
          }
          const entries = mapEntries<string, unknown>(players);
          let target: PlayerStateLike | null = null;
          const nameMatches = (n: string) => (n || "").trim().toLowerCase() === WATCH_PLAYER_NAME_LOWER;
          for (const [, p] of entries) {
            const pl = p as PlayerStateLike;
            const name = (pl?.name ?? pl?.nickname ?? "").trim();
            if (nameMatches(name)) {
              target = pl;
              break;
            }
          }

          if (target && dbSessionId != null) {
            lastTargetSeenAt = now;
            const leaderboard = state.leaderboard ?? [];
            const targetSessionId = entries.find(([, p]) => {
              const pl = p as PlayerStateLike;
              const n = (pl?.name ?? pl?.nickname ?? "").trim();
              return nameMatches(n);
            })?.[0] ?? "";
            const place = targetSessionId ? (leaderboard.indexOf(targetSessionId) + 1 || null) : null;
            const orbsList = collectOrbs(state);
            const orbsCount = orbsList.length;
            const playersCount = entries.length;
            const tx = target.x ?? 0;
            const ty = target.y ?? 0;
            const tmass = target.mass ?? 0;
            const others = entries.filter(([, p]) => {
              const pl = p as PlayerStateLike;
              const n = (pl?.name ?? pl?.nickname ?? "").trim();
              return !nameMatches(n);
            }).map(([, p]) => {
              const pl = p as PlayerStateLike;
              return { x: pl?.x ?? 0, y: pl?.y ?? 0, mass: pl?.mass ?? 0 };
            });
            const dangerous = others.filter((p) => p.mass >= tmass * DANGER_MASS_RATIO);
            let nearestOrbDist: number | null = null;
            for (const o of orbsList) {
              const d = dist(tx, ty, o.x, o.y);
              if (nearestOrbDist == null || d < nearestOrbDist) nearestOrbDist = d;
            }
            let nearestDangerDist: number | null = null;
            for (const p of dangerous) {
              const d = dist(tx, ty, p.x, p.y);
              if (nearestDangerDist == null || d < nearestDangerDist) nearestDangerDist = d;
            }
            const dangerCount = dangerous.filter((p) => dist(tx, ty, p.x, p.y) <= DANGER_RADIUS).length;
            const zones = collectSafeZones(state);
            let safeZoneDist: number | null = null;
            let inSafeZone = 0;
            for (const z of zones) {
              const d = dist(tx, ty, z.x, z.y);
              if (safeZoneDist == null || d < safeZoneDist) safeZoneDist = d;
              if (d <= z.radius) inSafeZone = 1;
            }
            db.insertSnapshot(dbSessionId, {
              t: Math.round(now / 1000),
              phase: state.phase ?? "Spawn",
              x: Math.round(tx),
              y: Math.round(ty),
              mass: Math.round(tmass),
              kills: target.killCount ?? 0,
              place: place || null,
              orbsCount,
              playersCount,
              nearestOrbDist: nearestOrbDist != null ? Math.round(nearestOrbDist * 10) / 10 : null,
              nearestDangerDist: nearestDangerDist != null ? Math.round(nearestDangerDist * 10) / 10 : null,
              dangerCount: dangerous.length > 0 ? dangerCount : null,
              safeZoneDist: safeZoneDist != null ? Math.round(safeZoneDist * 10) / 10 : null,
              inSafeZone: zones.length > 0 ? inSafeZone : null,
            });
            console.error("[watch]", WATCH_PLAYER_NAME, "mass:", Math.round(target.mass ?? 0), "phase:", state.phase);
          } else {
            if (now - lastNoTargetLogAt >= 60000) {
              lastNoTargetLogAt = now;
              const names = entries.map(([, p]) => (p as PlayerStateLike)?.name ?? (p as PlayerStateLike)?.nickname ?? "?").filter(Boolean);
              console.error("[watch] в комнате не найден игрок '" + WATCH_PLAYER_NAME + "'. Имена в комнате:", names.length ? names.join(", ") : "(пусто)");
            }
          }
          if (!target && DISCOVERY_URL && roomIdFromDiscovery && now - lastTargetSeenAt >= WATCH_ABSENT_LEAVE_MS) {
            console.error("[watch]", WATCH_PLAYER_NAME, "absent too long, leave and re-discover");
            room.leave();
            return;
          }
          sendIdle();
        } catch (err) {
          console.error("[watch] tick error:", err);
        }
      };

      const intervalId = setInterval(tick, Math.min(2000, WATCH_INTERVAL_MS / 2));

      const leavePromise = new Promise<void>((resolve) => {
        room.onLeave(() => {
          clearInterval(intervalId);
          if (dbSessionId != null) db.endSession(dbSessionId);
          console.error("[watch] Room left, reconnect in", RECONNECT_DELAY_MS / 1000, "s");
          resolve();
        });
      });
      room.onError((code, msg) => {
        console.error("[watch] Room error:", code, msg);
      });

      await leavePromise;
      if (DISCOVERY_URL) {
        setTimeout(() => runWithDiscovery().catch((e) => console.error("[watch] reconnect failed:", e)), RECONNECT_DELAY_MS);
      } else {
        setTimeout(() => runSession(null).catch((e) => console.error("[watch] reconnect failed:", e)), RECONNECT_DELAY_MS);
      }
    } catch (err) {
      console.error("[watch] runSession error:", err);
      setTimeout(() => (DISCOVERY_URL ? runWithDiscovery() : runSession(null)).catch(() => {}), RECONNECT_DELAY_MS);
    }
  }

  async function runWithDiscovery() {
    for (;;) {
      const roomId = await discoverRoom();
      if (roomId) {
        await runSession(roomId);
        continue;
      }
      console.error("[watch] no room with", WATCH_PLAYER_NAME, "retry in", DISCOVERY_POLL_MS / 1000, "s");
      await new Promise((r) => setTimeout(r, DISCOVERY_POLL_MS));
    }
  }

  if (DISCOVERY_URL) {
    runWithDiscovery().catch((e) => console.error("[watch] runWithDiscovery failed:", e));
  } else {
    runSession(null);
  }
}
