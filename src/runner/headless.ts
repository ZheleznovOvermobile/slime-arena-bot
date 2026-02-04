/**
 * Headless-режим: подключение к MatchServer по WebSocket (Colyseus),
 * отправка input по стратегии, обработка талантов и карт способностей.
 */

import { Client } from "colyseus.js";
import {
  getRoomJoinToken,
  getGuestToken,
  getMatchmakingAssignment,
  registerBot,
  authBot,
  getRoomJoinTokenWithBotAuth,
} from "../meta/client.js";
import { loadStoredToken, saveStoredToken } from "../meta/tokenStorage.js";
import { loadBotCredentials, saveBotCredentials } from "../meta/botCredentials.js";
import type { BotConfig } from "../config.js";
import type { WorldEntity, MyState } from "../ai/strategy.js";
import { createBlackboard, dist } from "../ai/blackboard.js";
import type { SafeZone } from "../ai/blackboard.js";
import { createBotBehaviourTree } from "../ai/behaviourTree.js";
import { getOrInitStatsDb } from "../data/statsDb.js";
import { sendStatsToWriter } from "../data/statsWriter.js";

const ROOM_NAME = "arena";

const STATS_INTERVAL_MS = 15_000;

/** Пробует bot auth API (register/auth + join-token). Возвращает joinToken при успехе, иначе undefined — тогда использовать гостевой поток. */
async function tryBotAuthJoinToken(
  metaUrl: string,
  botName: string
): Promise<{ joinToken: string } | undefined> {
  if (!metaUrl.trim()) return undefined;
  let creds = loadBotCredentials(botName);
  if (!creds) {
    const registered = await registerBot(metaUrl, botName);
    if (!registered) return undefined;
    saveBotCredentials(botName, { botId: registered.botId, secret: registered.secret });
    creds = { botId: registered.botId, secret: registered.secret };
  }
  const authResult = await authBot(metaUrl, creds.botId, creds.secret);
  if (!authResult) return undefined;
  return getRoomJoinTokenWithBotAuth(metaUrl, botName, authResult.accessToken);
}

interface RoomStateLike {
  phase?: string;
  serverTick?: number;
  players: { get: (id: string) => PlayerState | undefined; entries: () => IterableIterator<[string, unknown]> };
  orbs: { entries: () => IterableIterator<[string, { x: number; y: number; mass?: number }]> };
  leaderboard?: string[];
  [key: string]: unknown;
}

interface PlayerState {
  x: number;
  y: number;
  mass: number;
  name?: string;
  killCount?: number;
  level?: number;
  pendingTalentCard?: { option0?: string };
  pendingAbilityCard?: { option0?: string };
}

/** Итерация по Colyseus MapSchema (поддержка .entries() и объекта по ключам). */
function mapEntries<K, V>(map: { entries?: () => IterableIterator<[K, V]>; forEach?: (cb: (v: V, k: K) => void) => void }, asObject?: Record<string, V>): [K, V][] {
  if (!map) return [];
  if (typeof map.entries === "function") {
    return [...map.entries()];
  }
  if (typeof map.forEach === "function") {
    const out: [K, V][] = [];
    map.forEach((v, k) => out.push([k as K, v]));
    return out;
  }
  if (asObject && typeof map === "object") {
    return Object.entries(asObject) as [K, V][];
  }
  return [];
}

function collectOrbs(state: RoomStateLike): WorldEntity[] {
  const out: WorldEntity[] = [];
  const orbs = state.orbs as { entries?: () => IterableIterator<[string, unknown]>; forEach?: (cb: (v: unknown, k: string) => void) => void } | undefined;
  if (!orbs) return out;
  const entries = mapEntries<string, unknown>(orbs);
  for (const [id, orb] of entries) {
    const o = orb as { x: number; y: number; mass?: number };
    out.push({ id, x: o.x ?? 0, y: o.y ?? 0, mass: o.mass });
  }
  return out;
}

function collectPlayers(state: RoomStateLike, excludeSessionId: string): WorldEntity[] {
  const out: WorldEntity[] = [];
  const players = state.players as { entries?: () => IterableIterator<[string, unknown]>; forEach?: (cb: (v: unknown, k: string) => void) => void } | undefined;
  if (!players) return out;
  const entries = mapEntries<string, unknown>(players);
  for (const [id, player] of entries) {
    if (id === excludeSessionId) continue;
    const p = player as { x: number; y: number; mass?: number };
    out.push({ id, x: p.x ?? 0, y: p.y ?? 0, mass: p.mass });
  }
  return out;
}

function collectSafeZones(state: RoomStateLike): SafeZone[] {
  const out: SafeZone[] = [];
  const hotZones = state.hotZones as { entries?: () => IterableIterator<[string, unknown]> } | undefined;
  if (hotZones?.entries) {
    for (const [, z] of mapEntries<string, unknown>(hotZones)) {
      const zone = z as { x: number; y: number; radius?: number };
      out.push({ x: zone.x ?? 0, y: zone.y ?? 0, radius: zone.radius ?? 150 });
    }
  }
  const safeZones = state.safeZones as Array<{ x: number; y: number; radius?: number }> | undefined;
  if (Array.isArray(safeZones)) {
    for (const z of safeZones) {
      out.push({ x: z.x ?? 0, y: z.y ?? 0, radius: z.radius ?? 200 });
    }
  }
  return out;
}

const RECONNECT_DELAY_MS = 5000;

/** Если бота нет в state.players дольше этого времени (смерть?) — выходим и переподключаемся. */
const NO_ME_RECONNECT_MS = Number(process.env.BOT_NO_ME_RECONNECT_MS) || 15_000;
/** Если массу не набираем дольше этого времени — выходим и переподключаемся (новая комната/удача). */
const NO_MASS_GAIN_RECONNECT_MS = Number(process.env.BOT_NO_MASS_GAIN_RECONNECT_MS) || 120_000;

export async function runHeadless(config: BotConfig): Promise<void> {
  let client: Client;
  const ai = config.ai;
  const statsDb = getOrInitStatsDb();
  let intervalId: ReturnType<typeof setInterval> | null = null;
  let heartbeatId: ReturnType<typeof setInterval> | null = null;

  async function joinRoom(): Promise<{ room: Awaited<ReturnType<Client["joinOrCreate"]>>; joinToken: string | undefined }> {
    let joinToken: string | undefined;
    if (!client) client = new Client(config.wsUrl);

    // 0) Подключение в конкретную комнату (режим «заполнения комнат»: ROOM_ID задан)
    if (config.roomId) {
      try {
        const botAuthResult = await tryBotAuthJoinToken(config.metaUrl, config.botName);
        if (botAuthResult) {
          joinToken = botAuthResult.joinToken;
        } else {
          const result = await getRoomJoinToken(config.metaUrl, config.botName, loadStoredToken(config.botName));
          if (result) {
            joinToken = result.joinToken;
            if (result.guestTokenToStore) saveStoredToken(config.botName, result.guestTokenToStore);
          }
        }
      } catch {
        // без Meta — заходим без токена
      }
      const room = await client.joinById(config.roomId, {
        name: config.botName,
        classId: config.classId,
        joinToken,
      });
      return { room, joinToken };
    }

    // 1) Matchmaking только если включён (USE_MATCHMAKING=1). Иначе — прямой вход, как браузер.
    if (config.useMatchmaking) {
      let guestToken = loadStoredToken(config.botName);
      if (!guestToken) {
        const newToken = await getGuestToken(config.metaUrl);
        if (newToken) {
          saveStoredToken(config.botName, newToken);
          guestToken = newToken;
        }
      }
      if (guestToken) {
        const assignment = await getMatchmakingAssignment(config.metaUrl, config.botName, guestToken);
        if (assignment) {
          client = new Client(assignment.wsUrl);
          joinToken = assignment.joinToken;
          const room = assignment.roomId
            ? await client.joinById(assignment.roomId, {
                name: config.botName,
                classId: config.classId,
                joinToken,
              })
            : await client.joinOrCreate(ROOM_NAME, {
                name: config.botName,
                classId: config.classId,
                joinToken,
              });
          return { room, joinToken };
        }
      }
    }

    // 2) Прямой вход по join-token (quick play) — сначала bot auth API, иначе гостевой токен
    try {
      const botAuthResult = await tryBotAuthJoinToken(config.metaUrl, config.botName);
      if (botAuthResult) {
        joinToken = botAuthResult.joinToken;
      } else {
        const storedToken = loadStoredToken(config.botName);
        const result = await getRoomJoinToken(config.metaUrl, config.botName, storedToken);
        if (result) {
          joinToken = result.joinToken;
          if (result.guestTokenToStore) saveStoredToken(config.botName, result.guestTokenToStore);
        }
      }
    } catch {
      // без Meta — играем без токена
    }
    const room = await client.joinOrCreate(ROOM_NAME, {
      name: config.botName,
      classId: config.classId,
      joinToken,
    });
    return { room, joinToken };
  }

  async function runSession() {
    try {
    const { room } = await joinRoom();
    console.error("[headless] Room joined:", room.id, "sessionId:", room.sessionId);

  const presetName = process.env.STATS_PRESET ?? process.env.PRESET_NAME ?? null;
  const variant = config.variant ?? null;
  const dbSessionId = statsDb?.startSession(config.botName, {
    classId: config.classId,
    presetName,
    colyseusSessionId: room.sessionId ?? null,
    variant,
  }) ?? null;
  sendStatsToWriter({
    type: "session_start",
    botName: config.botName,
    sessionId: room.sessionId ?? null,
    classId: config.classId,
    presetName,
    colyseusSessionId: room.sessionId ?? null,
    variant,
  });
  let inputSeq = 0;
  const sendInput = (moveX: number, moveY: number, abilitySlot?: number) => {
    inputSeq += 1;
    if (abilitySlot !== undefined) {
      room.send("input", { seq: inputSeq, moveX, moveY, abilitySlot });
    } else {
      room.send("input", { seq: inputSeq, moveX, moveY });
    }
  };

  room.onMessage("balance", () => {
    // конфиг баланса можно сохранить при необходимости
  });

  room.onMessage("chestReward", () => {
    // уведомление о награде
  });

  const state = room.state as RoomStateLike;
  const intervalMs = config.inputIntervalMs;
  let lastTalentSent = 0;
  let lastCardSent = 0;
  let lastStatsAt = 0;
  let lastReportRoomAt = 0;
  const reportRoomUrl = (process.env.REPORT_ROOM_URL || "").trim();
  const reportRoomIntervalMs = Math.max(10000, parseInt(process.env.REPORT_ROOM_INTERVAL_MS || "20000", 10));
  let noMeWarnAt = 0;
  let noMeSince: number | null = null;
  let lastMassGainAt = Date.now();
  let voluntaryLeaveReason: string | null = null;
  const stats: { t: number; phase: string; mass: number; kills: number; x: number; y: number; orbs: number; players: number }[] = [];
  let lastMoveX = 0.7;
  let lastMoveY = 0.7;
  let maxMassSeen = 0;
  const TARGET_MASS = 10_000;

  const isRoomOpen = (): boolean => {
    try {
      const conn = room.connection as { readyState?: number; state?: number };
      const s = conn?.readyState ?? conn?.state ?? 1;
      return s === 1;
    } catch {
      return true;
    }
  };
  const tickGuard = (): boolean => true;

  /** Найти нашего игрока: .get(sessionId), [sessionId] или перебор по entries. */
  const getMyPlayer = (): PlayerState | undefined => {
    const sid = room.sessionId ?? "";
    if (!state.players) return undefined;
    const pl = state.players as { get?: (k: string) => unknown; entries?: () => IterableIterator<[string, unknown]>; [k: string]: unknown };
    let me = pl.get?.(sid) ?? pl[sid];
    if (me && typeof me === "object") return me as PlayerState;
    const entries = mapEntries<string, unknown>(pl as { entries?: () => IterableIterator<[string, unknown]>; forEach?: (cb: (v: unknown, k: string) => void) => void });
    for (const [id, p] of entries) {
      if (id === sid && p && typeof p === "object") return p as PlayerState;
    }
    return undefined;
  };

  const blackboard = createBlackboard({
    me: { x: 0, y: 0, mass: 100, sessionId: room.sessionId ?? "" },
    orbs: [],
    players: [],
    dangerousPlayers: [],
    safeZones: [],
    phase: "Spawn",
  });
  const behaviourTree = createBotBehaviourTree(blackboard, ai);

  const tick = async () => {
    try {
      if (!tickGuard()) return;
      const me = getMyPlayer();

      if (!me) {
        const now = Date.now();
        if (noMeSince == null) noMeSince = now;
        if (now - noMeSince >= NO_ME_RECONNECT_MS) {
          voluntaryLeaveReason = "Player removed (death?)";
          room.leave();
          return;
        }
        if (now - noMeWarnAt > 5000) {
          console.error("[headless] me not in state.players, sending wander. sessionId:", room.sessionId);
          noMeWarnAt = now;
        }
        const t = now / 4000;
        lastMoveX = Math.cos(t) * 0.9;
        lastMoveY = Math.sin(t) * 0.9;
        sendInput(lastMoveX, lastMoveY, undefined);
        return;
      }
      noMeSince = null;

      // Талант / карта способности: choice 0 с дебаунсом 1 сек
      const meP = me as PlayerState;
    if (meP.pendingTalentCard?.option0 && Date.now() - lastTalentSent > 1000) {
      room.send("talentChoice", { choice: 0 });
      lastTalentSent = Date.now();
    }
    if (meP.pendingAbilityCard?.option0 && Date.now() - lastCardSent > 1000) {
      room.send("cardChoice", { choice: 0 });
      lastCardSent = Date.now();
    }

    const phase = state.phase ?? "Spawn";
    const meState: MyState = {
      x: me.x ?? 0,
      y: me.y ?? 0,
      mass: me.mass ?? 100,
      sessionId: room.sessionId ?? "",
    };
    const allPlayers = collectPlayers(state, room.sessionId ?? "");
    const myMass = meState.mass;
    const dangerousPlayers = allPlayers.filter((p) => {
      const m = p.mass ?? 0;
      return m >= myMass * ai.dangerMassRatio && dist(meState.x, meState.y, p.x, p.y) < ai.dangerRadius;
    });
    blackboard.me = meState;
    blackboard.orbs = collectOrbs(state);
    blackboard.players = allPlayers;
    blackboard.dangerousPlayers = dangerousPlayers;
    blackboard.safeZones = collectSafeZones(state);
    blackboard.phase = phase;
    blackboard.classId = config.classId;
    blackboard.output.moveX = 0;
    blackboard.output.moveY = 0;
    blackboard.output.abilitySlot = undefined;
    behaviourTree.step();
    lastMoveX = blackboard.output.moveX;
    lastMoveY = blackboard.output.moveY;
    let abilitySlot: number | undefined = blackboard.output.abilitySlot;
    if (abilitySlot === undefined) {
      const lowMass = myMass < ai.lowMassThreshold;
      const inDanger = dangerousPlayers.length > 0;
      const abilityChance = config.classId === 1 ? Math.min(0.25, ai.abilityChance * 1.8) : ai.abilityChance;
      if ((lowMass || inDanger) && Math.random() < 0.3) {
        abilitySlot = 0;
      } else if (Math.random() < abilityChance) {
        abilitySlot = Math.floor(Date.now() / 2500) % 3;
      }
    }
    sendInput(lastMoveX, lastMoveY, abilitySlot);

    const currentMass = Math.round(myMass);
    if (currentMass > maxMassSeen) {
      maxMassSeen = currentMass;
      lastMassGainAt = Date.now();
      console.error("[maxMass]", config.botName, "new record:", maxMassSeen);
      statsDb?.recordMaxMass(config.botName, currentMass);
      sendStatsToWriter({
        type: "max_mass",
        botName: config.botName,
        sessionId: room.sessionId ?? null,
        mass: currentMass,
      });
      if (currentMass >= TARGET_MASS) {
        console.error("[TARGET]", config.botName, "REACHED", TARGET_MASS, "mass");
      }
    }
    if (Date.now() - lastMassGainAt >= NO_MASS_GAIN_RECONNECT_MS) {
      voluntaryLeaveReason = "No mass gain for long time";
      room.leave();
      return;
    }

    // Периодическая запись статистики для теста
    const now = Date.now();
    // Сохранение результата в лидерборд не делаем — требуется логин на сервере.

    if (now - lastStatsAt >= STATS_INTERVAL_MS) {
      lastStatsAt = now;
      const meForStats = me as PlayerState;
      const orbCount = collectOrbs(state).length;
      const playerCount = state.players ? mapEntries<string, unknown>(state.players as { entries?: () => IterableIterator<[string, unknown]>; forEach?: (cb: (v: unknown, k: string) => void) => void }).length : 0;
      let nearestDangerDist: number | null = null;
      for (const p of dangerousPlayers) {
        const d = dist(meState.x, meState.y, p.x, p.y);
        if (nearestDangerDist == null || d < nearestDangerDist) nearestDangerDist = d;
      }
      let nearestOrbDist: number | null = null;
      for (const o of blackboard.orbs) {
        const d = dist(meState.x, meState.y, o.x, o.y);
        if (nearestOrbDist == null || d < nearestOrbDist) nearestOrbDist = d;
      }
      let safeZoneDist: number | null = null;
      let safeZoneRadius: number | null = null;
      for (const z of blackboard.safeZones) {
        const d = dist(meState.x, meState.y, z.x, z.y);
        if (safeZoneDist == null || d < safeZoneDist) {
          safeZoneDist = d;
          safeZoneRadius = z.radius ?? null;
        }
      }
      const inSafeZone = safeZoneDist != null && safeZoneRadius != null && safeZoneDist <= safeZoneRadius ? 1 : 0;
      const leaderboard = (state as { leaderboard?: string[] }).leaderboard ?? [];
      const myPlace = leaderboard.indexOf(room.sessionId ?? "") + 1 || null;
      const entry = {
        t: Math.round(now / 1000),
        phase,
        place: myPlace,
        action: blackboard.output.lastAction ?? "?",
        mass: Math.round(meForStats.mass ?? 0),
        kills: meForStats.killCount ?? 0,
        x: Math.round(meForStats.x ?? 0),
        y: Math.round(meForStats.y ?? 0),
        orbs: orbCount,
        players: playerCount,
        dangerCount: dangerousPlayers.length,
        nearestDangerDist,
        nearestOrbDist,
        safeZoneDist,
        inSafeZone,
      };
      stats.push(entry);
      if (dbSessionId != null && statsDb) statsDb.insertStats(dbSessionId, entry);
      sendStatsToWriter({
        type: "stats",
        botName: config.botName,
        sessionId: room.sessionId ?? null,
        entry,
      });
      console.error("[stats]", JSON.stringify(entry));
    }
    if (reportRoomUrl && now - lastReportRoomAt >= reportRoomIntervalMs) {
      lastReportRoomAt = now;
      const pl = state.players as { entries?: () => IterableIterator<[string, unknown]>; forEach?: (cb: (v: unknown, k: string) => void) => void } | undefined;
      const playerNames: string[] = [];
      if (pl) {
        for (const [, p] of mapEntries<string, unknown>(pl)) {
          const name = (p as { name?: string }).name?.trim();
          if (name) playerNames.push(name);
        }
      }
      void fetch(reportRoomUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomId: room.id, playerNames }),
      }).catch((err) => console.error("[headless] report room failed:", err));
    }
    } catch (err) {
      console.error("[headless] tick error:", err);
    }
  };

  intervalId = setInterval(tick, intervalMs);
  heartbeatId = setInterval(() => {
    console.error("[heartbeat] tick");
  }, 10000);

  function scheduleReconnect(reason: string, leaveCode?: number) {
    if (intervalId) clearInterval(intervalId);
    if (heartbeatId) clearInterval(heartbeatId);
    intervalId = heartbeatId = null;
    const me = getMyPlayer();
    if (dbSessionId != null && statsDb) {
      const leaderboard = (state as { leaderboard?: string[] }).leaderboard ?? [];
      const myPlace = leaderboard.indexOf(room.sessionId ?? "") + 1 || null;
      statsDb.endSession(dbSessionId, {
        reason,
        leaveCode,
        finalPhase: state.phase ?? null,
        finalMass: me != null ? Math.round(me.mass ?? 0) : null,
        finalPlace: myPlace,
      });
    }
    sendStatsToWriter({
      type: "session_end",
      botName: config.botName,
      sessionId: room.sessionId ?? null,
      reason,
      leaveCode,
      finalPhase: state.phase ?? null,
      finalMass: me != null ? Math.round(me.mass ?? 0) : null,
      finalPlace: (() => {
        const leaderboard = (state as { leaderboard?: string[] }).leaderboard ?? [];
        return leaderboard.indexOf(room.sessionId ?? "") + 1 || null;
      })(),
      variant: config.variant ?? null,
    });
    console.error("[headless]", reason, leaveCode != null ? "code " + leaveCode : "", "reconnect in", RECONNECT_DELAY_MS / 1000, "s");
    if (stats.length > 0) {
      console.error("[stats] summary: total samples:", stats.length, "last:", JSON.stringify(stats[stats.length - 1]));
    }
    setTimeout(() => {
      runSession().catch((err) => {
        console.error("[headless] reconnect failed:", err);
        scheduleReconnect("retry after failure");
      });
    }, RECONNECT_DELAY_MS);
  }

  room.onLeave((code) => {
    const reason = voluntaryLeaveReason ?? "Room left";
    voluntaryLeaveReason = null;
    scheduleReconnect(reason, code);
  });
  room.onError((code, message) => {
    console.error("[headless] Room error:", code, message);
    scheduleReconnect("Room error");
  });
  } catch (err) {
    console.error("[headless] runSession error:", err);
    setTimeout(retrySession, RECONNECT_DELAY_MS);
  }
  }

  function retrySession() {
    runSession().catch((err) => {
      console.error("[headless] runSession failed:", err);
      setTimeout(retrySession, RECONNECT_DELAY_MS);
    });
  }
  retrySession();
}
