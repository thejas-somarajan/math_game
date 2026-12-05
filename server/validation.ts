import {
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import {
  display,
  evaluate,
  templates,
  type Expr,
  type Template,
} from "../src/math/engine.js";
import {
  defaultDifficulty,
  newProfile,
  type Attempt,
  type Profile,
} from "../src/types.js";

export function pinHash(pin: string, salt = randomBytes(24).toString("hex")) {
  return { salt, hash: scryptSync(pin, salt, 32).toString("hex") };
}
export function matchesPin(pin: string, salt: string, hash: string) {
  const actual = Buffer.from(pinHash(pin, salt).hash, "hex"),
    expected = Buffer.from(hash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
export const keyHash = (s: string) =>
  createHash("sha256").update(s).digest("hex");
export function cleanProfile(raw: Profile, id: string, old?: Profile): Profile {
  if (!raw || typeof raw.name !== "string" || !raw.name.trim())
    throw Error("Enter a student nickname.");
  const d = { ...defaultDifficulty, ...raw.difficulty };
  if (
    ![20, 50, 100, 200].includes(d.cap) ||
    ![0.5, 1, 1.5, 2].includes(d.ammo) ||
    typeof d.decimals !== "boolean" ||
    typeof d.choices !== "boolean"
  )
    throw Error("Invalid maths settings.");
  if (!["training", "standard", "challenge", "ace"].includes(d.flying ?? "challenge"))
    throw Error("Invalid flying difficulty.");
  const assigned = [...new Set(raw.assigned || [])].filter(
    (x) => Number.isInteger(x) && x >= 1 && x <= 15,
  );
  const locks = Object.fromEntries(
    Object.entries(raw.locks || {}).filter(
      ([k, v]) => +k >= 1 && +k <= 15 && typeof v === "boolean",
    ),
  );
  return {
    ...newProfile(raw.name),
    id,
    name: raw.name.trim().slice(0, 24),
    assigned,
    locks,
    stars: old?.stars || {},
    difficulty: { ...d, flying: d.flying ?? "challenge" },
    autoProgress: !!raw.autoProgress,
    jet: Math.max(0, Math.min(2, Math.round(raw.jet || 0))),
  };
}
function expression(e: unknown, depth = 0): e is Expr {
  return (
    depth <= 4 &&
    (e === "?" ||
      (typeof e === "number" && Number.isFinite(e) && e >= 0 && e <= 40000) ||
      (Array.isArray(e) &&
        e.length === 3 &&
        ["+", "−", "×", "÷"].includes(e[0]) &&
        expression(e[1], depth + 1) &&
        expression(e[2], depth + 1)))
  );
}
function shape(e: Expr): string {
  return e === "?"
    ? "?"
    : typeof e === "number"
      ? "n"
      : `(${e[0]} ${shape(e[1])} ${shape(e[2])})`;
}
function expectedShape(t: Template) {
  let left = "",
    right = "n";
  const v = t.variant;
  switch (t.kind) {
    case "addend":
    case "decimal":
      left = v % 2 ? "(+ n ?)" : "(+ ? n)";
      break;
    case "subtrahend":
      left = "(− n ?)";
      break;
    case "minuend":
      left = "(− ? n)";
      break;
    case "balance":
      left = "(+ n n)";
      right = v % 2 ? "(+ n ?)" : "(+ ? n)";
      break;
    case "factor":
      left = v % 2 ? "(× ? n)" : "(× n ?)";
      break;
    case "dividend":
    case "ribbon":
      left = "(÷ ? n)";
      break;
    case "divisor":
      left = "(÷ n ?)";
      break;
    case "equivalent":
      left = v % 2 ? "(× n ?)" : "(× n n)";
      right = v % 2 ? "(÷ n n)" : "(÷ n ?)";
      break;
    case "story":
      left = "(× ? n)";
      break;
    case "change":
      left = v % 2 ? "(+ n ?)" : "(+ ? n)";
      break;
    case "machine":
      left = v % 2 ? "(− (× ? n) n)" : "(+ (× ? n) n)";
      break;
  }
  if (
    v >= 2 &&
    [
      "addend",
      "subtrahend",
      "minuend",
      "decimal",
      "balance",
      "factor",
      "dividend",
      "divisor",
      "equivalent",
    ].includes(t.kind)
  )
    [left, right] = [right, left];
  return left + "=" + right;
}
export function validateAttempt(
  a: Attempt,
  p: Profile,
  sessionId: string,
): Attempt {
  const t = templates.find((t) => t.id === a.templateId),
    proof = a.proof;
  if (
    !t ||
    !proof ||
    !expression(proof.left) ||
    !expression(proof.right) ||
    !t.levels.some((l) => p.assigned.includes(l) && !p.locks[l]) ||
    !p.assigned.includes(a.level) ||
    p.locks[a.level] ||
    (!p.difficulty.decimals && t.answer_type === "decimal")
  )
    throw Error("Question is outside the assigned content.");
  if (shape(proof.left) + "=" + shape(proof.right) !== expectedShape(t))
    throw Error("Question does not match its template.");
  const values: number[] = [];
  const collect = (e: Expr) => {
    if (typeof e === "number") values.push(e);
    else if (Array.isArray(e)) {
      collect(e[1]);
      collect(e[2]);
    }
  };
  collect(proof.left);
  collect(proof.right);
  if (
    !Number.isFinite(a.answer) ||
    !Number.isFinite(a.given) ||
    a.answer < 0 ||
    a.answer > p.difficulty.cap ||
    values.some(
      (v) =>
        v > p.difficulty.cap || Math.abs(v * 10 - Math.round(v * 10)) > 1e-7,
    ) ||
    Math.abs(a.answer * 10 - Math.round(a.answer * 10)) > 1e-7 ||
    Math.abs(evaluate(proof.left, a.answer) - evaluate(proof.right, a.answer)) >
      1e-7
  )
    throw Error("Invalid question arithmetic.");
  const correct = Math.abs(a.given - a.answer) < 1e-8;
  return {
    ...a,
    studentId: p.id,
    sessionId,
    skill: t.skill,
    equation: `${display(proof.left)} = ${display(proof.right)}`,
    params: values,
    correct,
    trap: correct ? "" : t.trap,
    scaffold: correct ? "" : t.scaffold,
    first: !!a.first,
    timeMs: Math.max(0, Math.min(86400000, +a.timeMs || 0)),
    timestamp: Math.min(Date.now(), +a.timestamp || Date.now()),
    proof: { ...proof, prompt: String(proof.prompt).slice(0, 300) },
  };
}
