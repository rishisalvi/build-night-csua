import { test } from "node:test";
import assert from "node:assert/strict";
import { PLATE_WARNING, speakOrderPlan, suggestOrders } from "../lib/order.mjs";

const menu = [
  { name: "Chicken Sandwich", category: "Classic Chicken", calories: 420, protein: 29, sodium: 1470, sugar: 6, allergens: { peanuts: false, milk: true } },
  { name: "Grilled Chicken Nuggets", category: "Classic Chicken", calories: 70, protein: 13, sodium: 220, sugar: 0, allergens: { peanuts: false, milk: false } },
  { name: "Spicy Southwest Salad", category: "Salads", calories: 350, protein: 14, sodium: 210, sugar: 8, allergens: { peanuts: false, milk: false } },
  { name: "Cobb Salad", category: "Salads", calories: 290, protein: 12, sodium: 490, sugar: 7, allergens: { peanuts: false, milk: true } },
  { name: "Mystery Melt", category: "Classic Chicken", calories: 500, protein: 30, sodium: 400, sugar: 2, allergens: { peanuts: null } },
  { name: "Peanut Crunch", category: "Classic Chicken", calories: 400, protein: 20, sodium: 300, sugar: 1, allergens: { peanuts: true } },
  { name: "No Sodium Listed", category: "Classic Chicken", calories: 300, protein: 25, sugar: 1, allergens: { peanuts: false } },
  { name: "Avocado Lime Ranch Dressing", category: "Salad Dressings", calories: 310, protein: 1, sodium: 520, sugar: 2 },
  { name: "Chocolate Milkshake", category: "Desserts", calories: 590, protein: 13, sodium: 280, sugar: 80 },
];

test("blood pressure orders skip the high-sodium sandwich a calorie app would praise", () => {
  const plan = suggestOrders(menu, { avoid: ["peanuts"], health: "blood-pressure" });
  assert.ok(plan.picks.length >= 2);
  assert.ok(plan.picks.every((item) => item.sodium <= 800));
  assert.ok(plan.picks.every((item) => item.name !== "Chicken Sandwich"));
  assert.equal(plan.picks.some((item) => item.name === "Peanut Crunch"), false);
  assert.equal(plan.picks.some((item) => item.name === "Mystery Melt"), false);
  assert.equal(plan.picks.some((item) => item.name === "No Sodium Listed"), false);
  assert.equal(plan.trap.name, "Chicken Sandwich");
  const speech = speakOrderPlan("Chick-fil-A", plan, { avoid: ["peanuts"], health: "blood-pressure" });
  assert.match(speech, /I will not do that/);
  assert.match(speech, /1,?470 milligrams of sodium/);
  assert.match(speech, /I am not recommending it/);
  assert.match(speech, /dressing on the side/);
  assert.match(speech, /free of peanuts/);
  assert.match(speech, /You can tell the counter/);
  assert.match(speech, /published serving/);
  assert.doesNotMatch(speech, /Mystery Melt/);
});

test("a plate photo is refused instead of turned into a calorie number", () => {
  assert.match(PLATE_WARNING, /will not guess the calories/);
  assert.doesNotMatch(PLATE_WARNING, /\d/);
});

test("blood sugar orders skip the milkshake and stay with published sugar", () => {
  const plan = suggestOrders(menu, { health: "blood-sugar" });
  assert.ok(plan.picks.every((item) => item.sugar <= 12));
  assert.equal(plan.picks.some((item) => item.name === "Chocolate Milkshake"), false);
});
