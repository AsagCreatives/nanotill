import { getStore } from "@netlify/blobs";
import { isStaff, json } from "../../lib/auth.mjs";

export const config = { path: "/api/prices" };

// GET is public: customers need the prices to get an offer.
// POST needs the staff password: only you can change prices.
export default async (req) => {
  const store = getStore("config");
  if (req.method === "GET") return json((await store.get("prices", { type: "json" })) || {});

  if (req.method === "POST") {
    if (!isStaff(req)) return json({ error: "Unauthorised" }, 401);
    let b;
    try { b = await req.json(); } catch { return json({ error: "Bad request" }, 400); }
    if (typeof b !== "object" || b === null || JSON.stringify(b).length > 900000) return json({ error: "Bad data" }, 400);
    await store.setJSON("prices", { ov: b.ov || {}, upl: Number(b.upl) || 25 });
    return json({ ok: true });
  }
  return json({ error: "Method not allowed" }, 405);
};
