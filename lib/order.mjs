import { allergenLabel, cleanProfile, filterItems } from "./menu.mjs";
import { joinSpoken, num } from "./speech.mjs";

const NOT_A_MEAL = /sauce|dressing|beverage|coffee|tea|soda|cola|sprite|lemonade|milkshake|cookie|brownie|float|frosted|syrup|juice|water|sunjoy|shake|parfait|ice cream|icedream/i;

/** A photo of a finished plate cannot see oil, sauce, dressing, or the real portion. */
export const PLATE_WARNING = "I will not guess the calories from a photo of a plate. Photo calorie apps miss oil, sauce, dressing, and portion size, and the same meal photographed twice can come back with two different numbers. If this is a chain restaurant, tell me the name and I will read the numbers the restaurant published.";

function isOrderableMeal(item) {
  const blob = `${item?.category || ""} ${item?.name || ""}`;
  if (NOT_A_MEAL.test(blob)) return false;
  if (/kid/i.test(item?.category || "")) return false;
  return true;
}

function hasCount(item, key) {
  return typeof item?.[key] === "number" && Number.isFinite(item[key]);
}

/**
 * Pick meals from published chain numbers only.
 * A missing sodium or sugar value is skipped. It is never treated as zero.
 */
export function suggestOrders(items, profile) {
  const p = cleanProfile(profile);
  const goal = p.health;
  const safeMeals = filterItems(items, p)
    .map((row) => row.item)
    .filter((item) => isOrderableMeal(item) && hasCount(item, "calories") && hasCount(item, "protein"));

  let pool = safeMeals;
  let compare = (a, b) => b.protein - a.protein || a.calories - b.calories;
  if (goal === "blood-pressure") {
    pool = safeMeals.filter((item) => hasCount(item, "sodium") && item.sodium <= 800 && item.protein >= 10);
    compare = (a, b) => a.sodium - b.sodium || b.protein - a.protein;
  } else if (goal === "blood-sugar") {
    pool = safeMeals.filter((item) => hasCount(item, "sugar") && item.sugar <= 12 && item.protein >= 10);
    compare = (a, b) => a.sugar - b.sugar || b.protein - a.protein;
  } else {
    pool = safeMeals.filter((item) => item.protein >= 15);
  }

  const picks = [...pool].sort(compare).slice(0, 3);
  const trap = goal === "filling"
    ? null
    : [...safeMeals]
      .filter((item) => hasCount(item, "sodium") && item.sodium >= 1000 && item.protein >= 25)
      .sort((a, b) => b.protein - a.protein || b.sodium - a.sodium)[0] || null;

  const dressings = (items || [])
    .filter((item) => /dressing/i.test(item?.category || "") && hasCount(item, "sodium") && hasCount(item, "calories"))
    .sort((a, b) => b.sodium - a.sodium);
  const addon = dressings[0] ? { worst: dressings[0], mildest: [...dressings].sort((a, b) => a.sodium - b.sodium)[0] } : null;

  return { goal, picks, trap, addon };
}

function itemLine(item, goal) {
  const calories = num(item.calories);
  const protein = num(item.protein);
  const sodium = num(item.sodium);
  const sugar = num(item.sugar);
  const bits = [`${item.name}`];
  if (calories) bits.push(`${calories} calories`);
  if (protein) bits.push(`${protein} grams of protein`);
  if (goal === "blood-pressure" && sodium) bits.push(`${sodium} milligrams of sodium`);
  if (goal === "blood-sugar" && sugar != null) bits.push(`${sugar} grams of sugar`);
  if (goal === "filling" && sodium && item.sodium >= 800) bits.push(`${sodium} milligrams of sodium, which is high`);
  if (item.calories < 200) bits.push("that is the published serving, which may be smaller than a full order");
  return bits.join(", ");
}

export function speakOrderPlan(restaurantName, plan, profile) {
  const p = cleanProfile(profile);
  const place = restaurantName || "This restaurant";
  const lines = [
    `A photo calorie app would guess one number for a plate at ${place}. It would miss the sauce, the dressing, and the real portion. I will not do that.`,
    `These choices use numbers ${place} published.`,
  ];
  if (p.avoid.length) {
    lines.push(`I only included dishes the chain reports as free of ${joinSpoken(p.avoid.map(allergenLabel))}. If the chain did not say, I left the dish off.`);
  }
  if (!plan.picks.length) {
    lines.push("I could not find a meal that meets this and still has published numbers. I will not invent one.");
    return lines.join(" ");
  }
  const rank = ["First", "Second", "Third"];
  plan.picks.forEach((item, index) => {
    lines.push(`${rank[index]}: ${itemLine(item, plan.goal)}.`);
  });
  if (plan.trap && !plan.picks.some((item) => item.name === plan.trap.name)) {
    const sodium = num(plan.trap.sodium);
    const protein = num(plan.trap.protein);
    const calories = num(plan.trap.calories);
    lines.push(`A calorie tracker would like ${plan.trap.name} because it has ${protein} grams of protein and ${calories} calories. ${place} lists it at ${sodium} milligrams of sodium. I am not recommending it.`);
  }
  const mentionsSalad = plan.picks.some((item) => /salad/i.test(`${item.category || ""} ${item.name || ""}`));
  if (plan.goal === "blood-pressure" && mentionsSalad && plan.addon?.worst) {
    const worst = plan.addon.worst;
    lines.push(`Ask for the dressing on the side. ${worst.name} adds ${num(worst.sodium)} milligrams of sodium and ${num(worst.calories)} calories. A photo of the finished salad cannot separate that from the greens.`);
  }
  const first = plan.picks[0];
  const allergy = p.avoid.length ? ` I need to avoid ${joinSpoken(p.avoid.map(allergenLabel))}.` : "";
  lines.push(`You can tell the counter: ${first.name}, please.${allergy}`);
  return lines.join(" ");
}
