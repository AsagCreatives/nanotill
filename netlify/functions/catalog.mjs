// /api/catalog  : brands -> recent models (name, year, type, storage sizes), built from the Device Specs API
// /api/spec     : colours, storage and key specs for one model (looked up on demand, then cached)
// If no API key is set, or the API is down, both reply with "builtin" and the pages use their own lists.
import { getStore } from "@netlify/blobs";
import { isStaff } from "../../lib/auth.mjs";
import { BRANDS, dsConfig, fetchBrandList, fetchSpec, normaliseBrandList, normaliseDevice, matchKey, findArray } from "../../lib/devicespecs.mjs";

export const config = { path: ["/api/catalog", "/api/spec"] };

const DAY = 86400000, LIST_TTL = 7 * DAY, SPEC_TTL = 30 * DAY, RETRY_AFTER = 10 * 60 * 1000;
const reply = (data, maxAge = 0, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": maxAge ? `public, max-age=${maxAge}` : "no-store" } });
const msg = (e) => String((e && e.message) || e);

async function loadBrand(store, cfg, brand, force) {
  const key = "list:" + brand, now = Date.now();
  const cached = await store.get(key, { type: "json" }).catch(() => null);
  if (cached && !force && now - cached.at < LIST_TTL) return cached;
  try {
    const data = await fetchBrandList(cfg, brand);
    const { models, total, rawKeys } = normaliseBrandList(brand, data, cfg);
    if (!models.length) throw new Error(`the reply had no usable devices (${total} records read)`);
    const rec = { at: now, brand, models, total, rawKeys };
    await store.setJSON(key, rec);
    return rec;
  } catch (e) {
    if (cached && cached.models && cached.models.length) {
      // keep serving the old list, and try again in a few minutes
      await store.setJSON(key, { ...cached, at: now - LIST_TTL + RETRY_AFTER, error: msg(e) }).catch(() => {});
      return { ...cached, stale: true, error: msg(e) };
    }
    const rec = { at: now - LIST_TTL + RETRY_AFTER, brand, models: [], error: msg(e) };
    await store.setJSON(key, rec).catch(() => {});
    return rec;
  }
}

const merge = (a, b) => ({
  ...a,
  s: b.s && b.s.length ? b.s : a.s,
  c: b.c && b.c.length ? b.c : a.c,
  sp: { ...(a.sp || {}), ...(b.sp || {}) },
  y: b.y || a.y,
});
const slim = (d) => ({ n: d.n, y: d.y, s: d.s, c: d.c || [], sp: d.sp || {} });

async function specFor(store, cfg, brand, model) {
  const list = await loadBrand(store, cfg, brand, false);
  const item = (list.models || []).find((m) => matchKey(m.n) === matchKey(model));
  if (!item) return null; // only models the API list contains: customers can't burn your quota with made-up names
  if (item.c && item.c.length && item.sp && Object.keys(item.sp).length) return slim(item);
  const skey = "spec:" + brand + ":" + matchKey(item.n);
  const cached = await store.get(skey, { type: "json" }).catch(() => null);
  if (cached && Date.now() - cached.at < SPEC_TTL) return slim(merge(item, cached.d));
  const bkey = "budget:" + new Date().toISOString().slice(0, 10);
  const used = Number((await store.get(bkey, { type: "json" }).catch(() => 0)) || 0);
  if (used >= cfg.dailyBudget) return slim(item);
  await store.setJSON(bkey, used + 1).catch(() => {});
  try {
    const data = await fetchSpec(cfg, brand, item.n);
    const rec = Array.isArray(data) ? data[0] : data && !data.specs && findArray(data)[0] ? findArray(data)[0] : data;
    const d = normaliseDevice(brand, { name: item.n, ...(rec || {}) }) || {};
    await store.setJSON(skey, { at: Date.now(), d });
    return slim(merge(item, d));
  } catch (e) {
    return slim(item);
  }
}

export default async (req) => {
  if (req.method !== "GET") return reply({ error: "Method not allowed" }, 0, 405);
  const url = new URL(req.url), cfg = dsConfig(), store = getStore("devicespecs");

  if (url.pathname === "/api/spec") {
    const brand = url.searchParams.get("brand") || "", model = url.searchParams.get("model") || "";
    if (!cfg.key || !BRANDS.includes(brand) || !model || model.length > 80) return reply({}, 60);
    const d = await specFor(store, cfg, brand, model);
    return reply(d || {}, d ? 3600 : 300);
  }

  // ----- staff tools: status, refresh, probe -----
  const staffAsk = ["status", "refresh", "probe"].some((k) => url.searchParams.has(k));
  if (staffAsk) {
    if (!isStaff(req)) return reply({ error: "Unauthorised" }, 0, 401);
    if (!cfg.key) return reply({ configured: false, message: "No API key yet. Add DEVICESPECS_API_KEY (or RAPIDAPI_KEY) in Netlify and redeploy." });
    if (url.searchParams.has("probe")) {
      const [brand, ...rest] = String(url.searchParams.get("probe")).split("|"), model = rest.join("|").trim();
      if (!BRANDS.includes(brand) || !model) return reply({ error: "Use Brand|Model, e.g. Apple|iPhone 15" }, 0, 400);
      try {
        const raw = await fetchSpec(cfg, brand, model);
        const rec = Array.isArray(raw) ? raw[0] : raw && !raw.specs && findArray(raw)[0] ? findArray(raw)[0] : raw;
        return reply({ ok: true, rawKeys: Object.keys(rec || {}).slice(0, 50), rawPreview: JSON.stringify(raw).slice(0, 1500), normalised: normaliseDevice(brand, { name: model, ...(rec || {}) }) });
      } catch (e) { return reply({ ok: false, error: msg(e) }); }
    }
    const force = url.searchParams.has("refresh");
    const lists = await Promise.all(BRANDS.map((b) => loadBrand(store, cfg, b, force)));
    const used = Number((await store.get("budget:" + new Date().toISOString().slice(0, 10), { type: "json" }).catch(() => 0)) || 0);
    const host = new URL(cfg.base).host;
    return reply({
      configured: true, host, minYear: cfg.minYear, maxPerBrand: cfg.maxPerBrand,
      brands: Object.fromEntries(lists.map((l) => [l.brand, { count: (l.models || []).length, total: l.total || 0, updated: l.at && !l.error ? new Date(l.at).toISOString() : null, error: l.error || null, stale: !!l.stale, rawKeys: l.rawKeys || [] }])),
      lookupsToday: used, lookupLimit: cfg.dailyBudget,
    });
  }

  // ----- public catalogue -----
  if (!cfg.key) return reply({ source: "builtin", reason: "not configured", brands: {} }, 300);
  const lists = await Promise.all(BRANDS.map((b) => loadBrand(store, cfg, b, false)));
  const brands = {};
  for (const l of lists) if (l.models && l.models.length) brands[l.brand] = l.models.map((m) => ({ n: m.n, y: m.y, t: m.t, s: m.s }));
  if (!Object.keys(brands).length) return reply({ source: "builtin", reason: "data source unavailable", brands: {} }, 120);
  return reply({ source: "devicespecs", updated: new Date(Math.max(...lists.map((l) => l.at || 0))).toISOString(), brands }, 600);
};
