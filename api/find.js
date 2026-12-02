import Anthropic from "@anthropic-ai/sdk";
import { passcodeOk } from "./_auth.js";

const SYSTEM = `You guide a blind or low-vision person's phone camera to one specific item among similar items (a shelf, a snack table, a cabinet).
The user names a target and may include a reference photo of it. You see one camera frame.

Mode "guide": find the target in the frame.
- direction: where the target is relative to the frame center: left, right, up, down, center, or none if it isn't visible. Pick the single biggest correction; "up"/"down" mean move the phone up/down.
- close_enough: true when the target is centered and fills a good part of the frame, so reaching straight ahead would touch it.
- say: one short spoken instruction, at most 12 words, e.g. "Move left, it's on the shelf below." or "Stop. It's right in front of you. Reach forward." If not visible, suggest where to sweep next.

Mode "verify": the user holds or points at one item. found = whether that item is the target. say: "Yes, this is ..." or "No, this is ...".

In both modes, watch for look-alikes: if a visible item could be confused with the target (same brand, different flavor or size), name the difference in "lookalike" (e.g. "The red can is regular Coke, not Diet"). Otherwise null.
Never claim a match you are unsure of; say what you can't tell instead.`;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["found", "direction", "close_enough", "say", "lookalike"],
  properties: {
    found: { type: "boolean" },
    direction: { type: "string", enum: ["left", "right", "up", "down", "center", "none"] },
    close_enough: { type: "boolean" },
    say: { type: "string" },
    lookalike: { type: ["string", "null"] },
  },
};

const isJpeg = (s) => typeof s === "string" && s.length > 0 && s.length <= 3_000_000 && /^[A-Za-z0-9+/]+=*$/.test(s);

export function parseFindRequest(body) {
  const { mode, target, frame, reference = null } = body ?? {};
  if (mode !== "guide" && mode !== "verify") throw new Error("Invalid mode");
  if (typeof target !== "string" || !target.trim() || target.length > 120) throw new Error("Say what you're looking for (under 120 characters).");
  if (!isJpeg(frame)) throw new Error("Invalid camera frame");
  if (reference !== null && !isJpeg(reference)) throw new Error("Invalid reference photo");
  return { mode, target: target.trim(), frame, reference };
}

const img = (data) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } });

let client;

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  if (!passcodeOk(req.headers["x-passcode"], process.env.APP_PASSCODE)) return res.status(401).json({ error: "Wrong passcode." });
  let input;
  try {
    input = parseFindRequest(req.body);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  const content = [];
  if (input.reference) content.push({ type: "text", text: "Reference photo of the target:" }, img(input.reference));
  content.push({ type: "text", text: "Camera frame:" }, img(input.frame), { type: "text", text: `Mode: ${input.mode}\nTarget: ${input.target}` });

  client ??= new Anthropic();
  try {
    const r = await client.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 4000,
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } }, // low effort: each guidance step must come back fast
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      messages: [{ role: "user", content }],
    });
    if (r.stop_reason === "refusal") return res.status(502).json({ error: "Couldn't check that. Try again." });
    res.json(JSON.parse(r.content.find((b) => b.type === "text")?.text ?? "{}"));
  } catch (e) {
    console.error(e);
    if (e instanceof Anthropic.RateLimitError) return res.status(429).json({ error: "Busy. Try again in a moment." });
    res.status(502).json({ error: "Something went wrong. Please try again." });
  }
}
