/**
 * HTTP-клиент к MetaServer (join token, claim).
 * Секреты не храним в коде — только вызовы с ENV/конфигом.
 */

import https from "node:https";
import http from "node:http";

const DEFAULT_TIMEOUT_MS = 10_000;

/** GET запрос без зависимости от global fetch (работает в Node 16). */
function httpGet(url: string, timeoutMs: number): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const mod = u.protocol === "https:" ? https : http;
    const req = mod.get(url, { timeout: timeoutMs }, (res) => {
      let body = "";
      res.on("data", (ch: Buffer | string) => {
        body += typeof ch === "string" ? ch : ch.toString();
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("timeout"));
    });
  });
}

/** POST с JSON-телом и заголовками (для matchmaking). */
function httpPost(
  url: string,
  body: string,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const mod = u.protocol === "https:" ? https : http;
    const opts: https.RequestOptions = {
      method: "POST",
      hostname: u.hostname,
      port: u.port || (u.protocol === "https:" ? 443 : 80),
      path: u.pathname + u.search,
      timeout: timeoutMs,
      headers: { "Content-Type": "application/json", ...headers },
    };
    const req = mod.request(opts, (res) => {
      let data = "";
      res.on("data", (ch: Buffer | string) => {
        data += typeof ch === "string" ? ch : ch.toString();
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: data }));
    });
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("timeout"));
    });
    req.write(body);
    req.end();
  });
}

/** GET с заголовками (для matchmaking/status с Bearer). */
function httpGetWithHeaders(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const mod = u.protocol === "https:" ? https : http;
    const opts: https.RequestOptions = {
      method: "GET",
      hostname: u.hostname,
      port: u.port || (u.protocol === "https:" ? 443 : 80),
      path: u.pathname + u.search,
      timeout: timeoutMs,
      headers,
    };
    const req = mod.request(opts, (res) => {
      let data = "";
      res.on("data", (ch: Buffer | string) => {
        data += typeof ch === "string" ? ch : ch.toString();
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: data }));
    });
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("timeout"));
    });
    req.end();
  });
}

const MATCHMAKING_POLL_MS = 2000;
const MATCHMAKING_TIMEOUT_MS = 90_000;

/** Результат matchmaking: куда подключаться и с каким joinToken. */
export interface MatchmakingAssignment {
  wsUrl: string;
  joinToken: string;
  /** ID комнаты Colyseus (если сервер вернул matchId/roomId) — для joinById. */
  roomId?: string;
}

/**
 * Войти через matchmaking (как клиент игры): join → poll status → выданная комната.
 * Нужен guestToken (из auth/guest или сохранённый). Возвращает undefined при таймауте или ошибке.
 */
export async function getMatchmakingAssignment(
  metaUrl: string,
  botName: string,
  guestToken: string
): Promise<MatchmakingAssignment | undefined> {
  const base = getMetaBaseUrl(metaUrl);
  const joinUrl = `${base}/api/v1/matchmaking/join`;
  const statusUrl = `${base}/api/v1/matchmaking/status`;
  const authHeader = { Authorization: `Bearer ${guestToken}` };

  try {
    const joinRes = await httpPost(
      joinUrl,
      JSON.stringify({ nickname: botName }),
      authHeader,
      DEFAULT_TIMEOUT_MS
    );
    if (joinRes.status !== 200) return undefined;

    const deadline = Date.now() + MATCHMAKING_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const statusRes = await httpGetWithHeaders(
        statusUrl,
        { ...authHeader, Accept: "application/json" },
        DEFAULT_TIMEOUT_MS
      );
      if (statusRes.status !== 200) {
        await new Promise((r) => setTimeout(r, MATCHMAKING_POLL_MS));
        continue;
      }
      const data = JSON.parse(statusRes.body) as {
        matched?: boolean;
        assignment?: {
          roomHost?: string;
          roomPort?: number;
          joinToken?: string;
          roomId?: string;
          matchId?: string;
        };
      };
      if (data.matched && data.assignment?.joinToken) {
        const host = data.assignment.roomHost ?? "localhost";
        const port = data.assignment.roomPort ?? 2567;
        const wsUrl = `ws://${host}:${port}`;
        const roomId = data.assignment.roomId ?? data.assignment.matchId;
        return { wsUrl, joinToken: data.assignment.joinToken, roomId };
      }
      await new Promise((r) => setTimeout(r, MATCHMAKING_POLL_MS));
    }
  } catch {
    // timeout or error
  }
  return undefined;
}

/**
 * Получить guestToken (для matchmaking или join-token). Один раз — потом сохранять в tokenStorage.
 */
export async function getGuestToken(metaUrl: string): Promise<string | undefined> {
  const base = getMetaBaseUrl(metaUrl);
  try {
    const res = await httpPost(
      `${base}/api/v1/auth/guest`,
      "{}",
      { "Content-Type": "application/json" },
      DEFAULT_TIMEOUT_MS
    );
    if (res.status !== 200) return undefined;
    const data = JSON.parse(res.body) as { guestToken?: string };
    return data.guestToken;
  } catch {
    return undefined;
  }
}

function isIPAddress(hostname: string): boolean {
  if (hostname.includes(":")) return true;
  const parts = hostname.split(".");
  if (parts.length !== 4) return false;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return false;
    const value = Number(part);
    if (value < 0 || value > 255) return false;
  }
  return true;
}

/** Базовый URL MetaServer без слэша в конце и без пробелов */
export function getMetaBaseUrl(metaUrl: string): string {
  return metaUrl.trim().replace(/\/$/, "");
}

/** Результат регистрации бота (POST /api/v1/bots). */
export interface RegisterBotResult {
  botId: string;
  name: string;
  secret: string;
}

/** Создать учётную запись бота на сервере. Возвращает undefined при 4xx/5xx или если API не реализован. */
export async function registerBot(metaUrl: string, name: string): Promise<RegisterBotResult | undefined> {
  const base = getMetaBaseUrl(metaUrl);
  try {
    const res = await httpPost(
      `${base}/api/v1/bots`,
      JSON.stringify({ name }),
      { "Content-Type": "application/json" },
      DEFAULT_TIMEOUT_MS
    );
    if (res.status !== 201 && res.status !== 200) return undefined;
    const data = JSON.parse(res.body) as { botId?: string; name?: string; secret?: string };
    if (typeof data.botId === "string" && typeof data.secret === "string") {
      return { botId: data.botId, name: data.name ?? name, secret: data.secret };
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/** Результат авторизации бота (POST /api/v1/bots/auth). */
export interface AuthBotResult {
  accessToken: string;
  expiresIn?: number;
}

/** Авторизовать бота, получить accessToken для join-token. */
export async function authBot(
  metaUrl: string,
  botId: string,
  secret: string
): Promise<AuthBotResult | undefined> {
  const base = getMetaBaseUrl(metaUrl);
  try {
    const res = await httpPost(
      `${base}/api/v1/bots/auth`,
      JSON.stringify({ botId, secret }),
      { "Content-Type": "application/json" },
      DEFAULT_TIMEOUT_MS
    );
    if (res.status !== 200) return undefined;
    const data = JSON.parse(res.body) as { accessToken?: string; expiresIn?: number };
    if (typeof data.accessToken === "string") {
      return { accessToken: data.accessToken, expiresIn: data.expiresIn };
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/** Получить joinToken, используя accessToken от bot auth (Bearer). */
export async function getRoomJoinTokenWithBotAuth(
  metaUrl: string,
  playerName: string,
  accessToken: string
): Promise<GetRoomJoinTokenResult | undefined> {
  const base = getMetaBaseUrl(metaUrl);
  try {
    const res = await httpPost(
      `${base}/api/v1/auth/join-token`,
      JSON.stringify({ nickname: playerName }),
      { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
      DEFAULT_TIMEOUT_MS
    );
    if (res.status !== 200) return undefined;
    const data = JSON.parse(res.body) as { joinToken?: string };
    if (typeof data.joinToken === "string") {
      return { joinToken: data.joinToken };
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/** Результат getRoomJoinToken: joinToken для комнаты и опционально guestToken для сохранения (при первом заходе). */
export interface GetRoomJoinTokenResult {
  joinToken: string;
  /** Если задан — сохранить в tokenStorage как долгоживущую «личность» бота (guestToken). */
  guestTokenToStore?: string;
}

/**
 * Получить join token для входа в комнату (MetaServer API v1).
 * existingToken — сохранённый guestToken бота; при его наличии вызывается только POST /api/v1/auth/join-token.
 * Без existingToken: POST /api/v1/auth/guest → затем /api/v1/auth/join-token; guestToken нужно сохранить.
 * Без Meta — возвращаем undefined, игра допускает вход без токена.
 */
export async function getRoomJoinToken(
  metaUrl: string,
  playerName: string,
  existingToken?: string | null
): Promise<GetRoomJoinTokenResult | undefined> {
  const base = getMetaBaseUrl(metaUrl);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);

  try {
    let guestToken: string;
    if (existingToken) {
      guestToken = existingToken;
    } else {
      const guestRes = await fetch(`${base}/api/v1/auth/guest`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
        signal: controller.signal,
      });
      if (!guestRes.ok) {
        clearTimeout(timeoutId);
        return undefined;
      }
      const guestData = (await guestRes.json()) as { guestToken?: string };
      if (!guestData.guestToken) {
        clearTimeout(timeoutId);
        return undefined;
      }
      guestToken = guestData.guestToken;
    }

    const joinRes = await fetch(`${base}/api/v1/auth/join-token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${guestToken}`,
      },
      body: JSON.stringify({ nickname: playerName }),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    if (!joinRes.ok) return undefined;
    const joinData = (await joinRes.json()) as { joinToken?: string };
    if (!joinData.joinToken) return undefined;

    const result: GetRoomJoinTokenResult = { joinToken: joinData.joinToken };
    if (!existingToken) result.guestTokenToStore = guestToken;
    return result;
  } catch {
    clearTimeout(timeoutId);
    return undefined;
  }
}

/** Элемент лидерборда (имя, масса/очки, место — формат зависит от сервера). Сервер v1: position, userId, nickname, skinId, value, matchesPlayed?. */
export interface LeaderboardEntry {
  name?: string;
  playerName?: string;
  nickname?: string;
  mass?: number;
  score?: number;
  value?: number;
  place?: number;
  position?: number;
  rank?: number;
  userId?: string;
  skinId?: string;
  matchesPlayed?: number;
  [key: string]: unknown;
}

/**
 * Получить лидерборд/зачёт с MetaServer.
 * Пробует GET-эндпоинты: /api/leaderboard, /leaderboard, /api/standings и т.д.
 * @returns массив записей или null при ошибке/несовместимом API
 */
const LEADERBOARD_LIMIT = 100;

export async function getLeaderboard(metaUrl: string): Promise<LeaderboardEntry[] | null> {
  const base = getMetaBaseUrl(metaUrl);
  const urls = [
    `${base}/api/v1/leaderboard?mode=best&limit=${LEADERBOARD_LIMIT}`,
    `${base}/api/v1/leaderboard?mode=total&limit=${LEADERBOARD_LIMIT}`,
    `${base}/api/leaderboard`,
    `${base}/leaderboard`,
    `${base}/api/standings`,
    `${base}/api/leaderboard/top`,
    `${base}/api/scores`,
  ];
  for (const url of urls) {
    try {
      const { status, body } = await httpGet(url, DEFAULT_TIMEOUT_MS);
      if (status !== 200) continue;
      const data = JSON.parse(body) as unknown;
      if (Array.isArray(data)) return data as LeaderboardEntry[];
      if (data && typeof data === "object" && Array.isArray((data as { leaderboard?: unknown }).leaderboard)) {
        return (data as { leaderboard: LeaderboardEntry[] }).leaderboard;
      }
      if (data && typeof data === "object" && Array.isArray((data as { entries?: unknown }).entries)) {
        return (data as { entries: LeaderboardEntry[] }).entries;
      }
      if (data && typeof data === "object" && Array.isArray((data as { rows?: unknown }).rows)) {
        return (data as { rows: LeaderboardEntry[] }).rows;
      }
      if (data && typeof data === "object") return [data] as LeaderboardEntry[];
      return null;
    } catch {
      // continue
    }
  }
  console.error("[meta] getLeaderboard: ни один GET не вернул 200 (проверьте META_URL)");
  return null;
}

export { isIPAddress };
