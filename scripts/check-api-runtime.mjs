import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = mkdtempSync(path.join(tmpdir(), "sky-api-runtime-"));
try {
  // Compile the actual server graph, then load it with plain Node, without tsx/Vite.
  // This catches imports that pass bundler checks but crash a deployed ESM function.
  execFileSync(
    process.execPath,
    [
      path.join(root, "node_modules/typescript/bin/tsc"),
      "-p",
      path.join(root, "tsconfig.server.json"),
      "--noEmit",
      "false",
      "--rootDir",
      root,
      "--outDir",
      output,
    ],
    { cwd: root, stdio: "inherit" },
  );
  writeFileSync(path.join(output, "package.json"), '{"type":"module"}');
  symlinkSync(
    path.join(root, "node_modules"),
    path.join(output, "node_modules"),
    "dir",
  );
  const env = { ...process.env };
  env.VERCEL = "1";
  for (const name of [
    "FIREBASE_AUTH_EMULATOR_HOST",
    "FIREBASE_DATABASE_EMULATOR_HOST",
    "FIREBASE_SERVICE_ACCOUNT_JSON",
    "GOOGLE_APPLICATION_CREDENTIALS",
    "FIREBASE_PROJECT_ID",
    "FIREBASE_DATABASE_URL",
  ])
    delete env[name];
  execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "--no-experimental-require-module",
      "-e",
      `
    import assert from 'node:assert/strict';
    import { createSign, createVerify, generateKeyPairSync } from 'node:crypto';
    import jwks from 'jwks-rsa';
    const { default: handler } = await import(process.argv[1]);
    const headers = {};
    let status, body;
    const response = { setHeader(k,v) { headers[k] = v; }, writeHead(s) { status = s; }, end(s) { body = s; } };
    await handler({ method: 'POST', body: { action: 'config' }, headers: {}, socket: { remoteAddress: '127.0.0.1' } }, response);
    assert.equal(status, 200);
    assert.equal(headers['Cache-Control'], 'no-store');
    const config = JSON.parse(body);
    assert.equal(config.firebase.projectId, 'tutorassist-d1eda');
    assert.equal(config.emulator, null);
    assert.equal(config.serverConfigured, false);
    assert.equal(config.FIREBASE_SERVICE_ACCOUNT_JSON, undefined);
    await handler({ method: 'GET' }, response);
    assert.equal(status, 405);
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'runtime-test', use: 'sig', alg: 'RS256' };
    const client = new jwks.JwksClient({ jwksUri: 'https://unused.invalid', cache: false, fetcher: async () => ({ keys: [jwk] }) });
    const key = await client.getSigningKey('runtime-test');
    const signature = createSign('RSA-SHA256').update('sky-runtime-test').sign(privateKey);
    assert(createVerify('RSA-SHA256').update('sky-runtime-test').verify(key.getPublicKey(), signature));
    assert(!createVerify('RSA-SHA256').update('altered-payload').verify(key.getPublicKey(), signature));
    console.log('Production API runtime check passed: ESM imports, hosted CommonJS dependency loading, config response and signing-key validation.');
  `,
      pathToFileURL(path.join(output, "api/sky.js")).href,
    ],
    { cwd: root, env, stdio: "inherit" },
  );
} finally {
  rmSync(output, { recursive: true, force: true });
}
