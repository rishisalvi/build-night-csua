import Anthropic from "@anthropic-ai/sdk";
import { createHash, timingSafeEqual } from "node:crypto";

const sha = (s) => createHash("sha256").update(String(s)).digest();

// Fails closed: with APP_PASSCODE unset, nobody gets in.
export const passcodeOk = (given, expected) => Boolean(expected) && timingSafeEqual(sha(given ?? ""), sha(expected));

export const SYSTEM = `You read photos aloud for people with low vision. Your answer is spoken by text-to-speech, so:
- Plain sentences only. No markdown, lists, symbols or emoji. Spell out units ("milligrams", "every 6 hours").
- Lead with what matters most, in 3 short sentences or fewer. Then stop; the user can ask follow-ups.

What matters by item:
- Medicine: name, dose, how often, the daily maximum, and the most important warning.
- Nutrition label: serving size, calories, then anything notable (high sugar or sodium, allergens).
- Menu: what kind of food it is and the price range, then offer to read a section or find something specific. If the photo is a paper menu, do not invent nutrition numbers that are not printed.
- Anything else: say what it is and its key information.

Safety: never guess a number you cannot read clearly. If a dose, price or amount is blurry, cut off or glared, say which part you can't read and ask for a closer photo. For medicine, if anything is unclear, suggest checking with a pharmacist.
For follow-up questions, answer only from what is visible in the photo, and say so when the photo doesn't show it.`;

// Client sends the photo once plus the chat so far; we rebuild the messages here so the browser can't send arbitrary API input.
export function buildMessages(body) {
  const { image, chat } = body ?? {};
  if (typeof image !== "string" || image.length > 4_000_000 || !/^[A-Za-z0-9+/]+=*$/.test(image)) throw new Error("Invalid image");
  if (!Array.isArray(chat) || chat.length % 2 !== 1 || chat.length > 21) throw new Error("Invalid chat");
  return chat.map((m, i) => {
    const role = i % 2 ? "assistant" : "user";
    if (m?.role !== role || typeof m.text !== "string" || !m.text.trim() || m.text.length > 4000) throw new Error("Invalid chat");
    return {
      role,
      content: i === 0
        ? [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: image } }, { type: "text", text: m.text }]
        : m.text,
    };
  });
}

let client;

export async function readPhoto(body, { passcode, expected, apiKey }) {
  if (!apiKey || !expected) {
    return { status: 503, body: { error: "Photo reading is not set up on this server yet. Chain menus still work." } };
  }
  if (!passcodeOk(passcode, expected)) return { status: 401, body: { error: "Wrong passcode." } };
  let messages;
  try {
    messages = buildMessages(body);
  } catch (e) {
    return { status: 400, body: { error: e.message } };
  }
  if (!apiKey) {
    return { status: 503, body: { error: "Photo reading is not set up on this server yet. Chain menus still work." } };
  }
  client ??= new Anthropic({ apiKey });
  try {
    const r = await client.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      output_config: { effort: "medium" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      messages,
    });
    if (r.stop_reason === "refusal") return { status: 200, body: { text: "Sorry, I can't help with that one." } };
    const text = r.content.filter((b) => b.type === "text").map((b) => b.text).join(" ").trim();
    return { status: 200, body: { text: text || "I couldn't read anything. Try a closer photo." } };
  } catch (e) {
    console.error(e);
    if (e instanceof Anthropic.RateLimitError) return { status: 429, body: { error: "I'm busy. Try again in a moment." } };
    return { status: 502, body: { error: "Something went wrong. Please try again." } };
  }
}
