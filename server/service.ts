import type { DecodedIdToken } from "firebase-admin/auth";
import { randomUUID } from "node:crypto";
import { admin, publicConfig, TUTOR_EMAIL } from "./admin.js";
import {
  cleanProfile as parseProfile,
  keyHash,
  matchesPin,
  pinHash,
  validateAttempt,
} from "./validation.js";
import {
  hydrateAccount,
  hydrateProfile,
  hydrateSession,
  initialControl,
  messageKinds,
  normaliseUsername,
  validUsername,
  type Control,
  type Learning,
  type StudentAccount,
} from "../src/cloud/types.js";
import {
  award,
  isAvailable,
  newProfile,
  rating,
  type AppData,
  type Attempt,
  type Profile,
  type Session,
} from "../src/types.js";
import type { Snapshot } from "../src/game/controller.js";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
const fail = (status: number, message: string): never => {
  throw new ApiError(status, message);
};
const cleanProfile = (...args: Parameters<typeof parseProfile>) => {
  try {
    return parseProfile(...args);
  } catch (e) {
    return fail(400, (e as Error).message);
  }
};
const safeId = (id: unknown) =>
  typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
const json = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const value = async (path: string) =>
  (await admin().root.child(path).get()).val();

async function tutor(token: DecodedIdToken) {
  const owner = await admin()
    .auth.getUserByEmail(TUTOR_EMAIL)
    .catch(() => null);
  if (
    !owner ||
    owner.disabled ||
    token.uid !== owner.uid ||
    token.firebase?.sign_in_provider === "anonymous"
  )
    fail(
      403,
      "Tutor access is restricted to the authorised Tutor Assist account.",
    );
  await admin().root.child(`tutors/${token.uid}`).set(true);
  return token.uid;
}
async function student(token: DecodedIdToken) {
  if (token.skyRole !== "student") fail(403, "Student login required.");
  const [account, lease] = await Promise.all([
    value(`students/${token.uid}`),
    value(`leases/${token.uid}`),
  ]);
  if (
    !account?.enabled ||
    account.authVersion !== token.skyVersion ||
    !lease ||
    lease.id !== token.skyLease ||
    lease.expiresAt <= Date.now() ||
    lease.authVersion !== account.authVersion
  )
    fail(401, "Your session has expired. Please sign in again.");
  return hydrateAccount(account);
}
async function own(token: DecodedIdToken, id: unknown) {
  await tutor(token);
  if (!safeId(id)) fail(400, "Invalid student.");
  const account = (await value(`students/${id}`)) as StudentAccount;
  if (!account || account.ownerUid !== token.uid)
    fail(404, "Student not found.");
  return hydrateAccount(account);
}
async function throttle(key: string) {
  const now = Date.now();
  const result = await admin()
    .root.child(`throttle/${keyHash(key)}`)
    .transaction((current) => {
      if (current?.until > now) return;
      const count = current?.at > now - 300000 ? current.count + 1 : 1;
      return { count, at: now, until: count >= 5 ? now + 300000 : 0 };
    });
  if (!result.committed)
    fail(429, "Too many attempts. Try again in five minutes.");
}
async function login(body: Record<string, any>, ip: string) {
  const username = normaliseUsername(String(body.username || "").slice(0, 24));
  await throttle("ip:" + ip);
  await throttle("user:" + username);
  const credential = validUsername(username)
    ? await value(`credentials/${username}`)
    : null;
  // Always perform a KDF, including unknown usernames.
  const matched = matchesPin(
    String(body.pin || "").slice(0, 64),
    credential?.salt || "000000000000000000000000000000000000000000000000",
    credential?.hash || "0".repeat(64),
  );
  const account = credential ? await value(`students/${credential.uid}`) : null;
  if (
    !/^\d{6}$/.test(body.pin || "") ||
    !credential ||
    !matched ||
    !account?.enabled ||
    credential.version !== account.authVersion
  )
    fail(401, "Username or PIN is incorrect, or access is unavailable.");
  const leaseId = randomUUID(),
    now = Date.now();
  const lease = await admin()
    .root.child(`leases/${credential.uid}`)
    .transaction((current) => {
      if (
        current?.expiresAt > now &&
        current.authVersion === account.authVersion
      )
        return;
      return {
        id: leaseId,
        expiresAt: now + 30000,
        authVersion: account.authVersion,
      };
    });
  if (!lease.committed)
    fail(
      409,
      "This pilot is already signed in on another device. Sign out there or wait thirty seconds after disconnecting.",
    );
  await Promise.all([
    admin()
      .root.child(`throttle/${keyHash("ip:" + ip)}`)
      .remove(),
    admin()
      .root.child(`throttle/${keyHash("user:" + username)}`)
      .remove(),
  ]);
  try {
    const customToken = await admin().auth.createCustomToken(credential.uid, {
      skyRole: "student",
      skyVersion: account.authVersion,
      skyLease: leaseId,
    });
    return { customToken, leaseId };
  } catch (e) {
    await admin().root.child(`leases/${credential.uid}`).remove();
    throw e;
  }
}
function cleanSession(s: Session, uid: string): Session {
  if (!safeId(s.id) || s.studentId !== uid || !Number.isFinite(s.startedAt))
    fail(400, "Invalid lesson session.");
  return {
    id: s.id,
    studentId: uid,
    startedAt: Math.min(Date.now(), s.startedAt),
    ...(s.endedAt ? { endedAt: Math.min(Date.now(), s.endedAt) } : {}),
    duration: [0, 15, 30, 45, 60].includes(s.duration) ? s.duration : 45,
    levels: (s.levels || []).filter(
      (l) => Number.isInteger(l) && l >= 1 && l <= 15,
    ),
    practice: !!s.practice,
    results: [],
    exitScores: {},
  };
}
export async function dispatch(
  body: Record<string, any>,
  bearer = "",
  ip = "local",
) {
  const { action } = body;
  if (action === "config") return publicConfig();
  if (action === "login") return login(body, ip);
  let token: DecodedIdToken;
  try {
    token = await admin().auth.verifyIdToken(bearer, true);
  } catch {
    return fail(401, "Please sign in again.");
  }
  const { root, auth } = admin();
  if (action === "identity") {
    if (token.skyRole === "student") {
      await student(token);
      return { role: "student", uid: token.uid, leaseId: token.skyLease };
    }
    await tutor(token);
    return { role: "tutor", uid: token.uid };
  }
  if (action === "create") {
    const ownerUid = await tutor(token),
      username = normaliseUsername(String(body.username || ""));
    if (!validUsername(username) || !/^\d{6}$/.test(body.pin || ""))
      fail(
        400,
        "Use a 3–24 character username (letters, digits, underscore or hyphen) and a six-digit PIN.",
      );
    const id = "sky_" + randomUUID().replaceAll("-", "");
    const reserved = await root
      .child(`credentials/${username}`)
      .transaction((current) =>
        current ? undefined : { uid: id, reserved: true },
      );
    if (!reserved.committed) fail(409, "That username is already in use.");
    try {
      const profile = cleanProfile({ ...newProfile(body.name || ""), id }, id);
      await auth.createUser({ uid: id, displayName: profile.name });
      const account: StudentAccount = {
        ownerUid,
        username,
        enabled: true,
        authVersion: 1,
        profile,
        control: initialControl(),
      };
      await root.update({
        [`students/${id}`]: account,
        [`credentials/${username}`]: {
          uid: id,
          ownerUid,
          version: 1,
          ...pinHash(body.pin),
        },
      });
      return { id };
    } catch (e) {
      await Promise.all([
        root.child(`credentials/${username}`).remove(),
        auth.deleteUser(id).catch(() => {}),
      ]);
      throw e;
    }
  }
  if (
    [
      "control",
      "access",
      "resetPin",
      "delete",
      "profile",
      "import",
      "message",
    ].includes(action)
  ) {
    const account = await own(token, body.id),
      id = body.id;
    if (action === "control") {
      if (!["pause", "resume", "end", "allow"].includes(body.command))
        fail(400, "Unknown command.");
      const r = await root
        .child(`students/${id}/control`)
        .transaction((current: Control | null) => {
          const c = current || initialControl();
          return {
            ...c,
            revision: c.revision + 1,
            command: body.command,
            updatedAt: Date.now(),
            paused:
              body.command === "pause" || body.command === "end" ? true : false,
            playAllowed:
              body.command === "end"
                ? false
                : body.command === "allow"
                  ? true
                  : c.playAllowed,
          };
        });
      return r.snapshot.val();
    }
    if (action === "message") {
      const kind = body.kind;
      if (!messageKinds.includes(kind)) fail(400, "Unknown message type.");
      const text =
        typeof body.text === "string"
          ? body.text.replace(/\s+/g, " ").trim().slice(0, 140)
          : "";
      if (kind === "note" && !text) fail(400, "Write a message first.");
      const message = {
        id: randomUUID(),
        kind,
        text:
          text ||
          (kind === "life"
            ? "Here’s an extra life. Keep going!"
            : "Shield on! You’re protected for ten seconds."),
        at: Date.now(),
      };
      await root.child(`students/${id}/message`).set(message);
      return message;
    }
    if (action === "profile") {
      await root
        .child(`students/${id}/profile`)
        .transaction((current) =>
          current ? cleanProfile(body.profile, id, current) : null,
        );
      return { ok: true };
    }
    if (action === "access" || action === "resetPin") {
      if (action === "resetPin" && !/^\d{6}$/.test(body.pin || ""))
        fail(400, "Choose a six-digit PIN.");
      if (action === "access" && typeof body.enabled !== "boolean")
        fail(400, "Invalid account access.");
      const nextVersion = account.authVersion + 1;
      const updates: Record<string, unknown> = {
        [`students/${id}/authVersion`]: nextVersion,
        [`leases/${id}`]: null,
        [`students/${id}/presence`]: null,
        [`active/${id}`]: null,
        [`credentials/${account.username}/version`]: nextVersion,
      };
      if (action === "resetPin") {
        const h = pinHash(body.pin);
        updates[`credentials/${account.username}/salt`] = h.salt;
        updates[`credentials/${account.username}/hash`] = h.hash;
      } else updates[`students/${id}/enabled`] = body.enabled;
      await root.update(updates);
      await auth.updateUser(id, {
        disabled: action === "access" ? !body.enabled : !account.enabled,
      });
      await auth.revokeRefreshTokens(id);
      return { ok: true };
    }
    if (action === "delete") {
      // Close access first. A failed Auth deletion is retryable without losing the account mapping.
      await root.update({
        [`students/${id}/enabled`]: false,
        [`leases/${id}`]: null,
      });
      await auth.deleteUser(id).catch((e) => {
        if (e.code !== "auth/user-not-found") throw e;
      });
      await root.update({
        [`students/${id}`]: null,
        [`learning/${id}`]: null,
        [`live/${id}`]: null,
        [`credentials/${account.username}`]: null,
        [`leases/${id}`]: null,
        [`active/${id}`]: null,
        [`imports/${id}`]: null,
        [`throttle/${keyHash("user:" + account.username)}`]: null,
      });
      return { ok: true };
    }
    if (action === "import") {
      const source = body.data as AppData,
        from = body.sourceId;
      if (!source || !safeId(from)) fail(400, "Invalid local profile.");
      const p = source.profiles?.find((p) => p.id === from);
      if (!p) throw new ApiError(400, "Local profile not found.");
      const imported = cleanProfile(p, id);
      imported.stars = Object.fromEntries(
        Object.entries(p.stars || {}).filter(
          ([k, v]) => +k >= 1 && +k <= 15 && [1, 2, 3].includes(v),
        ),
      );
      const learning: Learning = {
        attempts: {},
        sessions: {},
        checkpoints: {},
      };
      for (const a of source.attempts || [])
        if (a.studentId === from && safeId(a.id))
          learning.attempts![a.id] = { ...a, studentId: id };
      for (const s of source.sessions || [])
        if (s.studentId === from && safeId(s.id))
          learning.sessions![s.id] = {
            ...s,
            studentId: id,
            endedAt: s.endedAt || Date.now(),
          };
      for (const [key, checkpoint] of Object.entries(source.checkpoints || {}))
        if (key.startsWith(from + ":"))
          learning.checkpoints![key.replace(from + ":", id + ":")] = checkpoint;
      const r = await root
        .child(`imports/${id}`)
        .transaction((current) =>
          current ? undefined : { sourceId: from, at: Date.now() },
        );
      if (!r.committed) fail(409, "This account already has a local import.");
      try {
        const existing = await value(`learning/${id}`);
        if (existing?.attempts || existing?.sessions)
          fail(409, "Import into a new account before it starts playing.");
        await root.update({
          [`students/${id}/profile`]: imported,
          [`learning/${id}`]: json(learning),
        });
      } catch (e) {
        await root.child(`imports/${id}`).remove();
        throw e;
      }
      return { ok: true };
    }
  }
  if (action === "settings") {
    await tutor(token);
    const s = body.settings;
    if (!s || ![15, 30, 45, 60].includes(s.sessionLength))
      fail(400, "Invalid session length.");
    await root.child(`settings/${token.uid}`).set({
      sessionLength: s.sessionLength,
      readAloud: !!s.readAloud,
      music: Math.max(0, Math.min(1, +s.music || 0)),
      sound: Math.max(0, Math.min(1, +s.sound || 0)),
      reducedMotion: !!s.reducedMotion,
      textSize: [1, 1.15, 1.3].includes(s.textSize) ? s.textSize : 1,
    });
    return { ok: true };
  }
  const account = await student(token),
    id = token.uid;
  if (action === "jet") {
    const jet = Number(body.jet);
    const stars = Object.values(account.profile.stars).reduce(
      (a, b) => a + b,
      0,
    );
    if (![0, 1, 2].includes(jet) || stars < [0, 12, 30][jet])
      fail(403, "Earn the required stars to choose this jet.");
    await root.child(`students/${id}/profile/jet`).set(jet);
    return { ok: true };
  }
  if (action === "heartbeat") {
    // A transaction initially receives a null cache even when server data exists.
    // Returning null makes it compare with the server and retry; undefined would abort immediately.
    const renewed = await root
      .child(`leases/${id}`)
      .transaction((current) =>
        !current
          ? null
          : current.id === token.skyLease && current.expiresAt > Date.now()
            ? { ...current, expiresAt: Date.now() + 30000 }
            : undefined,
      );
    if (!renewed.committed || renewed.snapshot.val()?.id !== token.skyLease)
      fail(401, "Your session has expired. Please sign in again.");
    return { ok: true, control: account.control };
  }
  if (action === "logout") {
    await root.update({
      [`leases/${id}`]: null,
      [`students/${id}/presence`]: null,
    });
    return { ok: true };
  }
  if (action === "begin") {
    if (
      account.control.paused ||
      !account.control.playAllowed ||
      !isAvailable(account.profile, body.level)
    )
      fail(
        403,
        "This mission is paused, locked or unavailable. Ask your tutor.",
      );
    const session = cleanSession(body.session, id);
    const setting = await value(`settings/${account.ownerUid}`);
    session.duration = session.practice ? 0 : setting?.sessionLength || 45;
    const storedSession = await root
      .child(`learning/${id}/sessions/${session.id}`)
      .transaction((current) =>
        current
          ? {
              ...current,
              levels: [...new Set([...(current.levels || []), body.level])],
            }
          : json(session),
      );
    const key = `${id}:${body.level}${session.practice ? ":practice" : ""}`;
    const saved = (await value(
      `learning/${id}/checkpoints/${key}`,
    )) as Snapshot | null;
    const missionProfile =
      saved?.version === 3 && saved.difficulty
        ? cleanProfile(
            { ...account.profile, difficulty: saved.difficulty },
            id,
            account.profile,
          )
        : account.profile;
    const runId = randomUUID();
    await root.child(`active/${id}`).set({
      sessionId: session.id,
      runId,
      level: body.level,
      profile: missionProfile,
      key,
    });
    return {
      session: hydrateSession(storedSession.snapshot.val()),
      profile: account.profile,
      runId,
      settings: setting,
    };
  }
  if (action === "sync") {
    const active = await value(`active/${id}`);
    if (!active) fail(409, "Start an assigned mission before saving a flight.");
    if (body.runId && body.runId !== active.runId)
      fail(
        409,
        "This save belongs to an older flight. Ask your tutor to review the pending records.",
      );
    const missionProfile = hydrateProfile(active.profile as Profile);
    const attempts = (body.attempts || []) as Attempt[];
    if (!Array.isArray(attempts) || attempts.length > 200)
      fail(400, "Too many learning records.");
    const patch: Record<string, unknown> = {};
    const existing = ((await value(`learning/${id}`)) || {}) as Learning;
    const combined = { ...existing.attempts };
    for (const a of attempts) {
      if (
        !safeId(a.id) ||
        a.sessionId !== active.sessionId ||
        a.level !== active.level
      )
        fail(400, "Invalid learning record.");
      if (combined[a.id]) continue;
      let checked: Attempt;
      try {
        checked = validateAttempt(a, missionProfile, active.sessionId);
      } catch (e) {
        return fail(400, (e as Error).message);
      }
      combined[a.id] = checked;
      patch[`learning/${id}/attempts/${a.id}`] = json(checked);
    }
    const key = active.key;
    if (body.checkpoint !== undefined) {
      const c = body.checkpoint as Snapshot | null;
      if (
        c &&
        (![1, 2, 3].includes(c.version) ||
          c.levelId !== active.level ||
          !c.world ||
          !Number.isFinite(c.world.tick) ||
          c.world.tick < 0 ||
          !Number.isFinite(c.world.score) ||
          JSON.stringify(c).length > 300000)
      )
        fail(400, "Invalid saved flight.");
      if (c) {
        const world = c.world;
        if (
          Object.values(world).some(
            (v) => typeof v === "number" && !Number.isFinite(v),
          ) ||
          world.lives < 0 ||
          world.lives > 3 ||
          world.score < 0 ||
          (c.width !== undefined && (c.width < 260 || c.width > 2400))
        )
          fail(400, "Invalid saved flight bounds.");
        for (const field of [
          "entities",
          "bullets",
          "enemyBullets",
          "effects",
          "pickups",
        ] as const) {
          const arr = world[field] || [];
          if (
            !Array.isArray(arr) ||
            arr.length > 2000 ||
            arr.some(
              (e) =>
                !e ||
                ![e.id, e.x, e.y, e.vx, e.vy, e.kind, e.hp, e.age].every(
                  Number.isFinite,
                ),
            )
          )
            fail(400, "Invalid saved flight entities.");
        }
      }
      patch[`learning/${id}/checkpoints/${key}`] = c
        ? json({ ...c, difficulty: missionProfile.difficulty })
        : null;
    }
    const session = (existing.sessions || {})[active.sessionId];
    if (!session) fail(409, "Lesson session not found.");
    const updated = { ...session };
    if (body.endedAt) updated.endedAt = Date.now();
    if (
      body.completed &&
      !session.results?.some((r) => r.runId === active.runId)
    ) {
      const at = Object.values(combined).filter(
        (a) =>
          a.sessionId === session.id &&
          a.level === active.level &&
          a.timestamp >= (body.startedAt || session.startedAt),
      );
      const first = at.filter((a) => a.first),
        accuracy = first.length
          ? first.filter((a) => a.correct).length / first.length
          : 0;
      if (
        !first.length ||
        ![0, 1, 2].every((slot) =>
          at.some((a) => a.exitTicket === slot && a.correct),
        ) ||
        session.practice
      )
        fail(400, "Finish this mission’s maths gates before completing it.");
      const stars = rating(
        accuracy,
        Math.max(0, Math.min(3, Number(body.lives) || 0)),
      );
      await root
        .child(`students/${id}/profile`)
        .transaction((p: Profile | null) => {
          if (!p) return null;
          const updated = hydrateProfile(p);
          award(updated, active.level, stars);
          return updated;
        });
      updated.results = [
        ...(updated.results || []),
        { level: active.level, stars, runId: active.runId },
      ];
      if (active.level % 5 === 0)
        updated.exitScores = {
          ...(updated.exitScores || {}),
          [Math.ceil(active.level / 5)]: [0, 1, 2].filter(
            (slot) => at.find((a) => a.exitTicket === slot)?.correct,
          ).length,
        };
      patch[`learning/${id}/checkpoints/${key}`] = null;
    }
    patch[`learning/${id}/sessions/${session.id}`] = json(updated);
    await root.update(patch);
    return { ok: true, profile: await value(`students/${id}/profile`) };
  }
  return fail(400, "Unknown request.");
}
