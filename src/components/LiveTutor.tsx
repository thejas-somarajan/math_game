import { useEffect, useState } from "react";
import { useCloud } from "../cloud/Cloud";
import type {
  Control,
  LiveState,
  StudentAccount,
  TutorMessage,
} from "../cloud/types";
import { flyingPresets, type FlyingPreset } from "../game/controller";
import levelData from "../data/levels.json";
import type { Attempt, Level, Profile } from "../types";

const levels = levelData as Level[];
const presetLabel: Record<FlyingPreset, string> = {
  training: "Training",
  standard: "Standard",
  challenge: "Challenge",
  ace: "Ace",
};
const quickNotes = [
  "Great work — keep going!",
  "Take your time and read it carefully.",
  "Try the hint button.",
  "Let’s have a quick chat.",
];
const phaseLabel: Record<string, string> = {
  question: "Answering a question",
  countdown: "Getting ready",
  flight: "Flying",
  paused: "Paused",
  result: "Mission complete",
  ended: "Session ended",
  missions: "Mission map",
};
const seconds = (ms: number) =>
  ms < 60000
    ? `${Math.round(ms / 1000)}s`
    : `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`;

export function LiveTutor() {
  const cloud = useCloud(),
    [busy, setBusy] = useState(""),
    [note, setNote] = useState(""),
    [, tick] = useState(0);
  // Re-evaluate online status and timers every second.
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  async function run(id: string, fn: () => Promise<void>) {
    setBusy(id);
    setNote("");
    try {
      await fn();
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy("");
    }
  }
  function command(id: string, cmd: Control["command"]) {
    if (
      cmd === "end" &&
      !confirm(
        "End this student’s session and hold further play until you allow it? Their flight will be saved.",
      )
    )
      return;
    void run(id, () => cloud.command(id, cmd));
  }
  const entries = Object.entries(cloud.accounts);
  const now = cloud.serverNow();
  return (
    <section className="live-tutor panel">
      <span className="eyebrow">LIVE MISSION CONTROL</span>
      <h2>Your pilots, in real time.</h2>
      <p>
        Flight data updates about once a second. Pauses, difficulty changes and
        boosts reach the tablet immediately and stay in place after a refresh.
      </p>
      <div className="live-grid">
        {entries.map(([id, a]) => (
          <PilotCard
            key={id}
            account={a}
            live={cloud.live[id]}
            attempts={cloud.data.attempts.filter((x) => x.studentId === id)}
            now={now}
            busy={busy === id}
            connected={cloud.connected}
            onCommand={(cmd) => command(id, cmd)}
            onFlying={(flying) =>
              void run(id, () =>
                cloud.request({
                  action: "profile",
                  id,
                  profile: {
                    ...a.profile,
                    difficulty: { ...a.profile.difficulty, flying },
                  },
                }),
              )
            }
            onMessage={(kind, text) =>
              void run(id, () => cloud.sendMessage(id, kind, text))
            }
          />
        ))}
      </div>
      {!entries.length && <p>Create a pilot account below to get started.</p>}
      {note && (
        <p className="kind-message" role="alert">
          {note}
        </p>
      )}
    </section>
  );
}

function PilotCard({
  account: a,
  live,
  attempts,
  now,
  busy,
  connected,
  onCommand,
  onFlying,
  onMessage,
}: {
  account: StudentAccount;
  live?: LiveState;
  attempts: Attempt[];
  now: number;
  busy: boolean;
  connected: boolean;
  onCommand: (cmd: Control["command"]) => void;
  onFlying: (f: FlyingPreset) => void;
  onMessage: (kind: TutorMessage["kind"], text?: string) => void;
}) {
  const [text, setText] = useState("");
  const p = a.presence,
    online = !!p?.online && now - p.at < 30000;
  // Live data older than 15 s (e.g. tablet asleep) is shown as stale.
  const fresh = online && !!live && now - live.at < 15000;
  const pending = a.control.revision > (a.ack?.revision ?? -1);
  const first = attempts.filter((x) => x.first).slice(-20);
  const accuracy = first.length
    ? Math.round((first.filter((x) => x.correct).length / first.length) * 100) +
      "%"
    : "—";
  const recent = [...attempts]
    .sort((x, y) => y.timestamp - x.timestamp)
    .slice(0, 5);
  const level = levels.find((l) => l.id === (live?.level || p?.level));
  const thinking = fresh && live!.question ? live!.thinkingMs : 0;
  const struggling =
    fresh && !!live!.question && (live!.tries >= 2 || thinking >= 90000);
  const lowLives = fresh && live!.level > 0 && live!.lives <= 1;
  const disabled = !connected || busy || !a.enabled;
  const flying = (a.profile.difficulty.flying ?? "challenge") as FlyingPreset;
  const state = !a.control.playAllowed
    ? "Play ended"
    : a.control.paused
      ? "Tutor pause"
      : fresh
        ? phaseLabel[live!.phase] || live!.phase
        : phaseLabel[p?.phase || ""] || p?.phase || "Waiting";
  return (
    <article
      className={
        "live-card" + (struggling || lowLives ? " live-card-alert" : "")
      }
      aria-label={`Live status for ${a.profile.name}`}
    >
      <div className="live-card-heading">
        <strong>{a.profile.name}</strong>
        <span className={online ? "status-online" : "muted"}>
          {!a.enabled ? "Disabled" : online ? "● Connected" : "Offline"}
        </span>
      </div>
      <p className="muted">
        @{a.username} ·{" "}
        {level
          ? `Mission ${level.id} · ${level.name}${fresh && live!.practice ? " · practice" : ""}`
          : "Mission map"}
      </p>
      {(struggling || lowLives) && (
        <p className="live-alert" role="status">
          {struggling
            ? live!.tries >= 2
              ? `Stuck: ${live!.tries} wrong tries on this question.`
              : `Thinking for ${seconds(thinking)} on this question.`
            : "Down to the last life."}
        </p>
      )}
      {fresh && live!.level > 0 && (
        <div className="live-flight">
          <div className="live-bar-label">
            <span>
              {live!.boss
                ? "Boss battle"
                : `Sector ${Math.min(live!.segments, live!.segment + 1)} of ${live!.segments}`}
            </span>
            <span>
              {presetLabel[live!.flying as FlyingPreset] || live!.flying}
            </span>
          </div>
          {live!.boss ? (
            <div className="live-bar boss" title="Boss health">
              <i
                style={{
                  width: `${live!.bossMax ? (live!.bossHp / live!.bossMax) * 100 : 0}%`,
                }}
              />
            </div>
          ) : (
            <div className="live-bar" title="Mission progress">
              <i style={{ width: `${live!.progress * 100}%` }} />
            </div>
          )}
          {live!.question && (
            <div className="live-question">
              <small>Current question</small>
              <b>{live!.question}</b>
              <span>
                {live!.tries
                  ? `${live!.tries} wrong ${live!.tries === 1 ? "try" : "tries"}`
                  : "No wrong tries yet"}{" "}
                · {seconds(thinking)}
              </span>
            </div>
          )}
        </div>
      )}
      <div className="live-metrics">
        <span>
          State <b>{state}</b>
        </span>
        <span>
          Score <b>{(fresh ? live!.score : p?.score || 0).toLocaleString()}</b>
        </span>
        <span>
          Lives{" "}
          <b>
            {fresh
              ? "♥".repeat(live!.lives) + (live!.shield ? " 🛡" : "")
              : (p?.lives ?? "—")}
          </b>
        </span>
        <span>
          Ammo{" "}
          <b>
            {fresh ? `${live!.ammo} / ${live!.capacity}` : (p?.ammo ?? "—")}
          </b>
        </span>
        <span>
          Hits taken <b>{fresh ? live!.hits : "—"}</b>
        </span>
        <span>
          Recent accuracy <b>{accuracy}</b>
        </span>
      </div>
      {recent.length > 0 && (
        <details className="live-answers" open>
          <summary>Latest answers</summary>
          <ul>
            {recent.map((r) => (
              <li key={r.id} className={r.correct ? "good" : "bad"}>
                <span>{r.correct ? "✓" : "✗"}</span>
                <code>{r.equation}</code>
                <span>
                  {r.correct ? "" : `said ${r.given} · `}
                  {seconds(r.timeMs)}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="button-row">
        {(["pause", "resume", "end", "allow"] as const).map((cmd) => (
          <button
            className={"button " + (cmd === "pause" ? "primary" : "secondary")}
            key={cmd}
            disabled={disabled}
            onClick={() => onCommand(cmd)}
          >
            {
              {
                pause: "Pause",
                resume: "Resume",
                end: "End session",
                allow: "Allow play",
              }[cmd]
            }
          </button>
        ))}
      </div>
      <label className="live-field">
        Flying difficulty (applies now)
        <select
          value={flying}
          disabled={disabled}
          onChange={(e) => onFlying(e.target.value as FlyingPreset)}
        >
          {flyingPresets.map((f) => (
            <option key={f} value={f}>
              {presetLabel[f]}
            </option>
          ))}
        </select>
      </label>
      <div className="button-row">
        <button
          className="button secondary"
          disabled={disabled || !online}
          onClick={() => onMessage("life")}
          title="Restore one life (up to three)"
        >
          + Extra life
        </button>
        <button
          className="button secondary"
          disabled={disabled || !online}
          onClick={() => onMessage("shield")}
          title="Ten seconds of protection"
        >
          Shield 10s
        </button>
      </div>
      <form
        className="live-message"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          onMessage("note", text);
          setText("");
        }}
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={140}
          placeholder={`Message ${a.profile.name}…`}
          aria-label={`Message to ${a.profile.name}`}
          disabled={disabled}
        />
        <button className="button primary" disabled={disabled || !text.trim()}>
          Send
        </button>
      </form>
      <div className="live-quick">
        {quickNotes.map((q) => (
          <button
            key={q}
            className="chip-button"
            disabled={disabled}
            onClick={() => onMessage("note", q)}
          >
            {q}
          </button>
        ))}
      </div>
      <small role="status">
        {pending
          ? `Pending · command ${a.control.revision}${online ? "" : " · applies when the pilot reconnects"}`
          : `Applied · command ${a.control.revision}`}
        {a.message &&
          ` · Last sent: “${a.message.text}” at ${new Date(a.message.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`}
      </small>
    </article>
  );
}
export function AccountTools({
  profile,
  onSelect,
}: {
  profile?: Profile;
  onSelect: (id: string) => void;
}) {
  const cloud = useCloud(),
    [name, setName] = useState(""),
    [username, setUsername] = useState(""),
    [pin, setPin] = useState(""),
    [reset, setReset] = useState(""),
    [busy, setBusy] = useState(false),
    [note, setNote] = useState(""),
    [sourceId, setSourceId] = useState("");
  const a = profile ? cloud.accounts[profile.id] : undefined;
  async function run(fn: () => Promise<void>, message: string) {
    setBusy(true);
    setNote("");
    try {
      await fn();
      setNote(message);
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="panel">
        <h2>Create a student login</h2>
        <p>
          Give the student their username and PIN. Students cannot register
          themselves.
        </p>
        <form
          className="account-form"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const r = await cloud.request({
                action: "create",
                name,
                username,
                pin,
              });
              onSelect(r.id);
              setName("");
              setUsername("");
              setPin("");
            }, "Student account created. Share their username and PIN privately.");
          }}
        >
          <label>
            Nickname
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={24}
              required
            />
          </label>
          <label>
            Username
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value.toLowerCase())}
              autoCapitalize="none"
              autoComplete="off"
              pattern="[a-z0-9_-]{3,24}"
              title="3–24 letters, digits, underscores or hyphens"
              required
            />
          </label>
          <label>
            Six-digit PIN
            <input
              type="password"
              value={pin}
              onChange={(e) =>
                setPin(e.target.value.replace(/\D/g, "").slice(0, 6))
              }
              inputMode="numeric"
              pattern="[0-9]{6}"
              autoComplete="new-password"
              required
            />
          </label>
          <button
            className="button primary"
            disabled={busy || !cloud.connected}
          >
            Create account
          </button>
        </form>
      </div>
      {a && profile && (
        <div className="panel">
          <h2>Access for {profile.name}</h2>
          <p>
            Username: <strong>{a.username}</strong> ·{" "}
            {a.enabled ? "Account enabled" : "Account disabled"}
          </p>
          <form
            className="field-row"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await cloud.request({
                  action: "resetPin",
                  id: profile.id,
                  pin: reset,
                });
                setReset("");
              }, "PIN reset. Existing student sessions have been signed out.");
            }}
          >
            <label>
              New six-digit PIN
              <input
                type="password"
                value={reset}
                onChange={(e) =>
                  setReset(e.target.value.replace(/\D/g, "").slice(0, 6))
                }
                inputMode="numeric"
                pattern="[0-9]{6}"
                autoComplete="new-password"
                required
              />
            </label>
            <button className="button secondary" disabled={busy}>
              Reset PIN
            </button>
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={() =>
                void run(
                  async () => {
                    await cloud.request({
                      action: "access",
                      id: profile.id,
                      enabled: !a.enabled,
                    });
                  },
                  a.enabled
                    ? "Account disabled and sessions revoked."
                    : "Account enabled.",
                )
              }
            >
              {a.enabled ? "Disable account" : "Enable account"}
            </button>
            <button
              type="button"
              className="button danger-button"
              disabled={busy}
              onClick={() => {
                if (
                  confirm(
                    `Permanently delete ${profile.name}’s account, attempts, reports and saved flights? This cannot be undone.`,
                  )
                )
                  void run(async () => {
                    await cloud.request({ action: "delete", id: profile.id });
                  }, "Student and associated cloud records deleted.");
              }}
            >
              Delete student
            </button>
          </form>
        </div>
      )}
      {cloud.legacy?.profiles.length ? (
        <div className="panel">
          <h2>Import an existing local pilot</h2>
          <p>
            Map a local profile to the selected, newly created account. Your
            original browser records stay intact. Import before the account
            starts playing.
          </p>
          <div className="field-row">
            <label>
              Local profile
              <select
                value={sourceId}
                onChange={(e) => setSourceId(e.target.value)}
              >
                <option value="">Choose local pilot</option>
                {cloud.legacy.profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="button secondary"
              disabled={!a || !sourceId || busy}
              onClick={() =>
                void run(async () => {
                  await cloud.request({
                    action: "import",
                    id: profile!.id,
                    sourceId,
                    data: {
                      profiles: cloud.legacy!.profiles.filter(
                        (p) => p.id === sourceId,
                      ),
                      attempts: cloud.legacy!.attempts.filter(
                        (a) => a.studentId === sourceId,
                      ),
                      sessions: cloud.legacy!.sessions.filter(
                        (s) => s.studentId === sourceId,
                      ),
                      checkpoints: Object.fromEntries(
                        Object.entries(cloud.legacy!.checkpoints).filter(
                          ([key]) => key.startsWith(sourceId + ":"),
                        ),
                      ),
                    },
                  });
                }, "Local progress imported. Original local records retained.")
              }
            >
              Import into {profile?.name || "selected account"}
            </button>
          </div>
        </div>
      ) : null}
      {note && (
        <p className="kind-message" role="status">
          {note}
        </p>
      )}
    </>
  );
}
