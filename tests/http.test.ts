import test from "node:test";
import assert from "node:assert/strict";
import { readApiResponse } from "../src/cloud/http";
test("Host-generated failures explain deployment errors without static-file instructions", async () => {
  for (const status of [200, 401, 403, 404, 500, 502]) {
    await assert.rejects(
      readApiResponse(
        new Response("<html>Deployment error</html>", { status }),
      ),
      (e) => {
        assert(e instanceof Error);
        assert(!e.message.includes("static file"));
        assert.match(
          e.message,
          status === 401 || status === 403
            ? /protected/
            : status === 404
              ? /not included/
              : /could not start/,
        );
        return true;
      },
    );
  }
});
test("API response handling preserves safe backend errors and detects Vercel protection", async () => {
  await assert.rejects(
    readApiResponse(
      Response.json(
        { error: "Too many attempts. Try again in five minutes." },
        { status: 429 },
      ),
    ),
    /five minutes/,
  );
  await assert.rejects(
    readApiResponse(
      Response.json(
        { error: { message: "Protected deployment" } },
        { status: 401 },
      ),
    ),
    /protected by the hosting provider/,
  );
  assert.deepEqual(await readApiResponse(Response.json({ ok: true })), {
    ok: true,
  });
  await assert.rejects(readApiResponse(Response.json(null)), /could not start/);
});
