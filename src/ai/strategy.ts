/**
 * Простая AI-стратегия: движение к ближайшим орбам/игрокам, использование способностей.
 * Вход: состояние игрока и мира; выход: moveX, moveY, abilitySlot (0|1|2 или undefined).
 */

export interface WorldEntity {
  id: string;
  x: number;
  y: number;
  mass?: number;
}

export interface MyState {
  x: number;
  y: number;
  mass: number;
  sessionId: string;
}

export interface StrategyInput {
  me: MyState;
  orbs: WorldEntity[];
  players: WorldEntity[];
  /** Текущая фаза (Spawn, Growth, Hunt, Final, Results) */
  phase: string;
}

export interface StrategyOutput {
  moveX: number;
  moveY: number;
  /** 0, 1 или 2 — слот способности; undefined — не использовать */
  abilitySlot?: number;
}

const TICK_RATE = 30;
const INPUT_INTERVAL_MS = 1000 / TICK_RATE;

function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

function norm(x: number, y: number): { x: number; y: number } {
  const d = Math.hypot(x, y) || 1;
  return { x: x / d, y: y / d };
}

/** Движение к ближайшей цели (орб или слайм меньше нас). */
export function computeStrategy(input: StrategyInput): StrategyOutput {
  const { me, orbs, players, phase } = input;
  if (phase === "Results") {
    return { moveX: 0, moveY: 0 };
  }

  let targetX = 0;
  let targetY = 0;
  let bestDist = Infinity;

  // Собираем орбы
  for (const orb of orbs) {
    const d = dist(me.x, me.y, orb.x, orb.y);
    if (d < bestDist) {
      bestDist = d;
      targetX = orb.x - me.x;
      targetY = orb.y - me.y;
    }
  }

  // Если есть слаймы меньше нас — двигаемся к ближайшему (можно кусать)
  const biteThreshold = 1.1;
  for (const p of players) {
    if (p.id === me.sessionId || (p.mass ?? 0) >= me.mass * biteThreshold) continue;
    const d = dist(me.x, me.y, p.x, p.y);
    if (d < bestDist) {
      bestDist = d;
      targetX = p.x - me.x;
      targetY = p.y - me.y;
    }
  }

  // Если целей нет — не стоим на месте: движемся по кругу (по времени)
  let moveX: number;
  let moveY: number;
  if (bestDist === Infinity || (targetX === 0 && targetY === 0)) {
    const t = Date.now() / 4000;
    moveX = Math.cos(t) * 0.9;
    moveY = Math.sin(t) * 0.9;
  } else {
    const n = norm(targetX, targetY);
    moveX = n.x;
    moveY = n.y;
  }

  // Способности: периодически используем слот
  const now = Date.now();
  const slotCycle = Math.floor(now / 3000) % 3;
  const abilitySlot = Math.random() < 0.05 ? slotCycle : undefined;

  return { moveX, moveY, abilitySlot };
}

export { INPUT_INTERVAL_MS };
