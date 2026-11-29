// Merge Sky rules into the existing Tutor Assist source, retaining unrelated namespaces.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
const target = path.resolve(process.argv[2] || "../Interactive Learning");
const config = JSON.parse(
  await readFile(path.join(target, ".firebaserc"), "utf8"),
);
if (config.projects?.default !== "tutorassist-d1eda")
  throw Error("Refusing to update rules for a different Firebase project.");
const source = JSON.parse(await readFile("database.rules.json", "utf8"));
const merged = JSON.parse(
  await readFile(path.join(target, "database.rules.json"), "utf8"),
);
merged.rules.skyNumeracy = source.rules.skyNumeracy;
// Sky custom-auth student accounts must not become non-anonymous tutors in the older app.
for (const node of [
  merged.rules.tutors?.$uid,
  merged.rules.rooms?.$code?.meta,
]) {
  if (!node || typeof node[".write"] !== "string")
    throw Error("Existing Tutor Assist rules changed; review before merging.");
  if (!node[".write"].includes("skyRole"))
    node[".write"] = `(${node[".write"]}) && auth.token.skyRole !== 'student'`;
}
const content = JSON.stringify(merged, null, 2) + "\n";
await writeFile(path.join(target, "database.rules.json"), content);
await writeFile("database.rules.json", content);
console.log(
  "Merged shared rules source:",
  path.join(target, "database.rules.json"),
);
console.log("Live Firebase rules have NOT been deployed.");
