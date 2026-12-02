import Anthropic from "@anthropic-ai/sdk";
import { passcodeOk } from "./_auth.js";

const SYSTEM = `You read photos aloud for people with low vision. Your answer is spoken by text-to-speech, so:
- Plain sentences only. No markdown, lists, symbols or emoji. Spell out units ("milligrams", "every 6 hours").
- Lead with what matters most, in 3 short sentences or fewer. Then stop; the user can ask follow-ups.

What matters by item:
- Medicine: name, dose, how often, the daily maximum, and the most important warning.
- Nutrition label: serving size, calories, then anything notable (high sugar or sodium, allergens).
- Menu: what kind of food it is and the price range, then offer to read a section or find something specific.
- Anything else: say what it is and its key information.

Allergies: if the user lists allergies, your first sentence must say whether the item contains or may contain any of them, based on the ingredients or allergen statement in the photo ("Careful: this contains peanuts."). If those aren't visible in the photo, say you can't confirm it's safe and ask for a photo of the ingredient list. Never call an item safe from its name alone.

Safety: never guess a number you cannot read clearly. If a dose, price or amount is blurry, cut off or glared, say which part you can't read and ask for a closer photo. For medicine, if anything is unclear, suggest checking with a pharmacist.
For follow-up questions, answer only from what is visible in the photo, and say so when the photo doesn't show it.`;

// Client sends the photo once plus the chat so far; we rebuild the messages here so the browser can't send arbitrary API input.
export function buildMessages(body) {
  const { image, chat, allergies = "" } = body ?? {};
  if (typeof allergies !== "string" || allergies.length > 200) throw new Error("Invalid allergies");
  if (typeof image !== "string" || image.length > 4_000_000 || !/^[A-Za-z0-9+/]+=*$/.test(image)) throw new Error("Invalid image");
  if (!Array.isArray(chat) || chat.length % 2 !== 1 || chat.length > 21) throw new Error("Invalid chat");
  return chat.map((m, i) => {
    const role = i % 2 ? "assistant" : "user";
    if (m?.role !== role || typeof m.text !== "string" || !m.text.trim() || m.text.length > 4000) throw new Error("Invalid chat");
    return {
      role,
      content: i === 0
        ? [
            { type: "image", source: { type: "base64", media_type: "image/jpeg", data: image } },
            { type: "text", text: allergies.trim() ? `${m.text}\n\nMy allergies: ${allergies.trim()}` : m.text },
          ]
        : m.text,
    };
  });
}

let client;

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  if (!passcodeOk(req.headers["x-passcode"], process.env.APP_PASSCODE)) return res.status(401).json({ error: "Wrong passcode." });
  let messages;
  try {
    messages = buildMessages(req.body);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  client ??= new Anthropic(); // reads ANTHROPIC_API_KEY from Vercel env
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
    if (r.stop_reason === "refusal") return res.json({ text: "Sorry, I can't help with that one." });
    const text = r.content.filter((b) => b.type === "text").map((b) => b.text).join(" ").trim();
    res.json({ text: text || "I couldn't read anything. Try a closer photo." });
  } catch (e) {
    console.error(e);
    if (e instanceof Anthropic.RateLimitError) return res.status(429).json({ error: "I'm busy. Try again in a moment." });
    res.status(502).json({ error: "Something went wrong. Please try again." });
  }
}
