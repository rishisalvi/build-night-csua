# Read It

Read It speaks food information for people who are blind or have low vision. It extends the photo reader from [rishisalvi/build-night-csua](https://github.com/rishisalvi/build-night-csua): point a camera at a medicine bottle, nutrition label, or paper menu, then ask follow-up questions by text or voice.

This version adds chain restaurant menus, online and on the phone.

## Menus

Chain menus come from [HealthyFastFood](https://healthyfastfood.org/developers): about 270 US chains and 39,000 items, with calories, protein, sodium, allergens, and a note on when the chain's own guide was last checked.

**Help me order** is the live demo. Photo calorie apps guess a single number and miss sauce, dressing, and portion size. This instead reads the chain's published numbers, hides dishes that contain an allergen or never say, and speaks three orders. For blood pressure it also names the trap: a chicken sandwich can be 420 calories and still 1,470 milligrams of sodium. A photo of a plate is refused rather than turned into a fake calorie count. The free tier covers a hackathon or pre-revenue app. Attribute the data, which the footer does.

- **Online.** Search a restaurant or a dish. The server asks HealthyFastFood and remembers the answer for a day, so the demo does not burn the anonymous rate limit (5 requests a minute, or 20 with a free `HFF_API_KEY`).
- **Offline.** Opening a menu saves it in this phone for 30 days, which is as long as the free license allows a copy to be kept. The app shell is cached too, so a saved menu still reads with no signal. After 30 days the copy is dropped and has to be opened again online.
- **Paper menus and places that are not chains.** Use the camera. That path still needs a connection and the Anthropic key, and it will not invent nutrition numbers that are not in the photo.

Allergen fields are what the chain reports. "Not reported" is not the same as "free of." The safe list hides both conflicts and gaps. Ask for a dish by name and a conflict is read first, starting with "Stop."

## Run locally

```bash
npm install
npm test
npm start
```

The app listens on port 4747. Open http://127.0.0.1:4747

Photo reading needs both of these in `.env` (see `.env.example`). Menu lookup works without them.

```bash
ANTHROPIC_API_KEY=...
APP_PASSCODE=...
```

The passcode is what the camera screen asks for. It fails closed: with either value unset, photo reading stays off and the API key is not exposed.

## Tests

`npm test` covers the allergy rules (a missing allergen is never spoken as safe), restaurant name matching, the 30-day cache window, and the photo request checks from the original reader.
