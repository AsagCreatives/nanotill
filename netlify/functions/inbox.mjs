import { getStore } from "@netlify/blobs";
import { isStaff, json } from "../../lib/auth.mjs";

export const config = { path: "/api/inbox" };

export default async (req) => {
  if (!isStaff(req)) return json({ error: "Unauthorised" }, 401);
  const store = getStore("requests");

  if (req.method === "GET") {
    const { blobs } = await store.list();
    const all = await Promise.all(blobs.map((b) => store.get(b.key, { type: "json" })));
    const items = all.filter(Boolean).sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 200);
    return json(items);
  }

  if (req.method === "POST") {
    let b;
    try { b = await req.json(); } catch { return json({ error: "Bad request" }, 400); }
    const rec = await store.get(String(b.id || ""), { type: "json" });
    if (!rec) return json({ error: "Not found" }, 404);
    rec.done = !!b.done;
    await store.setJSON(rec.id, rec);
    return json({ ok: true });
  }

  return json({ error: "Method not allowed" }, 405);
};
