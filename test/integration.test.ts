import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/main";
import { Db } from "../src/db";
import type { INestApplication } from "@nestjs/common";
let app: INestApplication, db: Db, url: string;
before(async () => {
  app = await createApp();
  await app.listen(0, "127.0.0.1");
  url = await app.getUrl();
  db = app.get(Db);
});
after(async () => {
  await app?.close();
});
async function call(
  path: string,
  token = "",
  body?: object,
  key = "",
  expected = 200,
) {
  const response = await fetch(url + path, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
      "Idempotency-Key": key,
    },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  assert.equal(response.status, expected, JSON.stringify(result));
  return result;
}
async function account() {
  const credentials = {
    email: randomUUID() + "@example.com",
    password: randomUUID(),
  };
  const { token } = await call("/auth/register", "", credentials, "", 201);
  return { token, credentials };
}
const order = { amount: 70000, reference: "checkout" };
const pay = (token: string, key: string) =>
  call("/payments", token, order, key, 201);
const settle = (token: string, id: string, approved = true, status = 200) =>
  call("/payments/" + id + "/simulate", token, { approved }, "", status);
test("health, OpenAPI, login and auth boundaries", async () => {
  assert.equal((await call("/health")).status, "ok");
  assert.ok((await call("/docs-json")).paths["/payments"]);
  const { credentials } = await account();
  await call("/wallet", "", undefined, "", 401);
  await call(
    "/auth/login",
    "",
    { ...credentials, password: randomUUID() },
    "",
    401,
  );
  const { token } = await call("/auth/login", "", credentials);
  assert.equal((await call("/wallet", token)).balance, 100000);
  await call("/payments", token, order, "", 400);
  await call("/payments", token, { ...order, amount: 1.5 }, "bad", 400);
  await call("/payments", token, { ...order, status: "SUCCEEDED" }, "bad", 400);
});
test("parallel creation and settlement produce one payment and one debit", async () => {
  const { token } = await account();
  const copies = await Promise.all(
    Array.from({ length: 10 }, () => pay(token, "retry")),
  );
  const id = copies[0].id;
  assert.ok(copies.every((p) => p.id === id));
  await call("/payments", token, { ...order, amount: 1 }, "retry", 409);
  const results = await Promise.all(
    Array.from({ length: 10 }, () => settle(token, id)),
  );
  assert.ok(results.every((p) => p.status === "SUCCEEDED"));
  assert.equal((await settle(token, id, false)).status, "SUCCEEDED");
  assert.equal(await db.debit.count({ where: { paymentId: id } }), 1);
  assert.equal((await call("/wallet", token)).balance, 30000);
});
test("two independent orders cannot overdraw the wallet", async () => {
  const { token } = await account();
  const payments = await Promise.all(
    ["one", "two"].map((key) => pay(token, key)),
  );
  const results = await Promise.all(payments.map((p) => settle(token, p.id)));
  assert.deepEqual(results.map((p) => p.status).sort(), [
    "FAILED",
    "SUCCEEDED",
  ]);
  assert.equal((await call("/wallet", token)).balance, 30000);
});
test("different owners can reuse keys but cannot access each other’s payments", async () => {
  const a = await account(),
    b = await account();
  const p = await pay(a.token, "shared"),
    q = await pay(b.token, "shared");
  assert.notEqual(p.id, q.id);
  await call("/payments/" + p.id, b.token, undefined, "", 404);
  await settle(b.token, p.id, true, 404);
  assert.equal((await settle(a.token, p.id, false)).status, "FAILED");
  assert.equal((await settle(a.token, p.id)).status, "FAILED");
  assert.equal((await call("/wallet", a.token)).balance, 100000);
});
