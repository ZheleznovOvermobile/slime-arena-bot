/**
 * Конфигурация бота из ENV.
 * Секреты только через .env, в репо — .env.example.
 */

import path from "node:path";
import "dotenv/config";

/** Имя каталога с данными бота (токены, БД, артефакты). Уникальное, чтобы не путать с другими проектами. */
export const DATA_ROOT_DIR = "slimearena-data";

/** Переменная окружения для переопределения каталога данных (относительно cwd или абсолютный путь). */
export const DATA_ROOT_ENV = "SLIMEARENA_DATA_DIR";

/** Абсолютный путь к корневому каталогу данных. По умолчанию: <cwd>/slimearena-data. */
export function getDataRoot(): string {
  const name = (process.env[DATA_ROOT_ENV] || DATA_ROOT_DIR).trim();
  return path.resolve(process.cwd(), name);
}

/** Каталог БД и JSONL: stats.db, pack-run.db, watch.db, stats.jsonl, stats-writer.db. */
export function getDataDbDir(): string {
  return path.join(getDataRoot(), "db");
}

/** Каталог артефактов раундов: best.json, pack-run.json, last-round.json, cursor-agent-brief.md, agent-next-env.json, leaderboard.json и т.д. */
export function getDataArtifactsDir(): string {
  return path.join(getDataRoot(), "artifacts");
}

const DEFAULT_GAME_URL = "http://localhost:5173";
const DEFAULT_WS_URL = "ws://localhost:2567";
const DEFAULT_META_URL = "http://localhost:3000";
const DEFAULT_BOT_NAME = "IronMan";
const DEFAULT_CLASS_ID = 0;
const DEFAULT_MODE = "headless";

export type BotMode = "headless" | "browser" | "watch";

/** Пороги ИИ (настраиваются через .env) */
export interface AiConfig {
  /** Масса врага >= me.mass * ratio — считаем опасным */
  dangerMassRatio: number;
  /** Радиус, внутри которого враг считается угрозой */
  dangerRadius: number;
  /** Слайм съедобен если его масса < me.mass * threshold */
  biteThreshold: number;
  /** Радиус, внутри которого ищем съедобного для охоты */
  huntRadius: number;
  /** Охота только если цель не больше этой доли нашей массы (0.85 = мы минимум ~18% крупнее) */
  edibleMassRatio: number;
  /** Скорость блуждания 0..1 */
  wanderSpeed: number;
  /** Вероятность использовать способность за тик 0..1 (если ИИ не задал слот) */
  abilityChance: number;
  /** Масса ниже этой — считать «низкой» для щита/защиты (способность слот 0) */
  lowMassThreshold: number;
  /** Hunter переключается на приоритет охоты при массе >= этой (по умолчанию 350) */
  huntTacticMass: number;
}

export interface BotConfig {
  /** URL веб-клиента (режим browser) */
  gameUrl: string;
  /** WebSocket MatchServer (режим headless) */
  wsUrl: string;
  /** MetaServer API (опционально) */
  metaUrl: string;
  /** Опционально: полный URL для «Сохранить прогресс» (если на сервере другой путь) */
  metaClaimUrl?: string;
  /** Имя в игре */
  botName: string;
  /** 0=Hunter, 1=Warrior, 2=Collector */
  classId: number;
  /** Режим запуска */
  mode: BotMode;
  /** Интервал отправки input в headless (мс) */
  inputIntervalMs: number;
  /** Использовать matchmaking (1) или только прямой вход по join-token (0). При 0 боты подключаются как браузер — выше шанс оказаться в одной комнате. */
  useMatchmaking: boolean;
  /** Вариант для A/B теста (control, treatment и т.д.), пишется в сессии и в статистику. */
  variant: string;
  /** Подключиться в конкретную комнату по ID (joinById). Задаётся через ROOM_ID для режима «заполнения комнат». */
  roomId?: string;
  /** Пороги ИИ */
  ai: AiConfig;
}

function parseClassId(value: string | undefined): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 2) return DEFAULT_CLASS_ID;
  return n;
}

function parseMode(value: string | undefined): BotMode {
  if (value === "browser" || value === "headless" || value === "watch") return value;
  return DEFAULT_MODE as BotMode;
}

function parseNum(value: string | undefined, defaultVal: number, min?: number, max?: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return defaultVal;
  if (min != null && n < min) return min;
  if (max != null && n > max) return max;
  return n;
}

export function loadAiConfig(env: NodeJS.ProcessEnv = process.env): AiConfig {
  return {
    dangerMassRatio: parseNum(env.AI_DANGER_MASS_RATIO, 1.35, 1, 3),
    dangerRadius: parseNum(env.AI_DANGER_RADIUS, 380, 50, 1000),
    biteThreshold: parseNum(env.AI_BITE_THRESHOLD, 1.1, 1, 2),
    huntRadius: parseNum(env.AI_HUNT_RADIUS, 480, 50, 800),
    edibleMassRatio: parseNum(env.AI_EDIBLE_MASS_RATIO, 0.86, 0.5, 1),
    wanderSpeed: parseNum(env.AI_WANDER_SPEED, 0.9, 0.1, 1),
    abilityChance: parseNum(env.AI_ABILITY_CHANCE, 0.12, 0, 1),
    lowMassThreshold: parseNum(env.AI_LOW_MASS_THRESHOLD, 300, 50, 5000),
    huntTacticMass: parseNum(env.AI_HUNT_TACTIC_MASS, 320, 100, 1000),
  };
}

export function loadConfig(overrides?: Partial<BotConfig>): BotConfig {
  const env = process.env;
  const variant = (env.BOT_VARIANT ?? env.STATS_VARIANT ?? "control").trim() || "control";
  const roomId = (env.ROOM_ID ?? "").trim() || undefined;
  const config: BotConfig = {
    gameUrl: env.GAME_URL ?? DEFAULT_GAME_URL,
    wsUrl: env.WS_URL ?? DEFAULT_WS_URL,
    metaUrl: (env.META_URL ?? DEFAULT_META_URL).trim(),
    metaClaimUrl: env.META_CLAIM_URL || undefined,
    botName: env.BOT_NAME ?? DEFAULT_BOT_NAME,
    classId: parseClassId(env.BOT_CLASS_ID),
    mode: parseMode(overrides?.mode ?? env.BOT_MODE),
    inputIntervalMs: Math.max(33, parseInt(env.BOT_INPUT_INTERVAL_MS ?? "33", 10)),
    useMatchmaking: /^(1|true|yes)$/i.test(env.USE_MATCHMAKING ?? "0"),
    variant: overrides?.variant ?? variant,
    roomId: overrides?.roomId ?? roomId,
    ai: loadAiConfig(env),
  };
  return { ...config, ...overrides };
}
