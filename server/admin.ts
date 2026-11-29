import {
  applicationDefault,
  cert,
  getApps,
  initializeApp,
} from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getDatabase } from "firebase-admin/database";

export const TUTOR_EMAIL =
  process.env.SKY_TUTOR_EMAIL || "thejussomaraj546@gmail.com";
export const PROJECT = process.env.FIREBASE_PROJECT_ID || "tutorassist-d1eda";
function checkEmulators() {
  const auth = !!process.env.FIREBASE_AUTH_EMULATOR_HOST,
    db = !!process.env.FIREBASE_DATABASE_EMULATOR_HOST;
  if (auth !== db) throw Error("Both Firebase emulators are required.");
  if (auth && !PROJECT.startsWith("demo-"))
    throw Error("Use a demo project for emulator development.");
  return auth;
}
const databaseURL = () =>
  process.env.FIREBASE_DATABASE_URL ||
  (PROJECT.startsWith("demo-")
    ? `https://${PROJECT}.firebaseio.com`
    : "https://tutorassist-d1eda-default-rtdb.asia-southeast1.firebasedatabase.app");
export function admin() {
  let app = getApps().find((a) => a.name === "sky-server");
  if (!app) {
    const emulator = checkEmulators();
    app = initializeApp(
      {
        projectId: PROJECT,
        databaseURL: databaseURL(),
        ...(emulator
          ? {}
          : {
              credential: process.env.FIREBASE_SERVICE_ACCOUNT_JSON
                ? cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON))
                : applicationDefault(),
            }),
      },
      "sky-server",
    );
  }
  return {
    auth: getAuth(app),
    db: getDatabase(app),
    root: getDatabase(app).ref("skyNumeracy"),
  };
}

export function publicConfig() {
  checkEmulators();
  return {
    firebase: {
      apiKey:
        process.env.FIREBASE_WEB_API_KEY ||
        "AIzaSyBwTWXpjMh1m-Qam35Nn1EbROCuu0jltkk",
      authDomain: "tutorassist-d1eda.firebaseapp.com",
      projectId: PROJECT,
      databaseURL: databaseURL(),
      appId: "1:136231842792:web:152c7aa37a9bfa827d6a5d",
    },
    tutorEmail: TUTOR_EMAIL,
    serverConfigured:
      process.env.VERCEL !== "1" ||
      checkEmulators() ||
      !!process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim() ||
      !!process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim(),
    emulator: process.env.FIREBASE_AUTH_EMULATOR_HOST
      ? { authPort: 9099, databasePort: 9000 }
      : null,
  };
}
