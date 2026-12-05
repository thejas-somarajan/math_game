import test from "node:test";
import assert from "node:assert/strict";
import {
  Controller,
  flyingSettings,
  type PauseReason,
} from "../src/game/controller";
import levels from "../src/data/levels.json";
import { defaultDifficulty, type Level } from "../src/types";
const hooks = { change() {}, checkpoint() {}, finish() {}, sound() {} };
const make = (
  id = 1,
  flying: "training" | "standard" | "challenge" | "ace" = "challenge",
) =>
  new Controller(
    levels[id - 1] as Level,
    { ...defaultDifficulty, flying },
    Array.from({ length: 15 }, (_, i) => i + 1),
    hooks,
  );
const fly = (g: Controller) => {
  g.submit(g.question.answer);
  for (let i = 0; i < 120; i++) g.tick();
};
test("Tutor, network and hidden pauses compose without a student bypass in every gate phase", () => {
  for (const phase of ["question", "countdown", "flight"] as const) {
    const g = make();
    if (phase !== "question") g.submit(g.question.answer);
    if (phase === "flight") for (let i = 0; i < 120; i++) g.tick();
    const question = g.question,
      world = structuredClone(g.w);
    for (const reason of [
      "student",
      "tutor",
      "network",
      "hidden",
    ] as PauseReason[])
      g.pause(reason);
    g.resume();
    assert.equal(g.phase, "paused");
    g.resume("tutor");
    assert.equal(g.phase, "paused");
    g.resume("hidden");
    assert.equal(g.phase, "paused");
    for (let i = 0; i < 600; i++) g.tick();
    assert.deepEqual(g.w, world);
    assert.equal(g.question, question);
    g.resume("network");
    assert.equal(g.phase, phase === "question" ? "question" : "countdown");
    assert.equal(g.question, question);
    assert.deepEqual(g.w, world);
  }
});
test("Resize rebases entities and rollback checkpoint; v3 preserves mission difficulty", () => {
  const g = make();
  fly(g);
  g.auto = false;
  for (let i = 0; i < 300; i++) g.tick();
  g.gate();
  const x = g.w.entities[0]?.x,
    score = g.w.score;
  g.resize(1280);
  assert.equal(g.width, 1280);
  if (x) assert(Math.abs(g.w.entities[0].x - (x * 1280) / 480) < 1e-9);
  const snap = g.snapshot();
  const restored = new Controller(
    g.level,
    { ...defaultDifficulty, flying: "training" },
    [1],
    hooks,
    snap,
  );
  assert.equal(restored.width, 1280);
  assert.equal(restored.difficulty.flying, "challenge");
  assert.equal(restored.w.score, score);
  restored.resize(320);
  fly(restored);
  restored.move(9999, 9999);
  assert.equal(restored.w.x, 298);
  assert.equal(restored.w.y, 680);
  for (let i = 0; i < 3; i++) {
    restored.w.invincible = 0;
    restored.damage();
  }
  assert.equal(restored.w.lives, 3);
  assert.equal(restored.w.ammo, 0);
  assert.equal(restored.checkpoint?.width, 320);
});
test("All 15 missions and every flying preset retain gates, deterministic replay and stronger bosses", () => {
  for (const preset of Object.keys(
    flyingSettings,
  ) as (keyof typeof flyingSettings)[]) {
    for (const level of levels) {
      const g = make(level.id, preset);
      fly(g);
      g.auto = false;
      g.w.invincible = 1e9;
      let guard = 0;
      while (!g.w.bossActive && guard++ < 10000) {
        if (g.phase === "question") {
          g.submit(g.question.answer);
        }
        g.tick();
      }
      assert(g.w.bossActive);
      assert.equal(
        g.w.bossMaxHp,
        Math.round(level.bossConfig.health * flyingSettings[preset].health),
      );
      for (let q = 0; q < 3; q++) {
        assert.equal(g.phase, "question");
        fly(g);
      }
      assert.equal(g.phase, "flight");
      const snap = g.snapshot(),
        other = new Controller(g.level, g.difficulty, g.assigned, hooks, snap);
      other.auto = false;
      // Reload gates intentionally; compare replay from the same boundary.
      g.gate();
      fly(g);
      fly(other);
      for (let i = 0; i < 300; i++) {
        g.tick();
        other.tick();
      }
      assert.deepEqual(other.w, g.w);
      g.w.bossHp = 0;
      g.tick();
      assert.equal(g.phase, "result");
    }
  }
});
