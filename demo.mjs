import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

let token;
async function api(path, body) {
  const res = await fetch("http://127.0.0.1:3000" + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": "demo-order-1",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(path + ": " + res.status);
  return res.json();
}

({ token } = await api("/auth/register", {
  email: randomUUID() + "@example.com",
  password: randomUUID(),
}));
const before = await api("/wallet");
const order = { amount: 12500, reference: "book-1" };
const payment = await api("/payments", order);
assert.equal((await api("/payments", order)).id, payment.id);
const confirmations = await Promise.all(
  Array.from({ length: 10 }, () =>
    api("/payments/" + payment.id + "/simulate", { approved: true }),
  ),
);
assert.ok(confirmations.every((p) => p.status === "SUCCEEDED"));
const after = await api("/wallet");
assert.equal(before.balance - after.balance, order.amount);
console.table({
  payment: payment.id,
  requests: confirmations.length,
  before: before.balance,
  debit: order.amount,
  after: after.balance,
});
