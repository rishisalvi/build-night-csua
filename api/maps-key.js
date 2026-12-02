// Serves the browser Maps key from Vercel's settings so it isn't committed. Browser keys are public by design;
// restrict this one in Google Cloud to your site's address (HTTP referrer) and to the Maps JavaScript API.
export default function handler(req, res) {
  const key = process.env.GOOGLE_MAPS_BROWSER_KEY;
  if (!key) return res.status(503).json({ error: "The map isn't set up yet." });
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.json({ key });
}
