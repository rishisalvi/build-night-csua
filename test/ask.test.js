import { test } from "node:test";
import assert from "node:assert/strict";
import { buildMessages, passcodeOk } from "../lib/ask.mjs";

test("builds image + question, then follow-ups", () => {
  const m = buildMessages({ image: "aGk=", chat: [
    { role: "user", text: "Read this." }, { role: "assistant", text: "Ibuprofen." }, { role: "user", text: "Max per day?" },
  ] });
  assert.equal(m.length, 3);
  assert.equal(m[0].content[0].type, "image");
  assert.equal(m[2].content, "Max per day?");
});

test("rejects bad input", () => {
  assert.throws(() => buildMessages({}));
  assert.throws(() => buildMessages({ image: "not base64!", chat: [{ role: "user", text: "x" }] }));
  assert.throws(() => buildMessages({ image: "aGk=", chat: [{ role: "assistant", text: "x" }] }));
  assert.throws(() => buildMessages({ image: "aGk=", chat: [{ role: "user", text: "x" }, { role: "assistant", text: "y" }] }));
});

test("passcode check fails closed", () => {
  assert.equal(passcodeOk("buildnight", "buildnight"), true);
  assert.equal(passcodeOk("wrong", "buildnight"), false);
  assert.equal(passcodeOk(undefined, "buildnight"), false);
  assert.equal(passcodeOk("", undefined), false);
});
