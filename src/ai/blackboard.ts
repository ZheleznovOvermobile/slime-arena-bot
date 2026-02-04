/**
 * Черновая доска для поведенческого дерева: входное состояние и выход действия.
 */

import type { WorldEntity, MyState } from "./strategy.js";

export interface SafeZone {
  x: number;
  y: number;
  radius: number;
}

export interface BlackboardInput {
  me: MyState;
  orbs: WorldEntity[];
  players: WorldEntity[];
  /** Игроки крупнее нас (угроза) */
  dangerousPlayers: WorldEntity[];
  /** Зоны безопасности (Sweet Zones в Final) */
  safeZones: SafeZone[];
  phase: string;
  /** 0=Hunter, 1=Warrior, 2=Collector — для тактик и способностей */
  classId?: number;
}

export type BotAction = "Idle" | "Flee" | "SafeZone" | "Hunt" | "Orb" | "Wander";

export interface BlackboardOutput {
  moveX: number;
  moveY: number;
  abilitySlot?: number;
  /** Последнее выбранное действие (для логов) */
  lastAction?: BotAction;
}

export interface Blackboard extends BlackboardInput {
  output: BlackboardOutput;
}

export function createBlackboard(input: BlackboardInput): Blackboard {
  return {
    ...input,
    output: { moveX: 0, moveY: 0 },
  };
}

export function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

export function norm(x: number, y: number): { x: number; y: number } {
  const d = Math.hypot(x, y) || 1;
  return { x: x / d, y: y / d };
}
