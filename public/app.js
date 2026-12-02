import { daysLeft, DEVICE_TTL_MS, isFresh } from "/lib/fresh.mjs";
import { categoriesOf, cleanProfile, filterItems, interpretMenu, matchRestaurants, prioritizeFood } from "/lib/menu.mjs";
import { joinSpoken, profileSummary, shortMeta, speakItem, speakList, speakMenu } from "/lib/speech.mjs";
import { PLATE_WARNING, speakOrderPlan, suggestOrders } from "/lib/order.mjs";

const $ = (id) => document.getElementById(id);
const statusText = $("status-text");
const speakBox = $("speak");

let profile = loadProfile();
let restaurantRecord = null;
let menuRecord = null;
let menuSlug = "";
let category = "All";
let includeUnknown = false;
let dishQuery = "";
let listOffset = 0;
let currentRows = [];
let openToken = 0;
let pickedItem = null;

speakBox.checked = localStorage.getItem("speak") !== "off";
speakBox.onchange = () => localStorage.setItem("speak", speakBox.checked ? "on" : "off");

function say(text) {
  if (!text || !speakBox.checked || !window.speechSynthesis) return;
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "en-US";
  speechSynthesis.speak(utterance);
}
const unlockSpeech = () => { if (window.speechSynthesis) speechSynthesis.speak(new SpeechSynthesisUtterance("")); };
document.addEventListener("pointerdown", unlockSpeech, { once: true });

function setStatus(text, isError = false) {
  statusText.textContent = text || "";
  $("status").hidden = !text;
  $("status").classList.toggle("error", Boolean(isError && text));
  document.body.toggleAttribute("data-busy", Boolean(text) && !isError);
}
function showDetail(text, { scroll = false } = {}) {
  $("detail").textContent = text || "";
  if (scroll && text) {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    $("detail").scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "nearest" });
  }
}
function setBanner() {
  const offline = !navigator.onLine;
  $("banner").textContent = offline
    ? "You're offline. Menus you already opened on this phone still read. The camera needs a connection."
    : "";
}

function loadProfile() {
  try {
    return cleanProfile(JSON.parse(localStorage.getItem("read-it-profile") || "{}"));
  } catch {
    return cleanProfile({});
  }
}
function saveProfile() {
  const avoid = [...document.querySelectorAll("#avoid-list input:checked")].map((input) => input.value);
  const diet = document.querySelector("input[name=diet]:checked")?.value || "any";
  profile = cleanProfile({
    avoid,
    diet,
    lowerSodium: $("lower-sodium").checked,
    higherProtein: $("higher-protein").checked,
    health: document.querySelector("input[name=health]:checked")?.value || "blood-pressure",
  });
  localStorage.setItem("read-it-profile", JSON.stringify(profile));
  $("diet-summary").textContent = profileSummary(profile);
}
function reflectProfile() {
  for (const input of document.querySelectorAll("#avoid-list input")) input.checked = profile.avoid.includes(input.value);
  const diet = document.querySelector(`input[name=diet][value="${profile.diet}"]`) || document.querySelector("input[name=diet][value=any]");
  diet.checked = true;
  $("lower-sodium").checked = profile.lowerSodium;
  $("higher-protein").checked = profile.higherProtein;
  const health = document.querySelector(`input[name=health][value="${profile.health}"]`) || document.querySelector("input[name=health][value=blood-pressure]");
  if (health) health.checked = true;
  $("diet-summary").textContent = profileSummary(profile);
}

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("read-it", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("kv");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function kvGet(key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction("kv", "readonly").objectStore("kv").get(key);
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(request.error);
  });
}
async function kvSet(key, value) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("kv", "readwrite");
    tx.objectStore("kv").put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
async function kvEntries(prefix) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction("kv", "readonly").objectStore("kv").getAllKeys();
    request.onerror = () => reject(request.error);
    request.onsuccess = async () => {
      const keys = request.result.filter((key) => String(key).startsWith(prefix));
      const rows = [];
      for (const key of keys) rows.push([key, await kvGet(key)]);
      resolve(rows);
    };
  });
}

function rowButton(title, meta, onClick, warn = false) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = warn ? "row warn" : "row";
  const name = document.createElement("span");
  name.className = "name";
  name.textContent = title;
  const sub = document.createElement("span");
  sub.className = "meta";
  sub.textContent = meta;
  button.append(name, sub);
  button.addEventListener("click", () => { unlockSpeech(); onClick(); });
  return button;
}
function fill(node, nodes) {
  node.replaceChildren(...nodes);
}

function showHome() {
  menuSlug = "";
  $("menu-view").hidden = true;
  $("home").hidden = false;
  $("detail").textContent = "";
  $("sizes").replaceChildren();
  $("read-ingredients").hidden = true;
}
function showMenu() {
  $("home").hidden = true;
  $("menu-view").hidden = false;
  $("menu-title").focus();
}

async function savedMenus() {
  const rows = await kvEntries("menu:US:");
  return rows
    .map(([key, record]) => ({ key, record }))
    .filter(({ record }) => record && isFresh(record.fetchedAt, Date.now(), DEVICE_TTL_MS) && record.body?.restaurant?.name);
}
async function renderSaved() {
  const saved = await savedMenus();
  $("saved-block").hidden = saved.length === 0;
  fill($("saved-list"), saved.map(({ record }) => rowButton(
    record.body.restaurant.name,
    `Saved for ${daysLeft(record.fetchedAt)} more day${daysLeft(record.fetchedAt) === 1 ? "" : "s"}`,
    () => openRestaurant(record.body.restaurant.slug, { preferCache: true }),
  )));
}

function renderRestaurantList(chains, { announce = false, query = "" } = {}) {
  const matched = matchRestaurants(chains, query, query ? 8 : 12);
  const nodes = matched.map((restaurant) => rowButton(
    restaurant.name,
    `${restaurant.item_count || "Some"} menu items`,
    () => openRestaurant(restaurant.slug),
  ));
  if (query.trim().length >= 3) {
    const search = document.createElement("button");
    search.type = "button";
    search.className = "ghost";
    search.textContent = `Search every chain for “${query.trim().slice(0, 80)}”`;
    search.addEventListener("click", () => { unlockSpeech(); searchDishes(query.trim()); });
    nodes.push(search);
  }
  if (!nodes.length) {
    const empty = document.createElement("p");
    empty.className = "fine";
    empty.textContent = navigator.onLine
      ? "No chain by that name. Try the dish search, or photograph the menu."
      : "That menu isn't on this phone. Connect, or photograph a paper menu when you're back online.";
    nodes.push(empty);
  }
  fill($("home-list"), nodes);
  if (announce) {
    const names = matched.slice(0, 4).map((restaurant) => restaurant.name);
    const text = names.length
      ? `${matched.length} restaurant${matched.length === 1 ? "" : "s"}. ${joinSpoken(names)}.`
      : "No restaurant by that name.";
    setStatus("");
    say(text);
  }
}

async function loadRestaurants() {
  const key = "restaurants:US";
  const cached = await kvGet(key);
  if (cached && isFresh(cached.fetchedAt, Date.now(), DEVICE_TTL_MS)) {
    restaurantRecord = cached;
    renderRestaurantList(cached.body.restaurants || []);
  } else {
    setStatus("Loading chains…");
  }
  if (!navigator.onLine) {
    setStatus(restaurantRecord ? "" : "You're offline, and no chain list is saved on this phone yet.", !restaurantRecord);
    return;
  }
  try {
    const response = await fetch("/api/restaurants?market=US");
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load restaurants.");
    restaurantRecord = { fetchedAt: data.fetchedAt, body: data.list };
    await kvSet(key, restaurantRecord);
    if (!menuSlug) renderRestaurantList(restaurantRecord.body.restaurants || []);
    setStatus("");
  } catch (error) {
    if (!restaurantRecord) setStatus(error.message || "Could not load restaurants.", true);
    else setStatus("");
  }
}

function visibleRows() {
  const items = menuRecord?.body?.items || [];
  const rows = filterItems(items, profile, { category, query: dishQuery, includeUnknown });
  if (category === "All" && !dishQuery) return prioritizeFood(rows);
  return rows;
}

function renderMenu() {
  const body = menuRecord?.body;
  if (!body?.restaurant) return;
  const restaurant = body.restaurant;
  $("menu-title").textContent = restaurant.name;
  const left = daysLeft(menuRecord.fetchedAt);
  const verified = (body.items || []).filter((item) => item.verification?.verified).length;
  const bits = [`On this phone for ${left} more day${left === 1 ? "" : "s"}`];
  if (verified) bits.push(`${verified} items checked against the chain's guide`);
  else bits.push("Confirm important numbers with the restaurant");
  $("menu-meta").textContent = bits.join(". ") + ".";
  if (restaurant.url && String(restaurant.url).startsWith("https://healthyfastfood.org/")) {
    $("credit").href = restaurant.url;
  }

  const categories = categoriesOf(body.items || []);
  const chips = ["All", ...categories].map((name) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "chip";
    const filtered = profile.avoid.length || profile.diet !== "any" || profile.lowerSodium || profile.higherProtein;
    button.textContent = name === "All" ? (filtered ? "All safe dishes" : "All dishes") : name;
    button.setAttribute("aria-pressed", String(normCategory(name) === normCategory(category)));
    button.addEventListener("click", () => {
      unlockSpeech();
      category = name;
      dishQuery = "";
      listOffset = 0;
      pickedItem = null;
      renderMenu();
    });
    return button;
  });
  fill($("cats"), chips);
  $("unknown-toggle").hidden = profile.avoid.length === 0;
  $("unknown-toggle").setAttribute("aria-pressed", String(includeUnknown));
  $("unknown-toggle").textContent = includeUnknown ? "Hide dishes that don't say" : "Include dishes that don't say";

  currentRows = visibleRows();
  const nodes = currentRows.map((row) => rowButton(
    row.item.name,
    shortMeta(row.item, profile) || row.item.category || "",
    () => selectItem(row.item),
    row.flag === "avoid" || row.flag === "unknown",
  ));
  if (!nodes.length) {
    const empty = document.createElement("p");
    empty.className = "fine";
    empty.textContent = dishQuery
      ? "No dish by that name on this menu."
      : "Nothing on this list matches your allergies and diet. Try another section, or include dishes that don't say.";
    nodes.push(empty);
  }
  fill($("item-list"), nodes);
  $("read-list").textContent = "Read this list";
  listOffset = 0;
  if (!pickedItem) {
    $("detail").textContent = "";
    $("sizes").replaceChildren();
    $("read-ingredients").hidden = true;
  }
}

function normCategory(value) {
  return value === "All" ? "All" : value;
}

function selectItem(item) {
  pickedItem = item;
  const text = speakItem(item, profile);
  showDetail(text, { scroll: true });
  say(text);
  const sizes = (item.variants || []).filter((variant) => variant && variant.name);
  fill($("sizes"), sizes.slice(0, 8).map((variant) => rowButton(
    variant.name,
    [variant.calories != null ? `${variant.calories} calories` : "", variant.protein != null ? `${variant.protein} grams of protein` : ""].filter(Boolean).join(" · "),
    () => {
      const spoken = speakItem({ ...item, ...variant, name: `${item.name}, ${variant.name}`, variants: [] }, profile);
      showDetail(spoken, { scroll: true });
      say(spoken);
    },
  )));
  $("read-ingredients").hidden = !item.ingredients;
  $("read-ingredients").onclick = () => {
    unlockSpeech();
    const text = `${item.name}. Ingredients. ${item.ingredients}`;
    showDetail(text, { scroll: true });
    say(text);
  };
}

async function openRestaurant(slug, { preferCache = false, speak = true } = {}) {
  const token = ++openToken;
  menuSlug = slug;
  category = "All";
  dishQuery = "";
  includeUnknown = false;
  pickedItem = null;
  listOffset = 0;
  const key = `menu:US:${slug}`;
  const cached = await kvGet(key);
  let announced = false;
  if (cached && isFresh(cached.fetchedAt, Date.now(), DEVICE_TTL_MS)) {
    menuRecord = cached;
    showMenu();
    renderMenu();
    const summary = speakMenu(cached.body.restaurant, cached.body.items, profile);
    showDetail(summary, { scroll: true });
    if (speak) say(summary);
    announced = true;
    setStatus("");
    if (preferCache || !navigator.onLine) return;
  } else if (!navigator.onLine) {
    setStatus("That menu isn't saved on this phone, and you're offline.", true);
    say(statusText.textContent);
    return;
  } else {
    setStatus("Finding the menu…");
    say("Finding the menu");
    showMenu();
    $("menu-title").textContent = "Finding the menu";
  }
  try {
    const response = await fetch(`/api/menus/${encodeURIComponent(slug)}?market=US`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not open that menu.");
    if (token !== openToken) return;
    menuRecord = { fetchedAt: data.fetchedAt, body: data.menu };
    await kvSet(key, menuRecord);
    if ($("menu-view").hidden) showMenu();
    renderMenu();
    setStatus("");
    await renderSaved();
    const summary = speakMenu(menuRecord.body.restaurant, menuRecord.body.items, profile);
    showDetail(summary, { scroll: true });
    if (speak && !announced) say(summary);
  } catch (error) {
    if (token !== openToken) return;
    if (!menuRecord || menuRecord.body?.restaurant?.slug !== slug) {
      setStatus(error.message || "Could not open that menu.", true);
      say(statusText.textContent);
    }
  }
}

async function searchDishes(query) {
  if (!navigator.onLine) {
    setStatus("Dish search needs a connection. Saved menus on this phone still work.", true);
    say(statusText.textContent);
    return;
  }
  setStatus("Searching dishes…");
  say("Searching dishes");
  const params = new URLSearchParams({ q: query, market: "US", limit: "15" });
  if (profile.avoid.length) params.set("exclude_allergen", profile.avoid.join(","));
  if (profile.diet === "vegan" || profile.diet === "vegetarian") params.set("diet", profile.diet);
  if (profile.lowerSodium) params.set("max_sodium", "600");
  if (profile.higherProtein) params.set("min_protein", "20");
  try {
    const response = await fetch(`/api/search?${params}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Dish search failed.");
    const items = data.result?.items || [];
    setStatus("");
    const nodes = items.map((item) => rowButton(
      item.name,
      `${item.restaurant_name || "Chain"} · ${item.calories != null ? `${item.calories} calories` : "calories not listed"}. Open the menu to check allergens.`,
      () => openRestaurant(item.restaurant_slug),
    ));
    if (!nodes.length) {
      const empty = document.createElement("p");
      empty.className = "fine";
      empty.textContent = "No chain dish matched. Try a restaurant name, or photograph the menu.";
      nodes.push(empty);
    }
    showHome();
    fill($("home-list"), nodes);
    say(items.length ? `${items.length} dishes. ${joinSpoken(items.slice(0, 3).map((item) => item.name))}.` : "No dish matched.");
  } catch (error) {
    setStatus(error.message || "Dish search failed.", true);
    say(statusText.textContent);
  }
}

function readCurrentList() {
  const page = speakList(currentRows, listOffset, 5);
  if (!page.more) listOffset = 0;
  else listOffset = page.next;
  $("read-list").textContent = page.more ? "Keep reading" : "Read this list";
  showDetail(page.text, { scroll: true });
  say(page.text);
}

function applyVoice(transcript) {
  const command = interpretMenu(transcript, categoriesOf(menuRecord?.body?.items || []));
  if (command.type === "order") {
    helpOrder();
    return;
  }
  if (command.type === "summary") {
    const text = speakMenu(menuRecord.body.restaurant, menuRecord.body.items, profile);
    showDetail(text, { scroll: true });
    say(text);
    return;
  }
  if (command.type === "read-list") {
    listOffset = 0;
    readCurrentList();
    return;
  }
  if (command.type === "category") {
    category = command.category;
    dishQuery = "";
    listOffset = 0;
    renderMenu();
    say(`${category}. ${currentRows.length} dishes.`);
    return;
  }
  dishQuery = command.query || "";
  category = "All";
  listOffset = 0;
  renderMenu();
  say(currentRows.length ? `${currentRows.length} matching dishes.` : "No dish by that name on this menu.");
}

function listen(onText) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    setStatus("This browser has no speech recognition. You can type instead.", true);
    say(statusText.textContent);
    return;
  }
  unlockSpeech();
  if (window.speechSynthesis) speechSynthesis.cancel();
  const rec = new SR();
  rec.lang = "en-US";
  rec.onresult = (event) => onText(event.results[0][0].transcript);
  rec.onerror = () => { setStatus("I didn't catch that. Try again.", true); say(statusText.textContent); };
  rec.onend = () => { if (statusText.textContent === "Listening…") setStatus(""); };
  setStatus("Listening…");
  rec.start();
}

$("find").addEventListener("submit", (event) => {
  event.preventDefault();
  unlockSpeech();
  const query = $("find-q").value;
  const chains = restaurantRecord?.body?.restaurants || [];
  renderRestaurantList(chains, { announce: true, query });
});
$("find-mic").addEventListener("click", () => listen((text) => {
  $("find-q").value = text;
  $("find").requestSubmit();
}));
$("diet-open").addEventListener("click", () => { $("diet").hidden = !$("diet").hidden; });
$("diet-done").addEventListener("click", () => {
  unlockSpeech();
  saveProfile();
  $("diet").hidden = true;
  if (menuSlug && menuRecord) {
    const previous = pickedItem;
    renderMenu();
    if (previous) {
      const still = (menuRecord.body.items || []).find((item) => item.slug === previous.slug) || previous;
      selectItem(still);
    } else {
      const text = speakMenu(menuRecord.body.restaurant, menuRecord.body.items, profile);
      showDetail(text, { scroll: true });
      say(text);
    }
  } else {
    say($("diet-summary").textContent);
  }
});
for (const input of document.querySelectorAll("#diet input")) {
  input.addEventListener("change", saveProfile);
}
$("unknown-toggle").addEventListener("click", () => {
  unlockSpeech();
  includeUnknown = !includeUnknown;
  listOffset = 0;
  renderMenu();
});
$("back").addEventListener("click", () => {
  unlockSpeech();
  showHome();
  renderSaved();
  $("find-q").focus();
});
function helpOrder() {
  if (!menuRecord?.body?.items) {
    setStatus("Open a restaurant first.", true);
    say(statusText.textContent);
    return;
  }
  const plan = suggestOrders(menuRecord.body.items, profile);
  const text = speakOrderPlan(menuRecord.body.restaurant?.name, plan, profile);
  showDetail(text, { scroll: true });
  say(text);
  const nodes = plan.picks.map((item) => rowButton(item.name, shortMeta(item, profile), () => selectItem(item)));
  if (nodes.length) fill($("item-list"), nodes);
}

$("demo-order").addEventListener("click", async () => {
  unlockSpeech();
  saveProfile();
  await openRestaurant("chick-fil-a", { speak: false });
  if (menuRecord?.body?.restaurant?.slug === "chick-fil-a") helpOrder();
});
$("help-order").addEventListener("click", () => {
  unlockSpeech();
  saveProfile();
  helpOrder();
});
$("plate").addEventListener("click", () => {
  unlockSpeech();
  selectTab("menus");
  $("answer").textContent = "";
  showDetail(PLATE_WARNING, { scroll: true });
  say(PLATE_WARNING);
  $("find-q").focus();
});

$("read-summary").addEventListener("click", () => {
  unlockSpeech();
  if (!menuRecord) return;
  const text = speakMenu(menuRecord.body.restaurant, menuRecord.body.items, profile);
  showDetail(text, { scroll: true });
  say(text);
});
$("read-list").addEventListener("click", () => { unlockSpeech(); readCurrentList(); });
$("menu-mic").addEventListener("click", () => listen(applyVoice));

$("tab-menus").addEventListener("click", () => selectTab("menus"));
$("tab-camera").addEventListener("click", () => selectTab("camera"));
function selectTab(which) {
  const menus = which === "menus";
  $("tab-menus").setAttribute("aria-selected", String(menus));
  $("tab-camera").setAttribute("aria-selected", String(!menus));
  $("menus").hidden = !menus;
  $("camera").hidden = menus;
  setStatus("");
}

window.addEventListener("online", () => { setBanner(); loadRestaurants(); });
window.addEventListener("offline", setBanner);

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
if (!SR) {
  $("find-mic").hidden = true;
  $("menu-mic").hidden = true;
  $("mic").hidden = true;
}

let image = null;
let chat = [];
function passcode() {
  let code = localStorage.getItem("passcode");
  if (!code) {
    code = (prompt("Enter the passcode") || "").trim();
    if (code) localStorage.setItem("passcode", code);
  }
  return code;
}
async function shrink(file, max = 1568) {
  const img = new Image();
  img.src = URL.createObjectURL(file);
  await img.decode();
  const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
  URL.revokeObjectURL(img.src);
  return canvas.toDataURL("image/jpeg", 0.85).split(",")[1];
}
async function sendPhoto(question) {
  chat.push({ role: "user", text: question });
  setStatus("Reading…");
  say("Reading");
  document.querySelectorAll("[data-lock]").forEach((el) => { el.disabled = true; });
  try {
    const response = await fetch("/api/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Passcode": localStorage.getItem("passcode") || "" },
      body: JSON.stringify({ image, chat }),
    });
    if (response.status === 401) localStorage.removeItem("passcode");
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Something went wrong.");
    chat.push({ role: "assistant", text: data.text });
    if (chat.length >= 20) chat = chat.slice(0, 2).concat(chat.slice(-16));
    setStatus("");
    $("answer").textContent = data.text;
    say(data.text);
    $("followup").hidden = false;
  } catch (error) {
    chat.pop();
    setStatus(error.message || "Something went wrong. Please try again.", true);
    say(statusText.textContent);
  } finally {
    document.querySelectorAll("[data-lock]").forEach((el) => { el.disabled = false; });
  }
}
$("scan").addEventListener("click", () => { unlockSpeech(); if (!passcode()) return; $("photo").click(); });
$("photo").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  $("answer").textContent = "";
  $("followup").hidden = true;
  chat = [];
  try {
    image = await shrink(file);
  } catch {
    setStatus("Couldn't open that photo. Please try again.", true);
    say(statusText.textContent);
    return;
  }
  $("preview").src = `data:image/jpeg;base64,${image}`;
  $("result").hidden = false;
  $("scan-label").textContent = "Take another photo";
  sendPhoto("Read this for me.");
});
$("ask-form").addEventListener("submit", (event) => {
  event.preventDefault();
  unlockSpeech();
  if (!passcode()) return;
  const question = $("q").value.trim();
  if (!question) return $("q").focus();
  $("q").value = "";
  $("q").blur();
  sendPhoto(question);
});
$("repeat").addEventListener("click", () => { unlockSpeech(); say($("answer").textContent); });
$("stop").addEventListener("click", () => { if (window.speechSynthesis) speechSynthesis.cancel(); });
$("mic").addEventListener("click", () => listen((text) => sendPhoto(text)));

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});

reflectProfile();
setBanner();
renderSaved();
loadRestaurants();
$("menu-title").tabIndex = -1;
