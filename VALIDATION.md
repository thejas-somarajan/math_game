# Validation record — 29 November 2026

## Automated checks

- `npm test`: **82 tests passed**, including 10,000 independently checked examples for each of 52 question templates (**520,000 substitutions**). Coverage includes all maths caps, decimals, distractors, fallbacks, repetition, assigned boss content and legacy local-data compatibility.
- `npm run test:cloud`: **10 tests passed** (one parent test and nine integration scenarios), using isolated `demo-sky-numeracy` Firebase Authentication and Realtime Database emulators. No live Tutor Assist records were used.
- `npm run build`: browser and server TypeScript checks, a plain-Node production API startup check and the Vite production build passed.
- The production startup check compiles the real API import graph and invokes its public config route without `tsx` or Vite. It catches the extensionless ESM imports that caused the first hosted function to fail before handling requests. Server modules now use explicit `.js` imports and NodeNext compilation. The same check disables experimental ESM `require()` support to reproduce Vercel’s hosted loader; a scoped JOSE v5 override fixes the additional `jwks-rsa` startup failure. It also verifies a real RSA signature through the converted JWKS signing key and rejects a modified payload.
- HTTP response tests cover Vercel plain-text/HTML failures, hosting protection, missing API routes and malformed success responses. Hosted errors no longer incorrectly instruct a user to start a local static server.
- Dependency audit: **zero vulnerabilities** after applying a compatible Vite patch and a patched gRPC dependency override.

Game coverage includes all 15 missions at all three flying presets, every three-question boss shield, 90-second flight timelines, ammo gates, countdowns, deterministic wave replay, checkpoint rollback and version 1/2-to-3 migration. Resizing rebases world entities and rollback checkpoints while preserving mission difficulty. Composed tutor/student/network/hidden pauses cannot release each other; the same question and frozen world survive a pause.

Cloud integration scenarios cover:

1. HTTP method restrictions, malformed JSON, unauthenticated requests and uncached public configuration.
2. Approved tutor identity, rejected unrelated accounts, denied guests, denied cross-student reads and denied client credential/administrator writes.
3. Single-device leases, heartbeat renewal, persistent pause/end/allow commands, acknowledgements and locked launch routes.
4. Server question validation, idempotent attempts and mission completion, checkpoint restart, preserved settings, report results and progression with explicit lock overrides.
5. Explicit local import, student-ID remapping, retained progress and rejection of duplicate imports.
6. Five-failure login cooldowns and generic unknown-user errors.
7. PIN revocation, expired lease replacement and disabled-account rejection.
8. Existing Tutor Assist room ownership, anonymous room membership and tutor access; Sky custom-auth students cannot become legacy tutors.
9. Complete cloud deletion, including credentials, Firebase student user, attempts, sessions, checkpoints, leases, active flight and import markers.

IndexedDB tests verify immutable cache snapshots, ordered pending-save writes and cache deletion. Legacy IndexedDB records remain available for explicit tutor import. The old local PIN tests concern migration compatibility only; hosted access never uses that PIN.

## Browser observations

The local game was tested through the browser against demo Firebase services:

- Tutor sign-in with the emulator-only account, student creation, independent student sign-in and mission launch.
- Live dashboard connection, mission state, lives/ammo and learning-attempt updates across separate tutor and student tabs.
- A tutor pause during a maths question removes the student's answer/resume controls; tutor Resume restores the exact same equation and choices. The dashboard shows command acknowledgement.
- Correct-answer feedback, ammunition refill, two-second countdown and scrolling flight with the generated terrain, sprites and enemy effects.
- Full-viewport cockpit inspected at desktop, **768 × 1024 portrait tablet**, **1024 × 768 landscape tablet** and **390 × 844** phone sizes. World dimensions change with viewport aspect ratio; the game is no longer constrained to a portrait card.
- Direction and action controls remain inside the viewport. DOM measurements confirmed direction, fire, bomb, auto-fire and pause targets are at least 48 pixels. Held-input independence and clearing are also covered by engine/input tests.
- Phone question overlays fit without horizontal overflow and retain scrolling for longer explanations. No browser console errors were observed during these checks.
- `npm run demo` starts clean demo emulators, seeds only the demo tutor and serves the production build with its secure API. Demo mode is labelled explicitly.

The two local rules sources contain the same merged rules. Live Firebase rules and a Vercel production deployment have **not** been published. Production sign-in and live-account rollout still require server credentials and deployment as described in README.md.

## Remaining hardware and rollout checks

Automated simulations complete the campaign; a human has not played every mission at natural duration. Physical iPad/Android multi-touch, offline device speech voices, cold-start timing, overlay-response timing and sustained 60 fps on older tablets still need measurements on those devices. Native full-screen support varies; unsupported browsers use the full-viewport layout. CSV and browser Print / Save PDF remain the existing export implementation; this change does not introduce a native mobile PDF share sheet.

Before real lessons, configure the server-only Firebase Admin credential, review and deploy the merged database rules, deploy a Vercel preview and exercise the existing tutor account plus a test student. Shared Tutor Assist rules were regression-tested in emulators; its live production app was not modified or used for test lessons.
