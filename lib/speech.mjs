import { allergenLabel, allergenState, cleanProfile, filterItems, judge } from "./menu.mjs";

export function joinSpoken(parts) {
  const p = parts.filter(Boolean);
  if (p.length === 0) return "";
  if (p.length === 1) return p[0];
  if (p.length === 2) return `${p[0]} and ${p[1]}`;
  return `${p.slice(0, -1).join(", ")}, and ${p[p.length - 1]}`;
}

export function num(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  if (Number.isInteger(n)) return String(n);
  return String(Math.round(n * 10) / 10);
}

function sentence(s) {
  const t = String(s ?? "").trim();
  if (!t) return "";
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

export function nutritionClause(item) {
  const parts = [];
  const calories = num(item?.calories);
  const protein = num(item?.protein);
  const sodium = num(item?.sodium);
  const sugar = num(item?.sugar);
  if (calories) parts.push(`${calories} calories`);
  if (protein) parts.push(`${protein} grams of protein`);
  if (sodium) parts.push(`${sodium} milligrams of sodium`);
  if (sugar && Number(item.sugar) >= 20) parts.push(`${sugar} grams of sugar`);
  if (!parts.length) return "No nutrition numbers are published for it.";
  let line = parts.join(", ");
  if (typeof item.sodium === "number" && item.sodium >= 1000) line += ", which is high in sodium";
  return sentence(line);
}

function presentLabels(item) {
  const fromList = (item?.allergens_present || []).map(allergenLabel);
  if (fromList.length) return [...new Set(fromList)];
  const obj = item?.allergens || {};
  return Object.keys(obj).filter((k) => obj[k] === true).map(allergenLabel);
}

/**
 * At most three spoken sentences. Allergen conflicts lead.
 * Never calls an item safe when the chain did not say.
 */
export function speakItem(item, profile) {
  const p = cleanProfile(profile);
  const verdict = judge(item, p);
  const name = item?.name || "This item";
  const place = item?.restaurant_name ? ` at ${item.restaurant_name}` : "";
  const lines = [];

  if (verdict.flag === "avoid") {
    lines.push(sentence(`Stop. ${name} contains ${joinSpoken(verdict.present.map(allergenLabel))}, which you asked to avoid`));
  } else if (verdict.flag === "diet" && verdict.diet) {
    lines.push(sentence(`${name}${place} is not marked ${verdict.diet}`));
  } else if (verdict.flag === "diet" && verdict.reason === "sodium") {
    lines.push(sentence(`${name}${place} is over your sodium limit`));
  } else if (verdict.flag === "diet" && verdict.reason === "protein") {
    lines.push(sentence(`${name}${place} is under 20 grams of protein`));
  } else if (verdict.unknown.length) {
    lines.push(sentence(`${name}${place}. The chain has not said whether it contains ${joinSpoken(verdict.unknown.map(allergenLabel))}`));
    lines.push("Do not treat it as safe.");
  } else if (p.avoid.length) {
    lines.push(sentence(`${name}${place}. The chain reports no ${joinSpoken(p.avoid.map(allergenLabel))}`));
  } else {
    lines.push(sentence(`${name}${place}`));
  }

  lines.push(nutritionClause(item));

  if (verdict.flag !== "avoid" && !verdict.unknown.length) {
    const contains = presentLabels(item);
    if (contains.length) lines.push(sentence(`Contains ${joinSpoken(contains)}`));
    else if (item?.status === "seasonal") lines.push("This is a seasonal item.");
    else if (item?.status === "unknown") lines.push("It may not be sold at every location.");
  }

  return lines.filter(Boolean).slice(0, 3).join(" ");
}

export function speakMenu(restaurant, items, profile) {
  const p = cleanProfile(profile);
  const active = (items || []).filter((item) => item && item.status !== "discontinued");
  const name = restaurant?.name || "This restaurant";
  const shown = filterItems(active, p);
  const hiddenUnknown = p.avoid.length
    ? active.filter((item) => judge(item, p).flag === "unknown").length
    : 0;
  let line = `${name} lists ${active.length} menu item${active.length === 1 ? "" : "s"}.`;
  if (p.avoid.length) {
    line += ` ${shown.length} ${shown.length === 1 ? "is" : "are"} reported free of ${joinSpoken(p.avoid.map(allergenLabel))}.`;
    if (hiddenUnknown) {
      line += ` ${hiddenUnknown} more ${hiddenUnknown === 1 ? "does" : "do"} not say, so ${hiddenUnknown === 1 ? "that one stays" : "those stay"} off the safe list.`;
    }
  } else if (p.diet === "vegan") {
    line += ` ${shown.length} ${shown.length === 1 ? "is" : "are"} marked vegan.`;
  } else if (p.diet === "vegetarian") {
    line += ` ${shown.length} ${shown.length === 1 ? "is" : "are"} marked vegetarian.`;
  }
  const top = shown
    .map((row) => row.item)
    .filter((item) => typeof item.protein === "number")
    .sort((a, b) => b.protein - a.protein || (a.calories ?? 9999) - (b.calories ?? 9999))[0];
  if (top) {
    const protein = num(top.protein);
    const calories = num(top.calories);
    line += ` Highest protein on this list is ${top.name}, ${protein} grams${calories ? `, ${calories} calories` : ""}.`;
  }
  const verified = active.filter((item) => item.verification?.verified && item.verification?.last_verified_at).length;
  if (verified) line += " Numbers were checked against the chain's own guide.";
  else if (active.length) line += " Confirm anything important with the restaurant. These numbers have not all been re-checked.";
  return line;
}

export function speakList(rows, offset = 0, page = 5) {
  const slice = (rows || []).slice(offset, offset + page);
  if (!slice.length) return { text: "Nothing in this list.", next: offset };
  const bits = slice.map(({ item }) => {
    const calories = num(item.calories);
    return `${item.name}${calories ? `, ${calories} calories` : ""}`;
  });
  const more = offset + slice.length < rows.length;
  const text = `${joinSpoken(bits)}.${more ? " There are more." : ""}`;
  return { text, next: offset + slice.length, more };
}

export function shortMeta(item, profile) {
  const verdict = judge(item, profile);
  const bits = [];
  const calories = num(item?.calories);
  if (calories) bits.push(`${calories} calories`);
  if (verdict.flag === "avoid") bits.push(`contains ${joinSpoken(verdict.present.map(allergenLabel))}`);
  else if (verdict.flag === "unknown") bits.push(`does not say about ${joinSpoken(verdict.unknown.map(allergenLabel))}`);
  else if (verdict.flag === "diet" && verdict.diet) bits.push(`not marked ${verdict.diet}`);
  else {
    const contains = presentLabels(item);
    if (contains.length) bits.push(`contains ${joinSpoken(contains)}`);
  }
  if (item?.status === "seasonal") bits.push("seasonal");
  return bits.join(" · ");
}

export function profileSummary(profile) {
  const p = cleanProfile(profile);
  const bits = [];
  if (p.avoid.length) bits.push(`Avoiding ${joinSpoken(p.avoid.map(allergenLabel))}`);
  if (p.diet === "vegan") bits.push("Vegan only");
  if (p.diet === "vegetarian") bits.push("Vegetarian only");
  if (p.lowerSodium) bits.push("600 milligrams of sodium or less");
  if (p.higherProtein) bits.push("20 grams of protein or more");
  if (p.health === "blood-pressure") bits.push("Watching sodium for blood pressure");
  if (p.health === "blood-sugar") bits.push("Watching sugar");
  if (p.health === "filling") bits.push("Wants a filling meal, with a warning if the salt is high");
  if (!bits.length) return "Not skipping any allergens yet.";
  return bits.join(". ") + ".";
}

export { allergenState };
