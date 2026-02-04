/**
 * Поведенческое дерево (mistreevous) для бота Slime Arena.
 * Utility-оценка целей, удержание в safe zone, побег с учётом зоны.
 */

import { BehaviourTree, State } from "mistreevous";
import type { Blackboard } from "./blackboard.js";
import { dist, norm } from "./blackboard.js";
import type { AiConfig } from "../config.js";
const WANDER_PERIOD_MS = 4000;
const ORB_BENEFIT_BASE = 1;
const SAFE_ZONE_INSIDE_SPEED = 0.4;
/** Радиус «близко к цели» для рывка (слот 1) */
const DASH_TOWARD_DIST = 180;
/** Радиус «орб рядом с опасностью» — штраф к скору */
const ORB_DANGER_RADIUS = 220;
/** Ниже этой массы не охотимся (в игре смерть при 50, респаун 100) */
const MIN_MASS_TO_HUNT = 60;

function createAgent(bb: Blackboard, ai: AiConfig) {
  const classId = bb.classId ?? 0;
  return {
    IsResults: () => bb.phase === "Results",
    IsDangerNearby: () => bb.dangerousPlayers.length > 0,
    IsFinalWithZones: () => bb.phase === "Final" && bb.safeZones.length > 0,
    /** Масса достаточна для охоты (не рядом со смертью 50) */
    SafeToHunt: () => (bb.me.mass ?? 0) >= MIN_MASS_TO_HUNT,
    /** Collector (2) — приоритет орбов над охотой */
    IsCollector: () => classId === 2,
    /** Hunter (0) при достаточной массе — охота приоритетнее орбов */
    PreferHuntTactic: () => classId === 0 && (bb.me.mass ?? 0) >= (ai.huntTacticMass ?? 350),
    HasEdiblePlayer: () => {
      const { me, players } = bb;
      for (const p of players) {
        const pm = p.mass ?? 0;
        if (pm >= me.mass * ai.biteThreshold) continue;
        if (pm > me.mass * ai.edibleMassRatio) continue;
        if (dist(me.x, me.y, p.x, p.y) < ai.huntRadius) return true;
      }
      return false;
    },
    HasOrbs: () => bb.orbs.length > 0,
    Flee: () => {
      const { me, dangerousPlayers, safeZones } = bb;
      let dx = 0;
      let dy = 0;
      for (const p of dangerousPlayers) {
        const d = dist(me.x, me.y, p.x, p.y);
        if (d < 1) continue;
        const w = 1 / d;
        dx -= ((p.x - me.x) / d) * w;
        dy -= ((p.y - me.y) / d) * w;
      }
      if (safeZones.length > 0) {
        let bestZoneDist = Infinity;
        let zx = 0;
        let zy = 0;
        for (const z of safeZones) {
          const d = dist(me.x, me.y, z.x, z.y);
          if (d < bestZoneDist) {
            bestZoneDist = d;
            zx = z.x - me.x;
            zy = z.y - me.y;
          }
        }
        const zn = norm(zx, zy);
        dx += zn.x * 0.5;
        dy += zn.y * 0.5;
      }
      const n = norm(dx, dy);
      bb.output.moveX = n.x * 0.95;
      bb.output.moveY = n.y * 0.95;
      bb.output.lastAction = "Flee";
      let nearestZoneDist = Infinity;
      for (const z of safeZones) {
        const d = dist(me.x, me.y, z.x, z.y);
        if (d < nearestZoneDist) nearestZoneDist = d;
      }
      bb.output.abilitySlot = safeZones.length === 0 || nearestZoneDist > 400 ? 2 : 0;
      return State.SUCCEEDED;
    },
    StayInSafeZone: () => {
      const { me, safeZones } = bb;
      let bestDist = Infinity;
      let zoneX = 0;
      let zoneY = 0;
      let zoneR = 200;
      for (const z of safeZones) {
        const d = dist(me.x, me.y, z.x, z.y);
        if (d < bestDist) {
          bestDist = d;
          zoneX = z.x;
          zoneY = z.y;
          zoneR = z.radius ?? 200;
        }
      }
      const toCenterX = zoneX - me.x;
      const toCenterY = zoneY - me.y;
      const toCenterD = Math.hypot(toCenterX, toCenterY) || 1;
      const inside = toCenterD <= zoneR;
      const n = norm(toCenterX, toCenterY);
      if (inside) {
        bb.output.moveX = n.x * SAFE_ZONE_INSIDE_SPEED;
        bb.output.moveY = n.y * SAFE_ZONE_INSIDE_SPEED;
      } else {
        bb.output.moveX = n.x;
        bb.output.moveY = n.y;
      }
      bb.output.lastAction = "SafeZone";
      if ((bb.me.mass ?? 0) < ai.lowMassThreshold) bb.output.abilitySlot = 0;
      return State.SUCCEEDED;
    },
    MoveTowardBestEdiblePlayer: () => {
      const { me, players } = bb;
      let bestScore = 0;
      let targetX = 0;
      let targetY = 0;
      for (const p of players) {
        const pm = p.mass ?? 0;
        if (pm >= me.mass * ai.biteThreshold || pm > me.mass * ai.edibleMassRatio) continue;
        const d = dist(me.x, me.y, p.x, p.y) || 1;
        const gain = me.mass - pm;
        const score = gain / d;
        if (score > bestScore) {
          bestScore = score;
          targetX = p.x - me.x;
          targetY = p.y - me.y;
        }
      }
      const n = norm(targetX, targetY);
      bb.output.moveX = n.x;
      bb.output.moveY = n.y;
      bb.output.lastAction = "Hunt";
      const toTarget = Math.hypot(targetX, targetY) || 1;
      if (toTarget < DASH_TOWARD_DIST) bb.output.abilitySlot = 1;
      return State.SUCCEEDED;
    },
    MoveToBestOrb: () => {
      const { me, orbs, dangerousPlayers } = bb;
      let bestScore = 0;
      let targetX = 0;
      let targetY = 0;
      for (const orb of orbs) {
        const d = dist(me.x, me.y, orb.x, orb.y) || 1;
        const benefit = (orb.mass ?? ORB_BENEFIT_BASE) + ORB_BENEFIT_BASE;
        let score = benefit / d;
        for (const danger of dangerousPlayers) {
          const distOrbDanger = dist(orb.x, orb.y, danger.x, danger.y);
          if (distOrbDanger < ORB_DANGER_RADIUS) score -= (ORB_DANGER_RADIUS - distOrbDanger) / ORB_DANGER_RADIUS;
        }
        if (score > bestScore) {
          bestScore = score;
          targetX = orb.x - me.x;
          targetY = orb.y - me.y;
        }
      }
      const n = norm(targetX, targetY);
      bb.output.moveX = n.x;
      bb.output.moveY = n.y;
      bb.output.lastAction = "Orb";
      return State.SUCCEEDED;
    },
    Wander: () => {
      const t = Date.now() / WANDER_PERIOD_MS;
      bb.output.moveX = Math.cos(t) * ai.wanderSpeed;
      bb.output.moveY = Math.sin(t) * ai.wanderSpeed;
      bb.output.lastAction = "Wander";
      return State.SUCCEEDED;
    },
    Idle: () => {
      bb.output.moveX = 0;
      bb.output.moveY = 0;
      bb.output.lastAction = "Idle";
      return State.SUCCEEDED;
    },
  };
}

const TREE_DEFINITION = `
root {
  selector {
    sequence {
      condition [IsResults]
      action [Idle]
    }
    sequence {
      condition [IsDangerNearby]
      action [Flee]
    }
    sequence {
      condition [IsFinalWithZones]
      action [StayInSafeZone]
    }
    sequence {
      condition [IsCollector]
      condition [HasOrbs]
      action [MoveToBestOrb]
    }
    sequence {
      condition [SafeToHunt]
      condition [PreferHuntTactic]
      condition [HasEdiblePlayer]
      action [MoveTowardBestEdiblePlayer]
    }
    sequence {
      condition [HasOrbs]
      action [MoveToBestOrb]
    }
    sequence {
      condition [SafeToHunt]
      condition [HasEdiblePlayer]
      action [MoveTowardBestEdiblePlayer]
    }
    action [Wander]
  }
}
`;

export function createBotBehaviourTree(blackboard: Blackboard, aiConfig: AiConfig): BehaviourTree {
  const agent = createAgent(blackboard, aiConfig);
  return new BehaviourTree(TREE_DEFINITION, agent);
}
