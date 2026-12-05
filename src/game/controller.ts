import {
  Generator,
  bossPool,
  templates,
  type Question,
  type Template,
} from "../math/engine.js";
import type { Difficulty, Level } from "../types.js";
export type Entity = {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  kind: number;
  hp: number;
  age: number;
};
export type World = {
  tick: number;
  score: number;
  lives: number;
  ammo: number;
  x: number;
  y: number;
  wave: number;
  segment: number;
  entities: Entity[];
  bullets: Entity[];
  enemyBullets: Entity[];
  pickups: Entity[];
  effects: Entity[];
  invincible: number;
  shield: number;
  spread: number;
  bombs: number;
  nextId: number;
  bossHp: number;
  bossMaxHp: number;
  bossTime: number;
  bossTicket: number;
  bossActive: boolean;
  escort: number;
};
export type Snapshot = {
  version: 1 | 2 | 3;
  width?: number;
  difficulty?: Difficulty;
  timelineDuration?: number;
  levelId: number;
  world: World;
  templateId?: string;
  lastQuestions?: [string, string][];
};
export type Phase = "question" | "countdown" | "flight" | "paused" | "result";
export type PauseReason = "student" | "tutor" | "network" | "hidden" | "access";
export type FlyingPreset = "training" | "standard" | "challenge" | "ace";
// speed: projectile speed; interval: attack/wave spacing; health: boss HP;
// extra: additional enemies per wave; armour: extra enemy hits;
// drift: enemy movement speed; drop: one pickup per N kills;
// recovery: invincibility frames after a hit; rage: boss fires faster below half HP.
export const flyingSettings: Record<
  FlyingPreset,
  {
    speed: number;
    interval: number;
    health: number;
    extra: number;
    armour: number;
    drift: number;
    drop: number;
    recovery: number;
    rage: number;
  }
> = {
  training: {
    speed: 0.8,
    interval: 1.25,
    health: 0.75,
    extra: 0,
    armour: 0,
    drift: 1,
    drop: 4,
    recovery: 120,
    rage: 1,
  },
  standard: {
    speed: 1,
    interval: 1,
    health: 1,
    extra: 0,
    armour: 0,
    drift: 1.1,
    drop: 4,
    recovery: 120,
    rage: 0.85,
  },
  challenge: {
    speed: 1.4,
    interval: 0.7,
    health: 1.6,
    extra: 1,
    armour: 0,
    drift: 1.3,
    drop: 5,
    recovery: 90,
    rage: 0.7,
  },
  ace: {
    speed: 1.65,
    interval: 0.55,
    health: 2.1,
    extra: 2,
    armour: 1,
    drift: 1.5,
    drop: 7,
    recovery: 70,
    rage: 0.6,
  },
};
export const flyingPresets = Object.keys(flyingSettings) as FlyingPreset[];
export type GameHooks = {
  change: () => void;
  checkpoint: (s: Snapshot) => void;
  finish: () => void;
  sound: (s: string) => void;
};
export class Controller {
  width = 480;
  readonly height = 720;
  pauses = new Set<PauseReason>();
  private pausedAt = 0;
  w: World;
  checkpoint?: Snapshot;
  phase: Phase = "question";
  question!: Question;
  questionStart = Date.now();
  wrong = 0;
  countdown = 0;
  input = { left: false, right: false, up: false, down: false, fire: false };
  auto = true;
  generator = new Generator();
  failures: Record<string, number> = {};
  practice = false;
  stopped = false;
  resumePhase: Phase = "flight";
  /** Hits taken this flight (for the tutor's live view; not part of the saved world). */
  hits = 0;
  constructor(
    public level: Level,
    public difficulty: Difficulty,
    public assigned: number[],
    public hooks: GameHooks,
    saved?: Snapshot,
    practice = false,
  ) {
    this.difficulty = structuredClone(
      saved?.version === 3 && saved.difficulty ? saved.difficulty : difficulty,
    );
    this.assigned = [...assigned];
    this.width = saved?.version === 3 ? (saved.width ?? 480) : 480;
    this.practice = practice;
    this.w = {
      tick: 0,
      score: 0,
      lives: 3,
      ammo: 0,
      x: 240,
      y: 600,
      wave: 0,
      segment: 0,
      entities: [],
      bullets: [],
      enemyBullets: [],
      pickups: [],
      effects: [],
      invincible: 0,
      shield: 0,
      spread: 0,
      bombs: 0,
      nextId: 1,
      bossHp: Math.round(level.bossConfig.health * this.flying.health),
      bossMaxHp: Math.round(level.bossConfig.health * this.flying.health),
      bossTime: 0,
      bossTicket: 0,
      bossActive: false,
      escort: 0,
    };
    if (
      saved &&
      [1, 2, 3].includes(saved.version) &&
      saved.levelId === level.id
    ) {
      this.w = { ...this.w, ...structuredClone(saved.world) };
      // Preserve old flights and learning history when shortening the timeline.
      const oldDuration = saved.timelineDuration ?? 240;
      if (oldDuration !== level.duration) {
        this.w.tick = this.w.bossActive
          ? level.duration * 60 + this.w.bossTime
          : Math.min(
              level.duration * 60,
              Math.round((this.w.tick * level.duration) / oldDuration),
            );
        this.w.segment = level.segments.filter(
          (s) => this.w.tick >= s * 60,
        ).length;
      }
      const oldMaxHp = saved.world.bossMaxHp ?? 90;
      this.w.bossMaxHp = Math.round(
        level.bossConfig.health * this.flying.health,
      );
      this.w.bossHp = this.w.bossActive
        ? Math.max(
            1,
            Math.min(
              this.w.bossMaxHp,
              Math.round((this.w.bossHp / oldMaxHp) * this.w.bossMaxHp),
            ),
          )
        : this.w.bossMaxHp;
      this.generator.last = new Map(saved.lastQuestions ?? []);
    }
    this.w.ammo = 0;
    this.gate(templates.find((t) => t.id === saved?.templateId));
  }
  get capacity() {
    return Math.round(this.level.ammoCapacity * this.difficulty.ammo);
  }
  get flying() {
    return flyingSettings[this.difficulty.flying ?? "standard"];
  }
  /** Tutor changed flying difficulty mid-flight: keep boss damage proportional. */
  setFlying(preset: FlyingPreset) {
    if (!flyingSettings[preset] || this.difficulty.flying === preset) return;
    const ratio = this.w.bossMaxHp ? this.w.bossHp / this.w.bossMaxHp : 1;
    this.difficulty.flying = preset;
    this.w.bossMaxHp = Math.round(
      this.level.bossConfig.health * this.flying.health,
    );
    this.w.bossHp = Math.max(1, Math.round(this.w.bossMaxHp * ratio));
    if (this.checkpoint) {
      this.checkpoint.difficulty = structuredClone(this.difficulty);
      const cw = this.checkpoint.world;
      const cr = cw.bossMaxHp ? cw.bossHp / cw.bossMaxHp : 1;
      cw.bossMaxHp = this.w.bossMaxHp;
      cw.bossHp = Math.max(1, Math.round(cw.bossMaxHp * cr));
    }
    this.hooks.change();
  }
  /** Tutor boost: restore a life (max 3) or grant a temporary shield. */
  boost(kind: "life" | "shield") {
    if (kind === "life") this.w.lives = Math.min(3, this.w.lives + 1);
    else this.w.shield = Math.max(this.w.shield, 600);
    this.hooks.change();
  }
  get progress() {
    const total = this.level.duration * 60;
    return this.w.bossActive
      ? 1
      : Math.max(0, Math.min(1, this.w.tick / total));
  }
  resize(width: number) {
    width = Math.max(260, Math.min(2400, Math.round(width)));
    if (width === this.width) return;
    const ratio = width / this.width;
    const rebase = (w: World) => {
      w.x = Math.max(22, Math.min(width - 22, w.x * ratio));
      for (const arr of [
        w.entities,
        w.bullets,
        w.enemyBullets,
        w.pickups,
        w.effects,
      ])
        for (const e of arr) {
          e.x *= ratio;
          e.vx *= ratio;
        }
    };
    rebase(this.w);
    if (this.checkpoint) {
      rebase(this.checkpoint.world);
      this.checkpoint.width = width;
    }
    this.width = width;
    this.input = {
      left: false,
      right: false,
      up: false,
      down: false,
      fire: false,
    };
  }
  get enraged() {
    return this.w.bossActive && this.w.bossHp <= this.w.bossMaxHp / 2;
  }
  get bossInterval() {
    return Math.max(
      18,
      Math.round(
        this.level.bossConfig.fireInterval *
          this.flying.interval *
          (this.enraged ? this.flying.rage : 1),
      ),
    );
  }
  get bossX() {
    return (
      this.width / 2 +
      Math.sin(this.w.bossTime / this.level.bossConfig.movePeriod) *
        Math.min(this.level.bossConfig.moveAmplitude, this.width / 2 - 95)
    );
  }
  snapshot(): Snapshot {
    return {
      version: 3,
      width: this.width,
      difficulty: structuredClone(this.difficulty),
      timelineDuration: this.level.duration,
      levelId: this.level.id,
      world: structuredClone(this.w),
      templateId: this.question?.template.id,
      lastQuestions: [...this.generator.last.entries()],
    };
  }
  gate(template?: Template) {
    this.w.ammo = 0;
    this.phase = "question";
    this.wrong = 0;
    this.nextQuestion(template);
    this.checkpoint = this.snapshot();
    this.hooks.checkpoint(this.checkpoint);
  }
  nextQuestion(template?: Template) {
    const pool = this.w.bossActive
      ? bossPool(
          this.generator,
          this.assigned,
          this.difficulty,
          this.w.bossTicket,
        )
      : undefined;
    const t =
      template ??
      this.generator.select(
        this.level.id,
        this.difficulty,
        this.failures,
        pool,
      );
    this.question = this.generator.generate(t, this.difficulty);
    this.questionStart = Date.now();
    this.hooks.change();
  }
  submit(value: number) {
    if (this.phase !== "question") return false;
    const good = Math.abs(value - this.question.answer) < 1e-8;
    if (!good) {
      this.wrong++;
      this.failures[this.question.template.skill] =
        (this.failures[this.question.template.skill] || 0) + 1;
      return false;
    }
    this.hooks.sound("correct");
    this.w.ammo = this.capacity;
    if (this.w.bossActive && this.w.bossTicket < 3) this.w.bossTicket++;
    this.phase = "countdown";
    this.countdown = 120;
    this.hooks.change();
    return true;
  }
  nextVariant() {
    this.nextQuestion(this.question.template);
  }
  pause(reason: PauseReason = "student") {
    this.pauses.add(reason);
    this.input = {
      left: false,
      right: false,
      up: false,
      down: false,
      fire: false,
    };
    if (["flight", "question", "countdown"].includes(this.phase)) {
      this.resumePhase = this.phase;
      this.pausedAt = Date.now();
      this.phase = "paused";
      this.hooks.change();
    }
  }
  resume(reason: PauseReason = "student") {
    this.pauses.delete(reason);
    if (this.phase === "paused" && !this.pauses.size && !this.stopped) {
      if (this.resumePhase === "question")
        this.questionStart += Date.now() - this.pausedAt;
      this.phase = this.resumePhase === "question" ? "question" : "countdown";
      this.countdown = 120;
      this.hooks.change();
    }
  }
  move(x: number, y: number) {
    if (this.phase === "flight") {
      this.w.x = Math.max(22, Math.min(this.width - 22, x));
      this.w.y = Math.max(50, Math.min(680, y));
    }
  }
  entity(
    x: number,
    y: number,
    vx: number,
    vy: number,
    kind = 0,
    hp = 1,
  ): Entity {
    return { id: this.w.nextId++, x, y, vx, vy, kind, hp, age: 0 };
  }
  damage() {
    if (this.w.invincible > 0 || this.w.shield > 0) return;
    this.hits++;
    this.w.lives--;
    this.hooks.sound("hit");
    if (this.w.lives <= 0) {
      if (this.checkpoint) this.w = structuredClone(this.checkpoint.world);
      this.w.lives = 3;
      this.w.ammo = 0;
      this.gate(templates.find((t) => t.id === this.checkpoint?.templateId));
    } else {
      this.w.x = this.width / 2;
      this.w.y = 600;
      this.w.invincible = this.flying.recovery;
    }
    this.hooks.change();
  }
  bomb() {
    if (this.phase === "flight" && this.w.bombs > 0) {
      this.w.bombs--;
      for (const e of this.w.entities)
        this.w.effects.push(this.entity(e.x, e.y, 0, 0, 1));
      this.w.score += this.w.entities.length * 60;
      this.w.entities = [];
      this.w.enemyBullets = [];
      if (this.w.bossActive) this.w.bossHp -= 12;
      this.hooks.sound("hit");
    }
  }
  tick() {
    if (this.stopped) return;
    if (this.phase === "countdown") {
      if (--this.countdown <= 0) {
        if (this.practice) {
          this.gate();
          return;
        }
        if (this.w.bossActive && this.w.bossTicket < 3) {
          this.gate();
          return;
        }
        this.phase = "flight";
        this.hooks.change();
      }
      return;
    }
    if (this.phase !== "flight") return;
    const w = this.w;
    if (
      !w.bossActive &&
      w.segment < this.level.segments.length &&
      w.tick + 1 >= this.level.segments[w.segment] * 60
    ) {
      w.tick++;
      w.segment++;
      if (w.segment >= this.level.segments.length) {
        if (this.level.boss) {
          w.bossActive = true;
          w.bossTicket = 0;
          w.bossTime = 0;
          w.bossHp = w.bossMaxHp;
          w.entities = [];
          w.bullets = [];
          w.enemyBullets = [];
          w.escort = 0;
          w.invincible = 120;
          this.gate();
          return;
        }
        this.finish();
        return;
      }
      this.gate();
      return;
    }
    w.tick++;
    if (w.bossActive) w.bossTime++;
    w.invincible = Math.max(0, w.invincible - 1);
    w.shield = Math.max(0, w.shield - 1);
    w.spread = Math.max(0, w.spread - 1);
    this.move(
      w.x + (+this.input.right - +this.input.left) * 4,
      w.y + (+this.input.down - +this.input.up) * 4,
    );
    if ((this.auto || this.input.fire) && w.tick % 15 === 0) {
      if (w.ammo === 0) {
        this.gate();
        return;
      }
      w.ammo--;
      for (const vx of w.spread > 0 ? [-1.5, 0, 1.5] : [0])
        w.bullets.push(this.entity(w.x, w.y - 24, vx, -9));
      this.hooks.sound("shot");
      if (w.ammo === 0) {
        this.gate();
        return;
      }
    }
    if (!w.bossActive) {
      const interval = Math.round(
        this.level.waveEvery * 60 * this.flying.interval,
      );
      if (w.tick % interval === 0) {
        const i = w.wave++;
        // Waves grow through the mission: later sectors send more fighters.
        const n = 2 + (i % 2) + this.flying.extra + Math.min(2, w.segment);
        const drift = this.flying.drift * (1 + w.segment * 0.15);
        for (let k = 0; k < n; k++)
          w.entities.push(
            this.entity(
              (this.width *
                (60 + ((i * 83 + k * 137 + this.level.id * 23) % 360))) /
                480,
              -k * 46 - 25,
              Math.sin(i + k) * 0.45 * drift,
              (1.05 + this.level.id * 0.035) * drift,
              i % 3,
              1 + (i % 3 === 2 ? 1 : 0) + this.flying.armour,
            ),
          );
      }
      if (w.tick % 1800 === 600) {
        if (this.level.event === "rings")
          for (let k = 0; k < 3; k++)
            w.pickups.push(
              this.entity(
                (this.width * (110 + k * 130)) / 480,
                -k * 70,
                0,
                1.5,
                3,
              ),
            );
        else {
          w.entities.push(this.entity(this.width / 2, 750, 0, -0.7, 3, 8));
          w.escort = 600;
        }
      }
    } else if (w.bossTime % this.bossInterval === 0) {
      const config = this.level.bossConfig;
      const enraged = this.enraged;
      for (const vx of Array.from(
        { length: config.bulletCount + (enraged ? 2 : 0) },
        (_, i) => (i - (config.bulletCount + (enraged ? 2 : 0) - 1) / 2) * 1.15,
      ))
        w.enemyBullets.push(
          this.entity(
            this.bossX,
            145,
            vx * this.flying.speed,
            config.bulletSpeed * this.flying.speed,
            1,
          ),
        );
      if (
        (config.aimedShots || enraged) &&
        (enraged || w.bossTime % (this.bossInterval * 2) === 0)
      ) {
        const angle = Math.atan2(w.y - 145, w.x - this.bossX);
        w.enemyBullets.push(
          this.entity(
            this.bossX,
            145,
            Math.cos(angle) * (config.bulletSpeed + 0.3) * this.flying.speed,
            Math.sin(angle) * (config.bulletSpeed + 0.3) * this.flying.speed,
            2,
          ),
        );
      }
    }
    for (const e of w.entities) {
      e.age++;
      e.x += e.vx;
      // Kind-1 fighters weave side to side on harder presets.
      if (e.kind === 1 && this.flying.drift > 1.2)
        e.x += Math.sin(e.age / 22) * 1.6;
      e.y += e.vy;
      if (e.kind !== 3 && e.age % Math.round(150 * this.flying.interval) === 0)
        w.enemyBullets.push(
          this.entity(
            e.x,
            e.y,
            ((w.x - e.x) / 200) * this.flying.speed,
            2.6 * this.flying.speed,
          ),
        );
      if (e.kind === 3 && e.age % 150 === 0 && w.escort > 0) {
        w.score += 50;
        w.escort -= 150;
      }
      if (e.kind !== 3 && Math.hypot(e.x - w.x, e.y - w.y) < 27) {
        e.y = 900;
        this.damage();
        if (this.phase !== "flight") return;
      }
    }
    for (const arr of [w.bullets, w.enemyBullets, w.pickups])
      for (const e of arr) {
        e.age++;
        e.x += e.vx;
        e.y += e.vy;
      }
    for (const bullet of w.bullets) {
      if (
        w.bossActive &&
        Math.abs(bullet.x - this.bossX) < 55 + (this.level.id - 1) * 1.4 &&
        bullet.y < 160 &&
        bullet.y > 55
      ) {
        w.bossHp--;
        bullet.y = -100;
        w.effects.push(this.entity(bullet.x, bullet.y + 120, 0, 0, 0));
      } else
        for (const e of w.entities) {
          if (
            e.kind !== 3 &&
            e.hp > 0 &&
            Math.hypot(e.x - bullet.x, e.y - bullet.y) < 24
          ) {
            e.hp--;
            bullet.y = -100;
            if (e.hp <= 0) {
              w.score += 100;
              w.effects.push(this.entity(e.x, e.y, 0, 0, 1));
              this.hooks.sound("hit");
              if (e.id % this.flying.drop === 0)
                w.pickups.push(this.entity(e.x, e.y, 0, 1.2, e.id % 3));
            }
            break;
          }
        }
    }
    for (const e of w.enemyBullets) {
      for (const cargo of w.entities.filter((x) => x.kind === 3 && x.hp > 0)) {
        if (Math.hypot(e.x - cargo.x, e.y - cargo.y) < 32) {
          cargo.hp--;
          e.y = 900;
          if (cargo.hp === 0)
            w.effects.push(this.entity(cargo.x, cargo.y, 0, 0, 1));
        }
      }
      if (Math.hypot(e.x - w.x, e.y - w.y) < 18) {
        e.y = 900;
        this.damage();
        if (this.phase !== "flight") return;
      }
    }
    for (const p of w.pickups) {
      if (Math.hypot(p.x - w.x, p.y - w.y) < 32) {
        p.y = 900;
        if (p.kind === 0) w.shield = 600;
        else if (p.kind === 1) w.spread = 600;
        else if (p.kind === 2) w.bombs++;
        else w.score += 250;
        this.hooks.sound("pickup");
      }
    }
    for (const cargo of w.entities.filter(
      (e) => e.kind === 3 && e.hp > 0 && e.y < -40,
    )) {
      w.score += 1000;
      cargo.hp = 0;
      w.escort = 0;
    }
    for (const e of w.effects) e.age++;
    w.effects = w.effects.filter((e) => e.age < 30);
    w.entities = w.entities.filter((e) => e.hp > 0 && e.y < 820 && e.y > -150);
    w.bullets = w.bullets.filter((e) => e.y > -30);
    w.enemyBullets = w.enemyBullets.filter((e) => e.y < 800);
    w.pickups = w.pickups.filter((e) => e.y < 800);
    if (w.bossActive && w.bossHp <= 0) {
      w.score += 2500;
      this.finish();
    }
  }
  finish() {
    if (this.phase === "result") return;
    this.phase = "result";
    this.hooks.finish();
    this.hooks.change();
  }
}
