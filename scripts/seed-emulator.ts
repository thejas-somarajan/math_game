export {};
if (
  !process.env.FIREBASE_AUTH_EMULATOR_HOST ||
  !process.env.FIREBASE_DATABASE_EMULATOR_HOST
)
  throw Error("Refusing to seed without BOTH emulators enabled.");
process.env.FIREBASE_PROJECT_ID = "demo-sky-numeracy";
process.env.FIREBASE_DATABASE_URL = "https://demo-sky-numeracy.firebaseio.com";
const { admin, TUTOR_EMAIL } = await import("../server/admin.js");
const { auth } = admin();
const password = process.env.SKY_EMULATOR_TUTOR_PASSWORD || "SkyTutorTest!2026";
const existing = await auth.getUserByEmail(TUTOR_EMAIL).catch(() => null);
if (existing) await auth.updateUser(existing.uid, { password });
else await auth.createUser({ email: TUTOR_EMAIL, password });
console.log("Emulator tutor prepared:", TUTOR_EMAIL);
console.log("Local test password:", password);
console.log(
  "This affects only demo-sky-numeracy emulators, never the existing Tutor Assist account.",
);

const { deleteApp, getApps } = await import("firebase-admin/app");
await Promise.all(getApps().map(deleteApp));
