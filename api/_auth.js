// Files starting with "_" in api/ are not deployed as routes.
import { createHash, timingSafeEqual } from "node:crypto";

const sha = (s) => createHash("sha256").update(String(s)).digest();
// Fails closed: with no expected passcode set, nobody gets in.
export const passcodeOk = (given, expected) => Boolean(expected) && timingSafeEqual(sha(given ?? ""), sha(expected));
