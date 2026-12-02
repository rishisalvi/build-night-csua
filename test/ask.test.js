import { test } from "node:test";
import assert from "node:assert/strict";
import { buildMessages } from "../api/ask.js";
import { passcodeOk } from "../api/_auth.js";
import { parseGroceryRequest } from "../api/grocery.js";
import { parseItems } from "../scraper/server.js";
import { parseFindRequest } from "../api/find.js";

test("builds image + question, then follow-ups", () => {
  const m = buildMessages({ image: "aGk=", chat: [
    { role: "user", text: "Read this." }, { role: "assistant", text: "Ibuprofen." }, { role: "user", text: "Max per day?" },
  ] });
  assert.equal(m.length, 3);
  assert.equal(m[0].content[0].type, "image");
  assert.equal(m[2].content, "Max per day?");
  assert.equal(m[0].content[1].text, "Read this.");
});

test("allergies go into the first message", () => {
  const m = buildMessages({ image: "aGk=", allergies: " peanuts ", chat: [{ role: "user", text: "Read this." }] });
  assert.equal(m[0].content[1].text, "Read this.\n\nMy allergies: peanuts");
  assert.throws(() => buildMessages({ image: "aGk=", allergies: "x".repeat(201), chat: [{ role: "user", text: "x" }] }));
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

test("grocery input validation", () => {
  assert.deepEqual(parseGroceryRequest({ items: [" milk ", "eggs"] }), { items: ["milk", "eggs"], allergies: "" });
  assert.throws(() => parseGroceryRequest({ items: [] }));
  assert.throws(() => parseGroceryRequest({ items: Array(16).fill("x") }));
  assert.throws(() => parseGroceryRequest({ items: ["milk"], allergies: 5 }));
  assert.deepEqual(parseItems({ items: ["bread"] }), ["bread"]);
  assert.throws(() => parseItems({ items: [""] }));
});

test("find input validation", () => {
  const ok = parseFindRequest({ mode: "guide", target: " Diet Coke ", frame: "aGk=" });
  assert.equal(ok.target, "Diet Coke");
  assert.equal(ok.reference, null);
  assert.throws(() => parseFindRequest({ mode: "dance", target: "x", frame: "aGk=" }));
  assert.throws(() => parseFindRequest({ mode: "verify", target: "", frame: "aGk=" }));
  assert.throws(() => parseFindRequest({ mode: "verify", target: "x", frame: "not jpeg!" }));
  assert.throws(() => parseFindRequest({ mode: "verify", target: "x", frame: "aGk=", reference: 5 }));
});
