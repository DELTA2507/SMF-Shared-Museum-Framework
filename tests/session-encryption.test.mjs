import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";

const { sealPayload, unsealPayload } = await import("../src/lib/sealed-payload.ts");

test("sealed cookie payloads decrypt only with their original key and intact ciphertext", () => {
  const value = { deviceCode: "server-only", expiresAt: Date.now() + 30_000 };
  const key = randomBytes(32);
  const sealed = sealPayload(value, key);

  assert.deepEqual(unsealPayload(sealed, key), value);
  assert.equal(unsealPayload(`${sealed.slice(0, -2)}aa`, key), undefined);
  assert.equal(unsealPayload(sealed, randomBytes(32)), undefined);
});
