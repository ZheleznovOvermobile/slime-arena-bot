/**
 * Unit-тесты поведенческого дерева: мок blackboard → ожидаемый output.
 */
import { describe, it } from "node:test";
import assert from "node:assert";
import { createBlackboard } from "./blackboard.js";
import { createBotBehaviourTree } from "./behaviourTree.js";
import { loadAiConfig } from "../config.js";

const ai = loadAiConfig({});

describe("behaviourTree", () => {
  it("Idle when phase is Results", () => {
    const bb = createBlackboard({
      me: { x: 0, y: 0, mass: 100, sessionId: "me" },
      orbs: [{ id: "o1", x: 100, y: 0 }],
      players: [],
      dangerousPlayers: [],
      safeZones: [],
      phase: "Results",
    });
    const tree = createBotBehaviourTree(bb, ai);
    tree.step();
    assert.strictEqual(bb.output.lastAction, "Idle");
    assert.strictEqual(bb.output.moveX, 0);
    assert.strictEqual(bb.output.moveY, 0);
  });

  it("Orb: move toward nearest orb", () => {
    const bb = createBlackboard({
      me: { x: 0, y: 0, mass: 100, sessionId: "me" },
      orbs: [{ id: "o1", x: 100, y: 0 }],
      players: [],
      dangerousPlayers: [],
      safeZones: [],
      phase: "Growth",
    });
    const tree = createBotBehaviourTree(bb, ai);
    tree.step();
    assert.strictEqual(bb.output.lastAction, "Orb");
    assert.ok(bb.output.moveX > 0.5);
    assert.ok(Math.abs(bb.output.moveY) < 0.1);
  });

  it("Flee: move away from dangerous player", () => {
    const bb = createBlackboard({
      me: { x: 0, y: 0, mass: 100, sessionId: "me" },
      orbs: [],
      players: [],
      dangerousPlayers: [{ id: "big", x: 50, y: 0, mass: 200 }],
      safeZones: [],
      phase: "Hunt",
    });
    const tree = createBotBehaviourTree(bb, ai);
    tree.step();
    assert.strictEqual(bb.output.lastAction, "Flee");
    assert.ok(bb.output.moveX < -0.5);
    assert.ok(Math.abs(bb.output.moveY) < 0.1);
  });

  it("Wander when no orbs and no targets", () => {
    const bb = createBlackboard({
      me: { x: 0, y: 0, mass: 100, sessionId: "me" },
      orbs: [],
      players: [],
      dangerousPlayers: [],
      safeZones: [],
      phase: "Spawn",
    });
    const tree = createBotBehaviourTree(bb, ai);
    tree.step();
    assert.strictEqual(bb.output.lastAction, "Wander");
    const len = Math.hypot(bb.output.moveX, bb.output.moveY);
    assert.ok(len > 0.5 && len <= 1);
  });

  it("SafeZone in Final when zones present", () => {
    const bb = createBlackboard({
      me: { x: -200, y: 0, mass: 100, sessionId: "me" },
      orbs: [],
      players: [],
      dangerousPlayers: [],
      safeZones: [{ x: 0, y: 0, radius: 150 }],
      phase: "Final",
    });
    const tree = createBotBehaviourTree(bb, ai);
    tree.step();
    assert.strictEqual(bb.output.lastAction, "SafeZone");
    assert.ok(bb.output.moveX > 0);
  });

  it("Collector prefers Orb over Hunt when orbs and edible player present", () => {
    const bb = createBlackboard({
      me: { x: 0, y: 0, mass: 200, sessionId: "me" },
      orbs: [{ id: "o1", x: 80, y: 0 }],
      players: [{ id: "small", x: 100, y: 0, mass: 150 }],
      dangerousPlayers: [],
      safeZones: [],
      phase: "Hunt",
      classId: 2,
    });
    const tree = createBotBehaviourTree(bb, ai);
    tree.step();
    assert.strictEqual(bb.output.lastAction, "Orb");
    assert.ok(bb.output.moveX > 0);
  });
});
