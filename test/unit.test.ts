import { test } from "node:test";
import assert from "node:assert/strict";
import { checkReplay } from "../src/payments";
import { hashPassword } from "../src/auth";
import { ConflictException } from "@nestjs/common";
test("key binds amount and order reference", () => {
  const order = { amount: 100, reference: "A" };
  assert.doesNotThrow(() => checkReplay(order, { ...order }));
  for (const other of [
    { ...order, amount: 101 },
    { ...order, reference: "B" },
  ])
    assert.throws(() => checkReplay(order, other), ConflictException);
});
test("password hashes use independent salts", async () => {
  const hash = await hashPassword("sandbox password");
  assert.notEqual(hash, await hashPassword("sandbox password"));
  assert.equal(
    hash,
    await hashPassword("sandbox password", hash.split(":")[0]),
  );
});
