# Sky Numeracy

An Australian Year 5 maths flight game with 15 short missions, a progressively harder boss in every mission, original pixel artwork and live tutor control. No parent view.

## Sign in and teach

1. Open the configured game URL. Choose **Tutor sign-in** and use **thejussomaraj546@gmail.com** with your **existing Tutor Assist password**. The former local PIN `110401` does not unlock the online console.
2. Under **Pilots & lessons**, create a nickname, unique username and six-digit PIN. Share those details with the student. Only the authorised tutor can create accounts.
3. The student opens the same game URL on their tablet and signs in. They can start assigned, unlocked missions independently. **Enter cockpit** requests full-screen; unsupported browsers still fill the viewport.
4. On your device, the live dashboard updates about once a second with each pilot’s connection, mission and sector progress (or boss health), state, score, lives, shield, ammo, hits taken, the exact question on screen with wrong tries and thinking time, the latest five answers and recent first-try accuracy. A card turns amber when a pilot is stuck (two wrong tries or 90 seconds on a question) or down to the last life. **Pause** holds play until **Resume**. **End session** saves the flight and holds all new play until **Allow play**. The student cannot release these holds by refreshing or signing in again. From the same card you can change flying difficulty mid-flight, send **+ Extra life** or a ten-second **Shield**, and send a typed or quick message that appears on the student’s screen.
5. Use **Mission assignments** for assignments, explicit locks, automatic progression and separate maths/flying settings. Difficulty changes affect the next mission; saved flights keep their original difficulty. Locks and tutor holds apply immediately.
6. **Settings & access** controls lesson length (15/30/45/60 minutes), text, reduced motion, read-aloud and volumes. **Learning reports** retains skill/session reports, the latest 50 questions, CSV and Print / Save PDF.

Students receive Level 1 by default. Two stars unlock the next mission unless explicitly locked. You can reset PINs, disable accounts and confirm permanent deletion under Pilots & lessons. Resetting a PIN or changing account access signs out existing student sessions.

Internet access is now required for authentication, shared progress and remote control. Closing the tutor dashboard does not stop independently permitted play. A backend disconnection freezes flight; reconnecting checks the authoritative tutor state before resuming. One active device per student is allowed, with a ten-second heartbeat and thirty-second lease.

## Play controls

| Action | Computer               | Tablet                                  |
| ------ | ---------------------- | --------------------------------------- |
| Move   | Arrow keys / WASD      | Hold direction buttons, or drag the jet |
| Shoot  | Hold Space / auto-fire | Hold FIRE / auto-fire                   |
| Bomb   | B                      | BOMB button                             |
| Pause  | Escape / Pause         | Pause button                            |

The cockpit fills portrait and landscape screens. Buttons remain at least 48 pixels wide. Rotating, backgrounding, pausing or disconnecting clears held movement/fire inputs. Native browser full-screen requires the student's own button press and can always be exited.

Each mission has two 45-second flight sectors followed by a three-question boss shield and battle. Thinking time is unlimited. A correct maths answer is the only source of ammunition. Wrong answers never cost lives or points; hints and worked examples provide fresh-number retries. All simulation stops during questions and pauses. Three lost lives restore checkpoint world state and score while retaining learning history.

**Flying presets**, relative to Standard:

| Preset              | Projectile speed | Attack intervals | Boss health | Extra enemies / wave | Enemy armour | Pickups       |
| ------------------- | ---------------- | ---------------- | ----------- | -------------------- | ------------ | ------------- |
| Training            | 80%              | 125%             | 75%         | 0                    | —            | 1 in 4 kills  |
| Standard            | 100%             | 100%             | 100%        | 0                    | —            | 1 in 4 kills  |
| Challenge (default) | 140%             | 70%              | 160%        | +1                   | —            | 1 in 5 kills  |
| Ace                 | 165%             | 55%              | 210%        | +2                   | +1 hit       | 1 in 7 kills  |

On every preset, waves grow and speed up in later sectors, and bosses enrage below half health (faster fire, two extra bullets and aimed shots). Challenge and Ace also add weaving fighters and shorter recovery time after a hit. Flying difficulty changes now apply immediately, including to a flight in progress.

Maths settings retain caps of 20/50/100/200, decimal eligibility, choices in Levels 1–2 and ammunition multipliers. Boss questions stay within assigned skills. Stars use first-try maths accuracy: three for at least 90% and two lives remaining, two for at least 70%, otherwise one.

## Installation and server configuration

Use Node.js 22.12 or newer and run `npm ci`. The frontend is React/TypeScript/Vite; `/api/sky.ts` is a Node server endpoint. The frontend and endpoint must be served together. Opening `index.html` directly or serving only `dist` will not provide authentication.

The existing Firebase project is **tutorassist-d1eda**, using Firebase Authentication and Realtime Database. Sky data lives under `/skyNumeracy`. Existing Tutor Assist room and tutor namespaces are retained. No Firestore or new Firebase project is needed.

Copy `.env.example` to `.env.local` for local use, or set these server-only environment variables in Vercel:

- `FIREBASE_SERVICE_ACCOUNT_JSON`: a Firebase Admin service-account JSON with access to this project's Authentication and Realtime Database. Never commit it, expose it in a browser or prefix it `VITE_`.
- `FIREBASE_PROJECT_ID=tutorassist-d1eda`
- `FIREBASE_DATABASE_URL=https://tutorassist-d1eda-default-rtdb.asia-southeast1.firebasedatabase.app`
- `SKY_TUTOR_EMAIL=thejussomaraj546@gmail.com`

Local development can use `GOOGLE_APPLICATION_CREDENTIALS` instead of inline service-account JSON. The server resolves the authorised email to its existing Firebase UID; knowing the email or the old local PIN does not grant tutor access. No live tutor password is stored in the source or environment configuration.

```sh
npm run dev       # frontend :4173 and secure API :4174; loads .env.local
npm test          # maths, engine, input, storage and server validation
npm run test:runtime # compile and load the API with plain Node (no dev loader)
npm run build     # browser/server checks, production API smoke check and frontend
npm start         # production frontend + API on :4173
```

For `npm start`, load `.env.local` with `node --env-file=.env.local --import tsx scripts/serve.mjs`, or use **Launch Sky Numeracy.command**. Keep its Terminal open. A tablet on the same Wi-Fi can use the printed LAN URL; the computer and its internet connection must remain available. A hosted Vercel URL does not require that computer to stay on.

## Vercel rollout

The implementation is merged into `main`. Import the repository into Vercel with the repository root, Vite, build command `npm run build` and output `dist`. The root `api` function is deployed alongside the frontend; do not deploy `dist` alone. Set the server variables for the intended Preview/Production environments. Use a separate test backend for previews with untrusted code.

Before production:

1. Configure the server credential and confirm the existing tutor account is enabled for email/password sign-in. Do not change its password or enable anonymous Sky access.
2. Deploy the merged database rules with `firebase deploy --only database --project tutorassist-d1eda`. This replaces the project's full ruleset, so review the merged rules first.
3. Deploy the configured Vercel build and verify tutor sign-in, a test student, live pause and report sync before real lessons.

`database.rules.json` includes the older Tutor Assist rules plus Sky rules. The shared local Tutor Assist rules source has also been merged so its later deployments retain Sky access. To repeat the merge after reviewing shared changes:

```sh
npm run rules:sync -- '../Interactive Learning'
```

The merge preserves unrelated namespaces and prevents new Sky custom-auth students from being treated as tutors by the older app's non-anonymous checks. It does not deploy live rules. Production credentials and a hosted deployment are not bundled with this source.

## If the hosted page opens but sign-in is unavailable

The artwork loading only verifies the frontend. The game also needs the `/api/sky` server function and the Firebase setup above.

- `FUNCTION_INVOCATION_FAILED` / HTTP 500: check the function logs and deploy the latest `main`. Server imports use explicit `.js` paths and NodeNext TypeScript configuration. A scoped `jwks-rsa` → `jose` v5 override avoids the Firebase Admin dependency crash in hosted CommonJS loaders. `npm run build` checks API startup with ESM `require()` support disabled and verifies signing-key conversion before publishing.
- “Secure server still needs Firebase setup”: set `FIREBASE_SERVICE_ACCOUNT_JSON` in Vercel's **Production** environment with a service-account JSON for `tutorassist-d1eda`, then redeploy. Keep it server-only; never add a `VITE_` prefix or put a private key in chat or Git.
- A Vercel protection prompt: use the production domain for tablet play, rather than a protected deployment URL. Tutor and student access remains controlled by the game's own sign-in.
- The API config works but progress/control access fails: check that the merged `database.rules.json` has been deployed to `tutorassist-d1eda` and that the credential can access Firebase Authentication and Realtime Database.

A healthy configuration request returns HTTP 200 and JSON. On Vercel, `serverConfigured: false` means no server credential was configured; `true` confirms a credential setting is present, not that every Firebase permission has been verified. Actual tutor and student sign-in still need to be tested after setup.

## Local emulator demo and integration tests

For a one-command review, install Firebase CLI and Java 21+, then double-click **Launch Demo Sky Numeracy.command** or run `npm run demo`. It starts the emulators, seeds an emulator-only tutor and opens the production build. Create a test pilot in its console. Demo records disappear when the emulators stop. It never changes the existing Tutor Assist account.

For development, start a **demo** project only:

```sh
npm run emulators
```

In another Terminal, configure `.env.local` with the four emulator variables shown in `.env.example`, using `https://demo-sky-numeracy.firebaseio.com` for the database URL. Then run:

```sh
FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 FIREBASE_DATABASE_EMULATOR_HOST=127.0.0.1:9000 npm run seed:emulator
npm run dev
```

The seed prints an emulator-only tutor password. It never changes the real Tutor Assist account. Emulators bind to the local network to support a tablet demo; use this only on a trusted development network and never expose emulator ports publicly. For automated integration tests, stop the running emulators, then run `npm run test:cloud`; that command starts and cleans up its own demo emulators.

## Progress, security and migration

Student PINs use salted server-side scrypt hashes. Five failed login attempts trigger a five-minute cooldown. Firebase custom tokens identify student role, credential version and active device lease. Server endpoints authorise tutor actions; database rules deny student administration and cross-student access. Learning attempts are validated by template structure and arithmetic before persistence; repeated attempt IDs do not duplicate reports.

Profiles, assignments, attempts, sessions, stars and versioned checkpoints sync through the shared backend. IndexedDB holds a cache and ordered unsent saves, and cannot grant access. PIN reset/disabling revokes current sessions. Confirmed deletion removes the Firebase student account, credentials and all associated Sky cloud records. Connected browsers remove revoked student caches; an offline browser cannot be remotely wiped until it reconnects.

Existing browser-local profiles remain untouched. The tutor can create a new account and explicitly import a local profile into it before it starts playing. Original local records remain available after successful import. Checkpoint versions 1 and 2 migrate to version 3, preserving progress and adding world dimensions and mission difficulty.

The console is a teaching access boundary, not a competitive anti-cheat system: flight score and life telemetry originate on the player's device. Mathematics, access, assignments and privileged writes are checked server-side.

## Original content and verification

All 22 PNG assets in `public/assets` are original generated artwork; production prompts are in `public/assets/generation-prompts.json`. Audio is original Web Audio synthesis. The provided arcade screenshot and repository informed the feel; no artwork or source was copied.

The game retains 52 parameterised templates across 13 skills, all 15 missions and three teaching modules. The Sky Numeracy requirements and the user's approved changes govern behaviour. No unverified curriculum codes are displayed. Read-aloud uses an installed on-device English voice.

See `VALIDATION.md` for automated checks, emulator coverage, browser observations and real-device limitations.
