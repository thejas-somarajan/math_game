import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  initializeApp,
  type FirebaseApp,
  type FirebaseOptions,
} from "firebase/app";
import {
  browserSessionPersistence,
  connectAuthEmulator,
  getAuth,
  onAuthStateChanged,
  setPersistence,
  signInWithCustomToken,
  signInWithEmailAndPassword,
  signOut,
  type Auth,
  type User,
} from "firebase/auth";
import {
  connectDatabaseEmulator,
  getDatabase,
  onDisconnect,
  onValue,
  ref,
  remove,
  serverTimestamp,
  set,
  type Database,
} from "firebase/database";
import { emptyData, readData } from "../storage";
import { uid, type AppData, type Level, type Session } from "../types";
import { cacheGet, cachePut } from "./cache";
import { readApiResponse } from "./http";
import {
  hydrateAccount,
  hydrateSession,
  type Control,
  type Learning,
  type LiveState,
  type TutorMessage,
  type Presence,
  type StudentAccount,
} from "./types";

type Identity = { role: "tutor" | "student"; uid: string; leaseId?: string };
type FlightSave = {
  completed?: boolean;
  lives?: number;
  startedAt?: number;
  end?: boolean;
};
type Context = {
  data: AppData;
  legacy: AppData | null;
  identity: Identity;
  accounts: Record<string, StudentAccount>;
  demo: boolean;
  connected: boolean;
  control?: Control;
  error: string;
  save: () => void;
  saveFlight: (options?: FlightSave) => void;
  begin: (level: Level, practice: boolean) => Promise<void>;
  command: (id: string, command: Control["command"]) => Promise<void>;
  request: (body: Record<string, unknown>) => Promise<any>;
  logout: () => Promise<void>;
  telemetry: (p: Omit<Presence, "at" | "online" | "leaseId">) => void;
  /** Student: publish second-by-second flight state (throttled). null clears it. */
  publishLive: (s: Omit<LiveState, "at"> | null) => void;
  /** Tutor: live flight state per student. */
  live: Record<string, LiveState>;
  /** Server-aligned clock in milliseconds. */
  serverNow: () => number;
  sendMessage: (
    id: string,
    kind: TutorMessage["kind"],
    text?: string,
  ) => Promise<void>;
  acknowledge: (revision: number) => void;
};
const CloudContext = createContext<Context | null>(null);
export const useCloud = () => {
  const c = useContext(CloudContext);
  if (!c) throw Error("Authenticated game context required.");
  return c;
};
type Config = {
  firebase: FirebaseOptions;
  tutorEmail: string;
  serverConfigured?: boolean;
  emulator?: { authPort: number; databasePort: number };
};
let initial: Promise<{ auth: Auth; db: Database; config: Config }> | undefined;
async function post(body: Record<string, unknown>, user?: User | null) {
  const response = await fetch("/api/sky", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(user ? { Authorization: "Bearer " + (await user.getIdToken()) } : {}),
    },
    body: JSON.stringify(body),
  });
  return readApiResponse(response);
}
function initialise() {
  return (initial ??= (async () => {
    const config: Config = await post({ action: "config" });
    if (config.serverConfigured === false)
      throw Error(
        "The game’s secure server still needs Firebase setup. Ask your tutor to finish the deployment configuration.",
      );
    const app: FirebaseApp = initializeApp(config.firebase, "sky-client"),
      auth = getAuth(app),
      db = getDatabase(app);
    if (config.emulator) {
      const host = location.hostname;
      connectAuthEmulator(auth, `http://${host}:${config.emulator.authPort}`, {
        disableWarnings: true,
      });
      connectDatabaseEmulator(db, host, config.emulator.databasePort);
    }
    await setPersistence(auth, browserSessionPersistence);
    return { auth, db, config };
  })().catch((e) => {
    initial = undefined;
    throw e;
  }));
}
export function CloudProvider({ children }: { children: ReactNode }) {
  const [services, setServices] = useState<Awaited<
      ReturnType<typeof initialise>
    > | null>(null),
    [identity, setIdentity] = useState<Identity | null>(null),
    [ready, setReady] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [accounts, setAccounts] = useState<Record<string, StudentAccount>>({}),
    [connected, setConnected] = useState(false),
    [, render] = useState(0),
    [legacy, setLegacy] = useState<AppData | null>(null),
    [live, setLive] = useState<Record<string, LiveState>>({});
  const data = useRef(emptyData()),
    active = useRef<{
      key: string;
      sessionId: string;
      level: number;
      runId: string;
    } | null>(null),
    outbox = useRef<Record<string, unknown>[]>([]),
    flushing = useRef(false),
    alive = useRef(true),
    presence = useRef<Omit<Presence, "at" | "online" | "leaseId">>({
      level: 0,
      phase: "missions",
      score: 0,
      lives: 3,
      ammo: 0,
      boss: false,
    }),
    queue = useRef(Promise.resolve()),
    nativeConnected = useRef(false),
    clockOffset = useRef(0),
    liveState = useRef<{
      last: number;
      sent: string;
      pending: Omit<LiveState, "at"> | null;
      timer?: ReturnType<typeof setTimeout>;
    }>({ last: 0, sent: "", pending: null }),
    currentIdentity = useRef<Identity | null>(null);
  currentIdentity.current = identity;
  const request = (body: Record<string, unknown>) =>
    post(body, services?.auth.currentUser);
  useEffect(() => {
    alive.current = true;
    readData()
      .then(setLegacy)
      .catch(() => {});
    let cancel: (() => void) | undefined;
    initialise()
      .then((s) => {
        if (!alive.current) return;
        setServices(s);
        cancel = onAuthStateChanged(s.auth, async (user) => {
          setReady(false);
          setConnected(false);
          setIdentity(null);
          active.current = null;
          outbox.current = [];
          data.current = emptyData();
          setAccounts({});
          if (!user) {
            setLoading(false);
            return;
          }
          try {
            const id: Identity = await post({ action: "identity" }, user);
            if (s.auth.currentUser?.uid !== user.uid || !alive.current) return;
            const cached = await cacheGet<AppData>("data:" + id.uid).catch(
              () => undefined,
            );
            if (cached) data.current = cached;
            outbox.current =
              (await cacheGet<Record<string, unknown>[]>(
                "outbox:" + id.uid,
              ).catch(() => undefined)) || [];
            setIdentity(id);
            setError("");
          } catch (e) {
            setError((e as Error).message);
            await signOut(s.auth);
          } finally {
            setLoading(false);
          }
        });
      })
      .catch((e) => {
        setError((e as Error).message);
        setLoading(false);
      });
    return () => {
      alive.current = false;
      cancel?.();
    };
  }, []);
  async function flush() {
    if (
      flushing.current ||
      !identity ||
      !services?.auth.currentUser ||
      !nativeConnected.current
    )
      return;
    flushing.current = true;
    try {
      while (outbox.current.length) {
        const item = outbox.current[0];
        await request(item);
        outbox.current.shift();
        await cachePut("outbox:" + identity.uid, outbox.current);
      }
      if (currentIdentity.current?.uid === identity.uid) {
        setConnected(true);
        setError("");
      }
    } catch (e) {
      setConnected(false);
      setError((e as Error).message);
      // Preserve unsent data. A rejected record needs a tutor review, never silent deletion.
      if ((e as { status?: number }).status === 401) {
        await signOut(services.auth);
      }
    } finally {
      flushing.current = false;
    }
  }
  useEffect(() => {
    if (!identity || !services) return;
    const { db } = services,
      id = identity;
    let accountLoaded = false,
      learningLoaded = false,
      cancelled = false;
    const finish = () => {
      if (accountLoaded && learningLoaded && !cancelled) {
        setReady(true);
        render((n) => n + 1);
        void cachePut("data:" + id.uid, structuredClone(data.current)).catch(
          () => {},
        );
      }
    };
    const denied = () => {
      setConnected(false);
      setError(
        "Access changed or the connection was lost. Sign in again if your tutor has reset your PIN.",
      );
    };
    const invalid = async () => {
      if (cancelled) return;
      setConnected(false);
      await Promise.all([
        cachePut("data:" + id.uid, undefined),
        cachePut("outbox:" + id.uid, undefined),
      ]).catch(() => {});
      await signOut(services.auth);
    };
    const stops: (() => void)[] = [];
    const accountPath =
      id.role === "tutor"
        ? "skyNumeracy/students"
        : "skyNumeracy/students/" + id.uid;
    stops.push(
      onValue(
        ref(db, accountPath),
        (snap) => {
          const all: Record<string, StudentAccount> =
            id.role === "tutor"
              ? snap.val() || {}
              : snap.exists()
                ? { [id.uid]: snap.val() }
                : {};
          if (id.role === "student" && !all[id.uid]?.enabled) {
            void invalid();
            return;
          }
          for (const key of Object.keys(all))
            all[key] = hydrateAccount(all[key]);
          setAccounts(all);
          const d = data.current;
          d.profiles = Object.values(all).map((a) => {
            const old = d.profiles.find((p) => p.id === a.profile.id);
            if (old) {
              Object.assign(old, a.profile);
              return old;
            }
            return a.profile;
          });
          if (
            id.role === "student" ||
            !d.profiles.some((p) => p.id === d.selected)
          )
            d.selected =
              id.role === "student" ? id.uid : d.profiles[0]?.id || "";
          accountLoaded = true;
          finish();
        },
        denied,
      ),
    );
    stops.push(
      onValue(
        ref(
          db,
          id.role === "tutor"
            ? "skyNumeracy/learning"
            : "skyNumeracy/learning/" + id.uid,
        ),
        (snap) => {
          const rows: Record<string, Learning> =
            id.role === "tutor"
              ? snap.val() || {}
              : { [id.uid]: snap.val() || {} };
          const d = data.current;
          const remoteAttempts = Object.values(rows).flatMap((l) =>
              Object.values(l.attempts || {}),
            ),
            remoteSessions = Object.values(rows).flatMap((l) =>
              Object.values(l.sessions || {}).map(hydrateSession),
            );
          const pendingIds = new Set(
            outbox.current.flatMap((o) =>
              ((o.attempts || []) as { id: string }[]).map((a) => a.id),
            ),
          );
          d.attempts = [
            ...remoteAttempts,
            ...d.attempts.filter(
              (a) =>
                pendingIds.has(a.id) &&
                !remoteAttempts.some((r) => r.id === a.id),
            ),
          ];
          const activeSession = d.sessions.find(
            (s) => s.id === active.current?.sessionId,
          );
          d.sessions = remoteSessions;
          if (activeSession) {
            const i = d.sessions.findIndex((s) => s.id === activeSession.id);
            if (i >= 0) d.sessions[i] = activeSession;
            else d.sessions.push(activeSession);
          }
          const remoteCheckpoints = Object.assign(
            {},
            ...Object.values(rows).map((l) => l.checkpoints || {}),
          );
          if (active.current) {
            const key = active.current.key;
            if (d.checkpoints[key]) remoteCheckpoints[key] = d.checkpoints[key];
            else delete remoteCheckpoints[key];
          }
          d.checkpoints = remoteCheckpoints;
          learningLoaded = true;
          finish();
        },
        denied,
      ),
    );
    if (id.role === "tutor")
      stops.push(
        onValue(
          ref(db, "skyNumeracy/live"),
          (snap) => setLive(snap.val() || {}),
          // Older deployed rules lack this path; keep the rest of the console working.
          () => setLive({}),
        ),
      );
    const settingsOwner = id.role === "tutor" ? id.uid : undefined;
    // Student settings are copied from the owner's shared preferences by the API at mission start.
    if (settingsOwner)
      stops.push(
        onValue(
          ref(db, "skyNumeracy/settings/" + settingsOwner),
          (snap) => {
            if (snap.exists()) Object.assign(data.current.settings, snap.val());
            render((n) => n + 1);
          },
          denied,
        ),
      );
    stops.push(
      onValue(ref(db, ".info/serverTimeOffset"), (snap) => {
        clockOffset.current = snap.val() || 0;
      }),
    );
    let heartbeat: ReturnType<typeof setInterval> | undefined,
      leaseExpiry = 0;
    if (id.role === "student") {
      stops.push(
        onValue(
          ref(db, "skyNumeracy/leases/" + id.uid),
          (snap) => {
            const lease = snap.val();
            if (!lease || lease.id !== id.leaseId) {
              void invalid();
              return;
            }
            leaseExpiry = lease.expiresAt;
          },
          () => {
            void invalid();
          },
        ),
      );
    }
    async function beat() {
      if (!nativeConnected.current || cancelled) return;
      try {
        if (id.role === "student") {
          if (leaseExpiry && leaseExpiry <= Date.now() + clockOffset.current) {
            await invalid();
            return;
          }
          const confirmed = await request({ action: "heartbeat" });
          if (confirmed.control)
            setAccounts((prev) => {
              const account = prev[id.uid];
              return account &&
                account.control.revision <= confirmed.control.revision
                ? {
                    ...prev,
                    [id.uid]: { ...account, control: confirmed.control },
                  }
                : prev;
            });
          await set(ref(db, `skyNumeracy/students/${id.uid}/presence`), {
            ...presence.current,
            online: true,
            at: serverTimestamp(),
            leaseId: id.leaseId,
          });
        }
        await flush();
      } catch (e) {
        setConnected(false);
        setError((e as Error).message);
        if ((e as { status?: number }).status === 401) await invalid();
      }
    }
    stops.push(
      onValue(ref(db, ".info/connected"), (snap) => {
        nativeConnected.current = snap.val() === true;
        setConnected(false);
        if (nativeConnected.current) {
          if (id.role === "student") {
            // Arm disconnect only after the server has confirmed this lease.
            void onDisconnect(
              ref(db, `skyNumeracy/students/${id.uid}/presence`),
            )
              .set({
                ...presence.current,
                online: false,
                at: serverTimestamp(),
                leaseId: id.leaseId,
              })
              .catch(denied);
            // Clear the live flight feed if the tablet drops off.
            void onDisconnect(ref(db, `skyNumeracy/live/${id.uid}`))
              .remove()
              .catch(() => {});
          }
          void beat();
        }
      }),
    );
    heartbeat = setInterval(() => {
      void beat();
    }, 10000);
    const retry = setInterval(() => {
      if (outbox.current.length) void flush();
    }, 3000);
    const expire = setInterval(() => {
      if (
        id.role === "student" &&
        leaseExpiry &&
        leaseExpiry <= Date.now() + clockOffset.current
      )
        void invalid();
    }, 1000);
    return () => {
      cancelled = true;
      stops.forEach((s) => s());
      clearInterval(heartbeat);
      clearInterval(retry);
      clearInterval(expire);
    };
  }, [identity?.uid, services]);
  function persist() {
    if (identity)
      void cachePut(
        "data:" + identity.uid,
        structuredClone(data.current),
      ).catch(() =>
        setError(
          "Browser caching is unavailable. Keep the connection open while playing.",
        ),
      );
    render((n) => n + 1);
  }
  function save() {
    persist();
    if (!identity) return;
    if (identity.role === "student") {
      const jet =
        data.current.profiles.find((p) => p.id === identity.uid)?.jet ?? 0;
      queue.current = queue.current
        .catch(() => {})
        .then(async () => {
          await request({ action: "jet", jet });
        })
        .catch((e) => setError(e.message));
      return;
    }
    const d = structuredClone(data.current),
      run = async () => {
        for (const p of d.profiles)
          await request({ action: "profile", id: p.id, profile: p });
        await request({ action: "settings", settings: d.settings });
        setError("");
      };
    queue.current = queue.current
      .catch(() => {})
      .then(run)
      .catch((e) => {
        setError(e.message);
      });
  }
  function saveFlight(options: FlightSave = {}) {
    persist();
    if (identity?.role !== "student" || !active.current) return;
    const a = active.current,
      d = data.current;
    const queued = new Set(
      outbox.current.flatMap((o) =>
        ((o.attempts || []) as { id: string }[]).map((a) => a.id),
      ),
    );
    // Existing server attempts are harmless to replay: the API writes each ID once.
    const attempts = d.attempts
      .filter(
        (x) =>
          x.sessionId === a.sessionId &&
          x.level === a.level &&
          !queued.has(x.id),
      )
      .slice(-200);
    outbox.current.push(
      JSON.parse(
        JSON.stringify({
          action: "sync",
          runId: a.runId,
          attempts,
          checkpoint: d.checkpoints[a.key] ?? null,
          completed: !!options.completed,
          lives: options.lives,
          startedAt: options.startedAt,
          endedAt: options.end ? Date.now() : undefined,
        }),
      ),
    );
    void cachePut("outbox:" + identity.uid, outbox.current)
      .then(flush)
      .catch(() => {
        setConnected(false);
        setError(
          "Could not cache your learning record. Please ask your tutor.",
        );
      });
  }
  async function begin(level: Level, practice: boolean) {
    if (!identity || identity.role !== "student" || !connected)
      throw Error(
        "Connect and sign in as a student before entering the cockpit.",
      );
    await flush();
    if (outbox.current.length)
      throw Error(
        "Your last flight is still saving. Please wait for the connection.",
      );
    let session = [...data.current.sessions]
      .reverse()
      .find(
        (s) =>
          s.studentId === identity.uid && !s.endedAt && s.practice === practice,
      );
    if (!session)
      session = {
        id: uid(),
        studentId: identity.uid,
        startedAt: Date.now(),
        duration: practice ? 0 : 45,
        levels: [],
        results: [],
        practice,
        exitScores: {},
      };
    if (!session.levels.includes(level.id)) session.levels.push(level.id);
    const result = await request({ action: "begin", level: level.id, session });
    Object.assign(
      data.current.profiles.find((p) => p.id === identity.uid)!,
      result.profile,
    );
    if (result.settings) Object.assign(data.current.settings, result.settings);
    const i = data.current.sessions.findIndex((s) => s.id === session.id);
    if (i < 0) data.current.sessions.push(result.session);
    else data.current.sessions[i] = result.session;
    active.current = {
      key: `${identity.uid}:${level.id}${practice ? ":practice" : ""}`,
      sessionId: session.id,
      level: level.id,
      runId: result.runId,
    };
    persist();
  }
  async function logout() {
    if (!services) return;
    if (identity?.role === "student") {
      await flush();
      await remove(ref(services.db, `skyNumeracy/live/${identity.uid}`)).catch(
        () => {},
      );
      await request({ action: "logout" }).catch(() => {});
    }
    await signOut(services.auth);
  }
  function publishLive(state: Omit<LiveState, "at"> | null) {
    const l = liveState.current;
    l.pending = state;
    // Called from the game loop with a possibly stale closure: read live connection state.
    if (!services || identity?.role !== "student" || !nativeConnected.current)
      return;
    const write = () => {
      l.timer = undefined;
      const next = l.pending,
        key = JSON.stringify(next);
      if (key === l.sent) return;
      l.sent = key;
      l.last = Date.now();
      const target = ref(services.db, `skyNumeracy/live/${identity.uid}`);
      // The live feed is best-effort: never interrupt flight if it is rejected.
      void (
        next ? set(target, { ...next, at: serverTimestamp() }) : remove(target)
      ).catch(() => {
        l.sent = "";
      });
    };
    if (l.timer) return;
    // Up to ~1 update per second; phase changes and clears go out at once.
    const urgent =
      !state || JSON.parse(l.sent || "null")?.phase !== state.phase;
    const wait = urgent ? 0 : Math.max(0, 900 - (Date.now() - l.last));
    l.timer = setTimeout(write, wait);
  }
  if (!identity || !ready)
    return (
      <Login
        services={services}
        loading={loading || !!identity}
        error={error}
        onError={setError}
      />
    );
  const context: Context = {
    data: data.current,
    legacy,
    identity,
    accounts,
    demo: !!services?.config.emulator,
    connected,
    control: accounts[identity.uid]?.control,
    error,
    save,
    saveFlight,
    begin,
    request,
    logout,
    command: async (id, command) => {
      await request({ action: "control", id, command });
    },
    telemetry: (p) => {
      presence.current = p;
    },
    publishLive,
    live,
    serverNow: () => Date.now() + clockOffset.current,
    sendMessage: async (id, kind, text = "") => {
      await request({ action: "message", id, kind, text });
    },
    acknowledge: (revision) => {
      if (identity.role === "student" && services && connected)
        void set(ref(services.db, `skyNumeracy/students/${identity.uid}/ack`), {
          revision,
          at: serverTimestamp(),
        }).catch(() => {});
    },
  };
  return (
    <CloudContext.Provider value={context}>
      {children}
      {identity.role === "student" && (
        <TutorMessageBanner message={accounts[identity.uid]?.message} />
      )}
    </CloudContext.Provider>
  );
}
/** Shows each new tutor message once. Messages present at sign-in are not replayed. */
function TutorMessageBanner({ message }: { message?: TutorMessage }) {
  const seen = useRef<string | null>(null),
    [shown, setShown] = useState<TutorMessage | null>(null);
  useEffect(() => {
    if (seen.current === null) {
      seen.current = message?.id ?? "";
      return;
    }
    if (!message || message.id === seen.current) return;
    seen.current = message.id;
    setShown(message);
    const t = setTimeout(() => setShown(null), 12000);
    return () => clearTimeout(t);
  }, [message?.id]);
  if (!shown) return null;
  return (
    <div className="tutor-message" role="alert">
      <span className="eyebrow">
        {shown.kind === "life"
          ? "Extra life from your tutor"
          : shown.kind === "shield"
            ? "Shield from your tutor"
            : "Message from your tutor"}
      </span>
      <p>{shown.text}</p>
      <button className="button secondary" onClick={() => setShown(null)}>
        Got it
      </button>
    </div>
  );
}
function Login({
  services,
  loading,
  error,
  onError,
}: {
  services: Awaited<ReturnType<typeof initialise>> | null;
  loading: boolean;
  error: string;
  onError: (s: string) => void;
}) {
  const [tutor, setTutor] = useState(false),
    [username, setUsername] = useState(""),
    [password, setPassword] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <main className="login-page">
      <section className="login-art">
        <span className="eyebrow">SKY NUMERACY · YEAR 5</span>
        <h1>
          Your thinking.
          <br />
          Your wings.
        </h1>
        <p>Find the missing numbers. Take on the sky.</p>
      </section>
      <section className="login-card">
        {services?.config.emulator && (
          <p className="demo-badge">LOCAL DEMO · TEST DATA ONLY</p>
        )}
        <span className="eyebrow">
          {tutor ? "TUTOR ASSIST ACCOUNT" : "PILOT SIGN-IN"}
        </span>
        <h2>
          {loading
            ? "Preparing your cockpit…"
            : tutor
              ? "Welcome, tutor."
              : "Ready for take-off?"}
        </h2>
        <p>
          {tutor
            ? services?.config.emulator
              ? "Use the demo tutor email and the test password printed by the launcher."
              : "Use your existing Tutor Assist email and password."
            : "Your tutor will give you a username and six-digit PIN."}
        </p>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!services || busy) return;
            setBusy(true);
            onError("");
            try {
              if (tutor)
                await signInWithEmailAndPassword(
                  services.auth,
                  username.trim(),
                  password,
                );
              else {
                const result = await post({
                  action: "login",
                  username,
                  pin: password,
                });
                await signInWithCustomToken(services.auth, result.customToken);
              }
              setPassword("");
            } catch (e) {
              onError(
                tutor
                  ? "Could not sign in. Check your Tutor Assist email and password, and that the secure server is configured."
                  : (e as Error).message,
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            {tutor ? "Tutor email" : "Username"}
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              type={tutor ? "email" : "text"}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              required
              maxLength={tutor ? 254 : 24}
            />
          </label>
          <label>
            {tutor ? "Password" : "Six-digit PIN"}
            <input
              type="password"
              value={password}
              onChange={(e) =>
                setPassword(
                  tutor
                    ? e.target.value
                    : e.target.value.replace(/\D/g, "").slice(0, 6),
                )
              }
              inputMode={tutor ? "text" : "numeric"}
              pattern={tutor ? undefined : "[0-9]{6}"}
              autoComplete="current-password"
              required
            />
          </label>
          {error && (
            <p className="kind-message" role="alert">
              {error}
            </p>
          )}
          <button
            className="button primary full"
            disabled={!services || loading || busy}
          >
            {busy || loading
              ? "Connecting…"
              : tutor
                ? "Open tutor console"
                : "Sign in"}
          </button>
        </form>
        <button
          className="text-button"
          onClick={() => {
            setTutor(!tutor);
            setUsername(!tutor ? services?.config.tutorEmail || "" : "");
            setPassword("");
            onError("");
          }}
        >
          {tutor ? "Back to student sign-in" : "Tutor sign-in"}
        </button>
        {!services && !loading && (
          <button
            className="button secondary"
            onClick={() => location.reload()}
          >
            Retry connection
          </button>
        )}
        <p className="muted">
          {services?.config.emulator
            ? "Local demo: keep its Terminal window open."
            : "Internet access is required."}{" "}
          Only your tutor can create an account.
        </p>
      </section>
    </main>
  );
}
