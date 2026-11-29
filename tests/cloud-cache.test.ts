import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { cacheGet, cachePut } from "../src/cloud/cache";
test("Cloud caches snapshot ordered writes and deletion, including pending saves", async () => {
  const first = { attempts: [{ id: "one" }] };
  const pending = cachePut("data:pilot", first);
  first.attempts.push({ id: "after-snapshot" });
  await pending;
  assert.deepEqual(await cacheGet("data:pilot"), { attempts: [{ id: "one" }] });
  await Promise.all([
    cachePut("outbox:pilot", [{ id: "old" }]),
    cachePut("outbox:pilot", [{ id: "new" }]),
  ]);
  assert.deepEqual(await cacheGet("outbox:pilot"), [{ id: "new" }]);
  await Promise.all([
    cachePut("data:pilot", undefined),
    cachePut("outbox:pilot", undefined),
  ]);
  assert.equal(await cacheGet("data:pilot"), undefined);
  assert.equal(await cacheGet("outbox:pilot"), undefined);
});
