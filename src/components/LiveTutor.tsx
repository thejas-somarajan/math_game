import { useState } from "react";
import { useCloud } from "../cloud/Cloud";
import type { Control } from "../cloud/types";
import type { Profile } from "../types";

export function LiveTutor() {
  const cloud = useCloud(),
    [busy, setBusy] = useState(""),
    [note, setNote] = useState("");
  async function command(id: string, cmd: Control["command"]) {
    if (
      cmd === "end" &&
      !confirm(
        "End this student’s session and hold further play until you allow it? Their flight will be saved.",
      )
    )
      return;
    setBusy(id);
    setNote("");
    try {
      await cloud.command(id, cmd);
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy("");
    }
  }
  return (
    <section className="live-tutor panel">
      <span className="eyebrow">LIVE MISSION CONTROL</span>
      <h2>Your pilots, in real time.</h2>
      <p>
        Students can start assigned missions. Your pause stays in place until
        you release it, including after a refresh.
      </p>
      <div className="live-grid">
        {Object.entries(cloud.accounts).map(([id, a]) => {
          const p = a.presence,
            online = !!p?.online && Date.now() - p.at < 30000;
          const pending = a.control.revision > (a.ack?.revision ?? -1);
          const first = cloud.data.attempts
            .filter((x) => x.studentId === id && x.first)
            .slice(-20);
          const accuracy = first.length
            ? Math.round(
                (first.filter((x) => x.correct).length / first.length) * 100,
              ) + "%"
            : "—";
          return (
            <article className="live-card" key={id}>
              <div className="live-card-heading">
                <strong>{a.profile.name}</strong>
                <span className={online ? "status-online" : "muted"}>
                  {!a.enabled ? "Disabled" : online ? "Connected" : "Offline"}
                </span>
              </div>
              <p className="muted">
                @{a.username} ·{" "}
                {p?.level
                  ? `Mission ${p.level}${p.boss ? " · Boss" : ""}`
                  : "Mission map"}
              </p>
              <div className="live-metrics">
                <span>
                  State{" "}
                  <b>
                    {!a.control.playAllowed
                      ? "Play ended"
                      : a.control.paused
                        ? "Tutor pause"
                        : p?.phase || "Waiting"}
                  </b>
                </span>
                <span>
                  Score <b>{p?.score || 0}</b>
                </span>
                <span>
                  Lives <b>{p?.lives ?? "—"}</b>
                </span>
                <span>
                  Ammo <b>{p?.ammo ?? "—"}</b>
                </span>
                <span>
                  Recent accuracy <b>{accuracy}</b>
                </span>
              </div>
              <div className="button-row">
                {(["pause", "resume", "end", "allow"] as const).map((cmd) => (
                  <button
                    className={
                      "button " + (cmd === "pause" ? "primary" : "secondary")
                    }
                    key={cmd}
                    disabled={!cloud.connected || busy === id || !a.enabled}
                    onClick={() => void command(id, cmd)}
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
              <small role="status">
                {pending
                  ? `Pending · command ${a.control.revision}${online ? "" : " · applies when the pilot reconnects"}`
                  : `Applied · command ${a.control.revision}`}
              </small>
            </article>
          );
        })}
      </div>
      {!Object.keys(cloud.accounts).length && (
        <p>Create a pilot account below to get started.</p>
      )}
      {note && (
        <p className="kind-message" role="alert">
          {note}
        </p>
      )}
    </section>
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
