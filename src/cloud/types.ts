import {
  defaultDifficulty,
  type AppData,
  type Profile,
  type Session,
} from "../types.js";

export type Control = {
  revision: number;
  paused: boolean;
  playAllowed: boolean;
  updatedAt: number;
  command: "pause" | "resume" | "end" | "allow";
};
export type Presence = {
  online: boolean;
  at: number;
  level: number;
  phase: string;
  score: number;
  lives: number;
  ammo: number;
  boss: boolean;
  leaseId: string;
};
/** Second-by-second flight state, written by the student to skyNumeracy/live/$uid. */
export type LiveState = {
  at: number;
  level: number;
  phase: string;
  practice: boolean;
  flying: string;
  score: number;
  lives: number;
  ammo: number;
  capacity: number;
  shield: boolean;
  bombs: number;
  segment: number;
  segments: number;
  progress: number;
  boss: boolean;
  bossHp: number;
  bossMax: number;
  question: string;
  tries: number;
  thinkingMs: number;
  hits: number;
  auto: boolean;
};
export const messageKinds = ["note", "life", "shield"] as const;
export type TutorMessage = {
  id: string;
  kind: (typeof messageKinds)[number];
  text: string;
  at: number;
};
export type StudentAccount = {
  ownerUid: string;
  username: string;
  enabled: boolean;
  authVersion: number;
  profile: Profile;
  control: Control;
  ack?: { revision: number; at: number };
  presence?: Presence;
  message?: TutorMessage;
};
export type Learning = {
  attempts?: Record<string, AppData["attempts"][number]>;
  sessions?: Record<string, AppData["sessions"][number]>;
  checkpoints?: AppData["checkpoints"];
};
export const initialControl = (): Control => ({
  revision: 0,
  paused: false,
  playAllowed: true,
  updatedAt: Date.now(),
  command: "allow",
});
export const normaliseUsername = (s: string) => s.trim().toLowerCase();
export const validUsername = (s: string) => /^[a-z0-9_-]{3,24}$/.test(s);
// Realtime Database omits empty arrays and objects. Restore the application's shape at its boundary.
export const hydrateProfile = (p: Profile): Profile => ({
  ...p,
  assigned: p.assigned || [],
  locks: Object.fromEntries(
    Object.entries(p.locks || {}).filter(
      ([key, v]) => +key >= 1 && +key <= 15 && typeof v === "boolean",
    ),
  ),
  stars: Object.fromEntries(
    Object.entries(p.stars || {}).filter(
      ([key, v]) => +key >= 1 && +key <= 15 && [1, 2, 3].includes(v),
    ),
  ),
  difficulty: {
    ...defaultDifficulty,
    ...p.difficulty,
    flying: p.difficulty?.flying ?? "challenge",
  },
});
export const hydrateAccount = (a: StudentAccount): StudentAccount => ({
  ...a,
  profile: hydrateProfile(a.profile),
});
export const hydrateSession = (s: Session): Session => ({
  ...s,
  levels: s.levels || [],
  results: s.results || [],
  exitScores: Object.fromEntries(
    Object.entries(s.exitScores || {}).filter(
      ([key, v]) =>
        +key >= 1 && +key <= 3 && typeof v === "number" && v >= 0 && v <= 3,
    ),
  ),
});
