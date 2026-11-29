import test from "node:test";
import assert from "node:assert/strict";
import {
  cleanProfile,
  matchesPin,
  pinHash,
  validateAttempt,
} from "../server/validation";
import { Generator, templates } from "../src/math/engine";
import { newProfile, type Attempt } from "../src/types";
import {
  hydrateProfile,
  hydrateSession,
  validUsername,
} from "../src/cloud/types";
test("Server PIN derivation and username policy", () => {
  const h = pinHash("123456"),
    h2 = pinHash("123456");
  assert.notEqual(h.salt, h2.salt);
  assert(matchesPin("123456", h.salt, h.hash));
  assert(!matchesPin("123457", h.salt, h.hash));
  for (const s of ["ab", "a.b", "../admin", "a#b", "a/b", "ABC"])
    assert(!validUsername(s));
  assert(validUsername("pilot_05"));
});
test("Server verifies every template at every maths cap and rejects altered arithmetic or content", () => {
  const p = newProfile("Pilot");
  p.assigned = Array.from({ length: 15 }, (_, i) => i + 1);
  const g = new Generator();
  for (const cap of [20, 50, 100, 200]) {
    p.difficulty.cap = cap;
    for (const t of templates) {
      const q = g.generate(t, p.difficulty);
      const a: Attempt = {
        id: "attempt",
        studentId: p.id,
        sessionId: "lesson",
        level: t.levels[0],
        templateId: t.id,
        skill: "forged",
        trap: "",
        params: [],
        equation: "forged",
        answer: q.answer,
        given: q.answer,
        correct: false,
        first: true,
        scaffold: "",
        timeMs: 100,
        timestamp: Date.now(),
        proof: { left: q.left, right: q.right, prompt: q.prompt },
      };
      const result = validateAttempt(a, p, "lesson");
      assert(result.correct);
      assert.equal(result.skill, t.skill);
      assert.equal(result.equation, q.equation);
      assert.throws(() =>
        validateAttempt({ ...a, answer: q.answer + 0.1 }, p, "lesson"),
      );
      assert.throws(() =>
        validateAttempt(
          { ...a, proof: { left: "?", right: q.answer, prompt: "Fake" } },
          p,
          "lesson",
        ),
      );
    }
  }
  assert.throws(() =>
    cleanProfile({ ...p, difficulty: { ...p.difficulty, cap: 999 } }, p.id),
  );
  const hydrated = hydrateProfile({ id: "a", name: "A" } as any);
  assert.deepEqual(hydrated.locks, {});
  assert.deepEqual(hydrated.assigned, []);
  const numericKeys = hydrateProfile({
    ...p,
    stars: [null, 3, 2] as any,
    locks: [null, false, true] as any,
  });
  assert.deepEqual(numericKeys.stars, { 1: 3, 2: 2 });
  assert.deepEqual(numericKeys.locks, { 1: false, 2: true });
  assert.deepEqual(hydrateSession({ id: "s" } as any).results, []);
});
