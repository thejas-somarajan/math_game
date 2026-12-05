import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from "@firebase/rules-unit-testing";
import { get, ref, set } from "firebase/database";
import { Generator } from "../../src/math/engine";
import { Controller } from "../../src/game/controller";
import levels from "../../src/data/levels.json";
import type { Attempt, Level, Session } from "../../src/types";

if (
  !process.env.FIREBASE_AUTH_EMULATOR_HOST ||
  !process.env.FIREBASE_DATABASE_EMULATOR_HOST
)
  throw Error("Cloud tests require Firebase Auth AND Database emulators.");
process.env.FIREBASE_PROJECT_ID = "demo-sky-numeracy";
process.env.FIREBASE_DATABASE_URL = "https://demo-sky-numeracy.firebaseio.com";
const { admin, TUTOR_EMAIL } = await import("../../server/admin");
const { dispatch } = await import("../../server/service");
async function signin(email: string, password: string) {
  const r = await fetch(
    `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );
  const result = (await r.json()) as any;
  assert(result.idToken, JSON.stringify(result));
  return result.idToken as string;
}
async function custom(token: string) {
  const r = await fetch(
    `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=demo`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, returnSecureToken: true }),
    },
  );
  const result = (await r.json()) as any;
  assert(result.idToken, JSON.stringify(result));
  return result.idToken as string;
}
test(
  "Cloud accounts, rules, live control, persistence, revocation and Tutor Assist compatibility",
  { timeout: 120000 },
  async (t) => {
    const env = await initializeTestEnvironment({
      projectId: "demo-sky-numeracy",
      database: {
        host: "127.0.0.1",
        port: Number(
          process.env.FIREBASE_DATABASE_EMULATOR_HOST?.split(":").pop() || 9000,
        ),
        rules: await readFile(
          new URL("../../database.rules.json", import.meta.url),
          "utf8",
        ),
      },
    });
    const { root, auth, db } = admin();
    try {
      await root.remove();
      const old = await auth.getUserByEmail(TUTOR_EMAIL).catch(() => null);
      if (old) await auth.deleteUser(old.uid);
      const teacher = await auth.createUser({
        email: TUTOR_EMAIL,
        password: "CloudTutorTest!2026",
      });
      const tutorToken = await signin(TUTOR_EMAIL, "CloudTutorTest!2026");
      assert.equal(
        ((await dispatch({ action: "identity" }, tutorToken)) as any).role,
        "tutor",
      );
      await t.test(
        "HTTP function configuration, method checks and malformed input",
        async () => {
          const { createServer } = await import("node:http");
          const { default: handler } = await import("../../api/sky");
          const server = createServer((req, res) => void handler(req, res));
          await new Promise<void>((resolve) =>
            server.listen(0, "127.0.0.1", resolve),
          );
          const address = server.address() as { port: number },
            url = `http://127.0.0.1:${address.port}/api/sky`;
          try {
            assert.equal((await fetch(url)).status, 405);
            assert.equal(
              (await fetch(url, { method: "POST", body: "bad json" })).status,
              400,
            );
            const config = await fetch(url, {
              method: "POST",
              body: JSON.stringify({ action: "config" }),
            });
            assert.equal(config.headers.get("cache-control"), "no-store");
            assert.equal(
              ((await config.json()) as any).firebase.projectId,
              "demo-sky-numeracy",
            );
            assert.equal(
              (
                await fetch(url, {
                  method: "POST",
                  body: JSON.stringify({ action: "identity" }),
                })
              ).status,
              401,
            );
          } finally {
            await new Promise<void>((resolve, reject) =>
              server.close((e) => (e ? reject(e) : resolve())),
            );
          }
        },
      );
      const stranger = await auth.createUser({
        email: `other-${Date.now()}@example.test`,
        password: "CloudTutorTest!2026",
      });
      const strangerToken = await signin(
        stranger.email!,
        "CloudTutorTest!2026",
      );
      await assert.rejects(
        dispatch(
          {
            action: "create",
            name: "Denied",
            username: "denied",
            pin: "123456",
          },
          strangerToken,
        ),
        /restricted/,
      );
      const created = (await dispatch(
        { action: "create", name: "Alice", username: "alice", pin: "123456" },
        tutorToken,
      )) as any;
      const second = (await dispatch(
        { action: "create", name: "Bob", username: "bob", pin: "234567" },
        tutorToken,
      )) as any;
      const id = created.id as string;
      await assert.rejects(
        dispatch(
          {
            action: "create",
            name: "Duplicate",
            username: "ALICE",
            pin: "345678",
          },
          tutorToken,
        ),
        /already in use/,
      );
      const login = (await dispatch(
        { action: "login", username: "Alice", pin: "123456" },
        "",
        "alice-device",
      )) as any;
      const studentToken = await custom(login.customToken),
        claims = JSON.parse(
          Buffer.from(studentToken.split(".")[1], "base64url").toString(),
        );
      const studentDb = env
        .authenticatedContext(id, {
          skyRole: "student",
          skyVersion: claims.skyVersion,
          skyLease: claims.skyLease,
        })
        .database();
      const tutorDb = env
        .authenticatedContext(teacher.uid, {
          firebase: { sign_in_provider: "password" },
        })
        .database();
      const otherDb = env
        .authenticatedContext(stranger.uid, {
          firebase: { sign_in_provider: "password" },
        })
        .database();
      await t.test(
        "No guest, stranger, cross-student or client administrator access",
        async () => {
          await assertFails(
            get(
              ref(
                env.unauthenticatedContext().database(),
                "skyNumeracy/students/" + id,
              ),
            ),
          );
          await assertSucceeds(
            get(ref(studentDb, "skyNumeracy/students/" + id)),
          );
          await assertFails(
            get(ref(studentDb, "skyNumeracy/students/" + second.id)),
          );
          await assertFails(
            get(ref(studentDb, "skyNumeracy/credentials/alice")),
          );
          await assertFails(get(ref(tutorDb, "skyNumeracy/credentials/alice")));
          await assertFails(get(ref(otherDb, "skyNumeracy/students")));
          for (const path of [
            "profile/name",
            "control/paused",
            "enabled",
            "authVersion",
          ])
            await assertFails(
              set(
                ref(studentDb, `skyNumeracy/students/${id}/${path}`),
                "forged",
              ),
            );
          await assertFails(
            set(ref(studentDb, `skyNumeracy/learning/${id}/attempts/fake`), {
              correct: true,
            }),
          );
          await assertFails(
            set(ref(tutorDb, "skyNumeracy/tutors/" + stranger.uid), true),
          );
          await assertSucceeds(get(ref(tutorDb, "skyNumeracy/students")));
        },
      );
      await t.test(
        "Single active lease, heartbeat and persistent control commands",
        async () => {
          await assert.rejects(
            dispatch(
              { action: "login", username: "alice", pin: "123456" },
              "",
              "second-device",
            ),
            /another device/,
          );
          await dispatch({ action: "heartbeat" }, studentToken);
          await dispatch({ action: "jet", jet: 0 }, studentToken);
          await assert.rejects(
            dispatch({ action: "jet", jet: 1 }, studentToken),
            /required stars/,
          );
          const pause = (await dispatch(
            { action: "control", id, command: "pause" },
            tutorToken,
          )) as any;
          assert(pause.paused);
          assert.equal(pause.revision, 1);
          await assertSucceeds(
            set(ref(studentDb, `skyNumeracy/students/${id}/ack`), {
              revision: pause.revision,
              at: Date.now(),
            }),
          );
          // Live flight feed: student writes own, tutor reads, others denied.
          const liveState = {
            at: Date.now(),
            level: 3,
            phase: "question",
            practice: false,
            flying: "ace",
            score: 1200,
            lives: 2,
            ammo: 0,
            capacity: 180,
            shield: false,
            bombs: 1,
            segment: 1,
            segments: 2,
            progress: 0.5,
            boss: false,
            bossHp: 40,
            bossMax: 40,
            question: "? + 27 = 64",
            tries: 2,
            thinkingMs: 35000,
            hits: 4,
            auto: true,
          };
          await assertSucceeds(
            set(ref(studentDb, `skyNumeracy/live/${id}`), liveState),
          );
          await assertFails(
            set(ref(studentDb, `skyNumeracy/live/${id}`), {
              ...liveState,
              cheat: true,
            }),
          );
          await assertFails(
            set(ref(studentDb, `skyNumeracy/live/${second.id}`), liveState),
          );
          await assertFails(
            set(ref(tutorDb, `skyNumeracy/live/${id}`), liveState),
          );
          assert.equal(
            (await get(ref(tutorDb, `skyNumeracy/live/${id}/tries`))).val(),
            2,
          );
          await assertFails(get(ref(otherDb, `skyNumeracy/live`)));
          await assertFails(get(ref(studentDb, `skyNumeracy/live`)));
          // Tutor messages and boosts.
          const sent = (await dispatch(
            { action: "message", id, kind: "life" },
            tutorToken,
          )) as any;
          assert.equal(sent.kind, "life");
          assert.equal(
            (
              await get(ref(studentDb, `skyNumeracy/students/${id}/message/id`))
            ).val(),
            sent.id,
          );
          await assert.rejects(
            dispatch(
              { action: "message", id, kind: "note", text: " " },
              tutorToken,
            ),
            /Write a message/,
          );
          await assert.rejects(
            dispatch({ action: "message", id, kind: "warp" }, tutorToken),
            /Unknown message/,
          );
          await assert.rejects(
            dispatch(
              { action: "message", id, kind: "note", text: "hi" },
              studentToken,
            ),
          );
          const session: Session = {
            id: "lesson",
            studentId: id,
            startedAt: Date.now(),
            duration: 45,
            levels: [1],
            results: [],
            practice: false,
            exitScores: {},
          };
          await assert.rejects(
            dispatch({ action: "begin", level: 1, session }, studentToken),
            /paused/,
          );
          const resume = (await dispatch(
            { action: "control", id, command: "resume" },
            tutorToken,
          )) as any;
          assert(!resume.paused);
          assert.equal(resume.revision, 2);
          await dispatch({ action: "control", id, command: "end" }, tutorToken);
          await dispatch(
            { action: "control", id, command: "resume" },
            tutorToken,
          );
          await assert.rejects(
            dispatch({ action: "begin", level: 1, session }, studentToken),
            /unavailable/,
          );
          await dispatch(
            { action: "control", id, command: "allow" },
            tutorToken,
          );
          await dispatch({ action: "begin", level: 1, session }, studentToken);
          await assert.rejects(
            dispatch(
              { action: "control", id, command: "resume" },
              studentToken,
            ),
            /restricted/,
          );
          await assert.rejects(
            dispatch({ action: "begin", level: 15, session }, studentToken),
            /locked/,
          );
        },
      );
      await t.test(
        "Arithmetic validation, idempotent attempts, profile changes and checkpoint restart",
        async () => {
          const raw = (await root.child(`students/${id}/profile`).get()).val();
          const p = {
            ...raw,
            locks: {},
            stars: {},
            difficulty: { ...raw.difficulty, flying: "training" },
          };
          const controller = new Controller(
            levels[0] as Level,
            p.difficulty,
            [1],
            { change() {}, checkpoint() {}, finish() {}, sound() {} },
          );
          const q = controller.question;
          const a: Attempt = {
            id: "attempt-one",
            studentId: id,
            sessionId: "lesson",
            level: 1,
            templateId: q.template.id,
            skill: "forged",
            trap: "",
            params: [],
            equation: "fake",
            answer: q.answer,
            given: q.answer,
            correct: false,
            first: true,
            scaffold: "",
            timeMs: 500,
            timestamp: Date.now(),
            proof: { left: q.left, right: q.right, prompt: q.prompt },
          };
          await dispatch(
            {
              action: "sync",
              attempts: [a],
              checkpoint: controller.snapshot(),
            },
            studentToken,
          );
          await dispatch(
            {
              action: "sync",
              attempts: [a],
              checkpoint: controller.snapshot(),
            },
            studentToken,
          );
          const saved = (await root.child(`learning/${id}`).get()).val();
          assert.equal(Object.keys(saved.attempts).length, 1);
          assert(saved.attempts[a.id].correct);
          assert.equal(saved.attempts[a.id].skill, q.template.skill);
          const reopened = new Controller(
            levels[0] as Level,
            p.difficulty,
            [1],
            { change() {}, checkpoint() {}, finish() {}, sound() {} },
            saved.checkpoints[id + ":1"],
          );
          assert.equal(reopened.w.tick, controller.w.tick);
          assert.equal(reopened.width, controller.width);
          await assert.rejects(
            dispatch(
              {
                action: "sync",
                attempts: [{ ...a, id: "bad", answer: q.answer + 1 }],
              },
              studentToken,
            ),
            /arithmetic/,
          );
          await dispatch({ action: "profile", id, profile: p }, tutorToken);
          assert.equal(
            (
              await root.child(`students/${id}/profile/difficulty/flying`).get()
            ).val(),
            "training",
          );
          await root.child(`students/${id}/profile/locks/2`).set(true);
          const ticket = [0, 1, 2].map((slot) => ({
            ...a,
            id: "ticket-" + slot,
            exitTicket: slot,
          }));
          await dispatch(
            { action: "sync", attempts: ticket, completed: true, lives: 3 },
            studentToken,
          );
          await dispatch(
            { action: "sync", attempts: ticket, completed: true, lives: 3 },
            studentToken,
          );
          const completed = (
            await root.child(`learning/${id}/sessions/lesson`).get()
          ).val();
          assert.equal(
            completed.results.length,
            1,
            "retrying completion cannot duplicate report results",
          );
          assert.equal(
            (await root.child(`students/${id}/profile/stars/1`).get()).val(),
            3,
          );
          assert.deepEqual(
            (await root.child(`students/${id}/profile/assigned`).get()).val(),
            [1],
            "explicit next-level locks override progression",
          );
          await root.child(`students/${id}/profile/locks/1`).set(true);
          await assert.rejects(
            dispatch(
              {
                action: "begin",
                level: 1,
                session: {
                  id: "blocked",
                  studentId: id,
                  startedAt: Date.now(),
                  duration: 45,
                  levels: [1],
                },
              },
              studentToken,
            ),
            /locked/,
          );
          await root.child(`students/${id}/profile/locks/1`).remove();
        },
      );
      await t.test(
        "Explicit local import maps identities and preserves original progress",
        async () => {
          const { emptyData } = await import("../../src/storage");
          const { newProfile } = await import("../../src/types");
          const local = emptyData(),
            oldPilot = newProfile("Legacy Pilot");
          oldPilot.stars[1] = 2;
          oldPilot.assigned = [1, 2];
          local.profiles = [oldPilot];
          local.sessions.push({
            id: "legacy-session",
            studentId: oldPilot.id,
            startedAt: 10,
            endedAt: 20,
            duration: 45,
            levels: [1],
            results: [{ level: 1, stars: 2 }],
            practice: false,
            exitScores: {},
          });
          local.checkpoints[oldPilot.id + ":2"] = {
            version: 2,
            levelId: 2,
            marker: "retained",
          };
          await dispatch(
            {
              action: "import",
              id: second.id,
              sourceId: oldPilot.id,
              data: local,
            },
            tutorToken,
          );
          const imported = (
            await root.child(`learning/${second.id}`).get()
          ).val();
          assert.equal(
            imported.sessions["legacy-session"].studentId,
            second.id,
          );
          assert.equal(
            imported.checkpoints[second.id + ":2"].marker,
            "retained",
          );
          assert.equal(
            (
              await root.child(`students/${second.id}/profile/stars/1`).get()
            ).val(),
            2,
          );
          assert.equal(
            local.sessions[0].studentId,
            oldPilot.id,
            "source records stay unchanged",
          );
          await assert.rejects(
            dispatch(
              {
                action: "import",
                id: second.id,
                sourceId: oldPilot.id,
                data: local,
              },
              tutorToken,
            ),
            /already/,
          );
        },
      );
      await t.test(
        "Five failed logins lock out unknown and known usernames",
        async () => {
          for (let i = 0; i < 5; i++)
            await assert.rejects(
              dispatch(
                { action: "login", username: "bob", pin: "000000" },
                "",
                "bad-pin-ip",
              ),
              /incorrect/,
            );
          await assert.rejects(
            dispatch(
              { action: "login", username: "bob", pin: "234567" },
              "",
              "bad-pin-ip",
            ),
            /five minutes/,
          );
          await assert.rejects(
            dispatch(
              { action: "login", username: "unknown", pin: "123456" },
              "",
              "unknown-ip",
            ),
            /incorrect/,
          );
        },
      );
      await t.test(
        "PIN reset revokes sessions, expired lease can be replaced, disabling blocks play",
        async () => {
          await dispatch({ action: "resetPin", id, pin: "654321" }, tutorToken);
          await assert.rejects(dispatch({ action: "heartbeat" }, studentToken));
          await assertFails(get(ref(studentDb, "skyNumeracy/students/" + id)));
          await assert.rejects(
            dispatch(
              { action: "login", username: "alice", pin: "123456" },
              "",
              "reset-ip",
            ),
            /incorrect/,
          );
          const fresh = (await dispatch(
            { action: "login", username: "alice", pin: "654321" },
            "",
            "reset-ip",
          )) as any;
          await root.child(`leases/${id}/expiresAt`).set(Date.now() - 1);
          const replacement = (await dispatch(
            { action: "login", username: "alice", pin: "654321" },
            "",
            "new-lease-ip",
          )) as any;
          assert.notEqual(fresh.leaseId, replacement.leaseId);
          await dispatch({ action: "access", id, enabled: false }, tutorToken);
          await assert.rejects(
            dispatch(
              { action: "login", username: "alice", pin: "654321" },
              "",
              "disabled-ip",
            ),
            /incorrect/,
          );
        },
      );
      await t.test(
        "Existing Tutor Assist rules still allow owner rooms and members",
        async () => {
          const room = "SKYTEST";
          await assertSucceeds(
            set(ref(tutorDb, `rooms/${room}/meta`), {
              tutorUid: teacher.uid,
              title: "Existing room",
            }),
          );
          const memberDb = env
            .authenticatedContext("legacy-member", {
              firebase: { sign_in_provider: "anonymous" },
            })
            .database();
          await assertSucceeds(
            set(ref(memberDb, `rooms/${room}/members/legacy-member`), true),
          );
          await assertSucceeds(get(ref(memberDb, `rooms/${room}`)));
          await assertSucceeds(
            set(ref(tutorDb, `rooms/${room}/control`), { paused: true }),
          );
          await assertFails(
            set(ref(memberDb, `rooms/${room}/control`), { paused: false }),
          );
          await assertSucceeds(
            set(ref(tutorDb, `tutors/${teacher.uid}`), {
              name: "Existing tutor",
            }),
          );
          // A Sky student's custom provider must not be mistaken for a legacy tutor.
          const skyDb = env
            .authenticatedContext("sky-test-student", {
              skyRole: "student",
              firebase: { sign_in_provider: "custom" },
            })
            .database();
          await assertFails(
            set(ref(skyDb, "rooms/FORGED/meta"), {
              tutorUid: "sky-test-student",
            }),
          );
          await assertFails(
            set(ref(skyDb, "tutors/sky-test-student"), {
              name: "Forged tutor",
            }),
          );
          await db.ref("rooms/" + room).remove();
        },
      );
      await t.test(
        "Deletion removes credentials, account, progress, leases and Firebase user",
        async () => {
          await dispatch({ action: "delete", id }, tutorToken);
          for (const path of [
            `students/${id}`,
            `credentials/alice`,
            `learning/${id}`,
            `leases/${id}`,
            `active/${id}`,
            `imports/${id}`,
          ])
            assert.equal((await root.child(path).get()).exists(), false, path);
          await assert.rejects(auth.getUser(id), /no user record/);
          await dispatch({ action: "delete", id: second.id }, tutorToken);
          assert.equal(
            (await root.child(`imports/${second.id}`).get()).exists(),
            false,
          );
        },
      );
      await auth.deleteUser(stranger.uid);
    } finally {
      await env.cleanup();
      const { deleteApp, getApps } = await import("firebase-admin/app");
      await Promise.all(getApps().map(deleteApp));
    }
  },
);
