import { test } from "node:test";
import assert from "node:assert/strict";
import { daysLeft, isFresh, DEVICE_TTL_MS } from "../lib/fresh.mjs";
import {
  allergenState,
  buildSearchQuery,
  categoriesOf,
  filterItems,
  interpretMenu,
  matchRestaurants,
  prioritizeFood,
  safeSlug,
} from "../lib/menu.mjs";
import { speakItem, speakMenu } from "../lib/speech.mjs";

const now = Date.parse("2026-12-01T12:00:00Z");

const fries = {
  name: "Waffle Fries",
  restaurant_name: "Chick-fil-A",
  category: "Sides",
  calories: 420,
  protein: 5,
  sodium: 240,
  sugar: 1,
  vegan: true,
  status: "active",
  allergens: { milk: null, eggs: null, fish: null, shellfish: null, wheat: false, peanuts: false, gluten: false, soy: false, tree_nuts: false, sesame: false },
};

const sauce = {
  name: "Mystery Sauce",
  restaurant_name: "Chick-fil-A",
  category: "Sauces",
  calories: 140,
  protein: 0,
  sodium: 300,
  status: "active",
  allergens: { gluten: null, wheat: false, peanuts: false, milk: false },
};

const sandwich = {
  name: "Grilled Chicken Sandwich",
  restaurant_name: "Chick-fil-A",
  category: "Entrées",
  calories: 390,
  protein: 28,
  sodium: 780,
  sugar: 9,
  status: "active",
  allergens: { milk: true, eggs: false, wheat: true, gluten: null, peanuts: false, tree_nuts: false, soy: false, fish: false, shellfish: false, sesame: false },
  allergens_present: ["wheat", "milk"],
  verification: { verified: true, last_verified_at: "2026-11-25T00:00:00.000Z" },
};

test("a saved menu expires after 30 days and not before", () => {
  assert.equal(isFresh(now - DEVICE_TTL_MS + 1000, now), true);
  assert.equal(isFresh(now - DEVICE_TTL_MS - 1, now), false);
  assert.equal(daysLeft(now - 2 * 24 * 60 * 60 * 1000, now) > 20, true);
  assert.equal(daysLeft(now - DEVICE_TTL_MS - 1, now), 0);
});

test("wheat counts as gluten, and a missing allergen is not a no", () => {
  assert.equal(allergenState(sandwich, "gluten"), "present");
  assert.equal(allergenState(sandwich, "peanuts"), "absent");
  assert.equal(allergenState(fries, "milk"), "absent");
  assert.equal(allergenState(fries, "gluten"), "absent");
  assert.equal(allergenState(sauce, "gluten"), "unknown");
  assert.equal(allergenState({ vegan: true, allergens: { milk: true } }, "milk"), "present");
});

test("unsafe and unstated items stay off the safe list until asked by name", () => {
  const items = [fries, sandwich, sauce];
  const safe = filterItems(items, { avoid: ["gluten"] });
  assert.deepEqual(safe.map((row) => row.item.name), ["Waffle Fries"]);
  const asked = filterItems(items, { avoid: ["milk"] }, { query: "grilled" });
  assert.equal(asked.length, 1);
  assert.equal(asked[0].flag, "avoid");
});

test("speech leads with a stop for a real conflict and never calls unknown safe", () => {
  const hit = speakItem(sandwich, { avoid: ["milk"] });
  assert.match(hit, /^Stop\./);
  assert.match(hit, /contains milk/);
  const gap = speakItem(sauce, { avoid: ["gluten"] });
  assert.match(gap, /has not said whether it contains gluten/);
  assert.match(gap, /Do not treat it as safe/);
  assert.doesNotMatch(gap, /reports no gluten/);
  const clear = speakItem(sandwich, { avoid: ["peanuts"] });
  assert.match(clear, /reports no peanuts/);
  assert.match(clear, /390 calories/);
  assert.match(clear, /Contains wheat and milk/);
});

test("menu summary counts only items the chain marked safe", () => {
  const text = speakMenu({ name: "Chick-fil-A" }, [fries, sandwich], { avoid: ["peanuts", "tree_nuts"] });
  assert.match(text, /lists 2 menu items/);
  assert.match(text, /2 are reported free of peanuts and tree nuts/);
  assert.match(text, /Grilled Chicken Sandwich/);
});

test("restaurant names survive punctuation and accents", () => {
  const chains = [
    { name: "McDonald's", slug: "mcdonalds", rank: 1 },
    { name: "Chick-fil-A", slug: "chick-fil-a", rank: 3 },
    { name: "Taco Bell", slug: "taco-bell", rank: 4 },
  ];
  assert.equal(matchRestaurants(chains, "chick fil a")[0].slug, "chick-fil-a");
  assert.equal(matchRestaurants(chains, "mcdonalds")[0].slug, "mcdonalds");
  assert.equal(matchRestaurants(chains, "")[0].slug, "mcdonalds");
  assert.equal(interpretMenu("what should I order", ["Entrées"]).type, "order");
  assert.equal(interpretMenu("what's on the menu", ["Entrées"]).type, "summary");
  assert.deepEqual(interpretMenu("read the entrees", ["Entrées"]), { type: "category", category: "Entrées" });
  assert.equal(interpretMenu("grilled chicken", ["Entrées"]).type, "find-item");
});

test("main dishes come before breakfast and drinks", () => {
  const items = [
    { name: "Soda", category: "Beverages", status: "active", protein: 0 },
    { name: "Rolls", category: "Sides", status: "active", protein: 6 },
    { name: "Biscuit", category: "Breakfast", status: "active", protein: 15 },
    { name: "Wrap", category: "Entrées", status: "active", protein: 42 },
    { name: "Soup", category: "Entrées", status: "active", protein: 10 },
  ];
  assert.equal(categoriesOf(items)[0], "Entrées");
  const rows = prioritizeFood(items.map((item) => ({ item })));
  assert.deepEqual(rows.map((row) => row.item.name), ["Wrap", "Soup", "Biscuit", "Rolls", "Soda"]);
});

test("search proxy rejects paths and unbounded queries", () => {
  assert.equal(safeSlug("../etc/passwd"), null);
  assert.equal(safeSlug("chick-fil-a"), "chick-fil-a");
  assert.equal(buildSearchQuery({ q: "chicken", restaurant: "../x" }).error, "Unknown restaurant.");
  const ok = buildSearchQuery({ q: "  chicken bowl  ", max_calories: "500", limit: "15" });
  assert.match(ok.query, /q=chicken\+bowl/);
  assert.match(ok.query, /max_calories=500/);
  assert.equal(buildSearchQuery({}).error, "Say a restaurant or a dish.");
});
