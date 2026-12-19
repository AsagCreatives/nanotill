// Talks to the Device Specs API (https://ds.gtgroup.dev) and turns its records
// into the small shapes the shop pages use: models, storage sizes, colours, key specs.
// The API keeps the key on the server: customers never see it.

export const BRANDS = ["Apple", "Samsung", "Google", "OnePlus", "Huawei", "Xiaomi", "Sony"];
const DEFAULT_BASE = "https://gsmarenaparser.p.rapidapi.com";

export function dsConfig(env = process.env) {
  const base = (env.DEVICESPECS_BASE_URL || DEFAULT_BASE).replace(/\/+$/, "");
  return {
    key: env.DEVICESPECS_API_KEY || env.RAPIDAPI_KEY || "",
    base,
    rapid: /rapidapi\.com/i.test(base),
    keyHeader: env.DEVICESPECS_KEY_HEADER || "x-api-key",
    minYear: Number(env.DEVICESPECS_MIN_YEAR) || new Date().getFullYear() - 6,
    maxPerBrand: Number(env.DEVICESPECS_MAX_PER_BRAND) || 70,
    dailyBudget: Number(env.DEVICESPECS_DAILY_LOOKUPS) || 400,
  };
}

// ---------- calling the API ----------
const slug = (s) => String(s).trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

async function call(cfg, path) {
  const headers = { accept: "application/json" };
  if (cfg.rapid) {
    headers["x-rapidapi-key"] = cfg.key;
    headers["x-rapidapi-host"] = new URL(cfg.base).host;
  } else headers[cfg.keyHeader] = cfg.key;
  return fetch(cfg.base + path, { headers, signal: AbortSignal.timeout(12000) });
}

// The API may expect "Apple" or "apple", "iPhone 15" or "iphone-15": try each until one answers.
async function getJson(cfg, paths) {
  let last = "no response";
  for (const p of paths) {
    try {
      const res = await call(cfg, p);
      if (res.ok) return await res.json();
      last = "HTTP " + res.status;
      if (res.status === 401 || res.status === 403 || res.status === 429) break; // key or quota problem: retrying other spellings won't help
    } catch (e) { last = String(e && e.message || e); }
  }
  throw new Error(last);
}
const enc = encodeURIComponent;

export async function fetchBrandList(cfg, brand) {
  const data = await getJson(cfg, [
    `/api/values/clean/getdevices/${enc(brand)}`,
    `/api/values/clean/getdevices/${enc(slug(brand))}`,
  ]);
  return data;
}
export async function fetchSpec(cfg, brand, model) {
  const data = await getJson(cfg, [
    `/api/values/clean/getspecs/${enc(brand)}/${enc(model)}`,
    `/api/values/clean/getspecs/${enc(slug(brand))}/${enc(slug(model))}`,
    `/api/values/clean/getspecs/${enc(brand)}/${enc(slug(model))}`,
  ]);
  return data;
}

// ---------- reading the records (works for flat, nested and GSMArena-style shapes) ----------
export function findArray(data) {
  if (Array.isArray(data)) return data;
  if (data && typeof data === "object") {
    for (const k of ["devices", "data", "items", "results", "phones", "models", "list"]) if (Array.isArray(data[k])) return data[k];
    for (const v of Object.values(data)) if (Array.isArray(v) && v.length && typeof v[0] === "object") return v;
  }
  return [];
}

// First value stored under a key matching `re`, looking through nested objects a few levels down.
// With deep=true, a matching section (e.g. "Battery": { "Type": "Li-Ion 5000 mAh" }) is flattened to text.
function flat(v) { return v == null ? "" : typeof v !== "object" ? String(v) : Object.values(v).map(flat).filter(Boolean).join(", "); }
function pick(obj, re, deep = false, depth = 0) {
  if (!obj || typeof obj !== "object" || depth > 4) return undefined;
  const entries = Object.entries(obj);
  for (const [k, v] of entries) if (re.test(k) && v != null && v !== "" && typeof v !== "object") return v;
  for (const [k, v] of entries) if (re.test(k) && Array.isArray(v) && v.length) return v;
  if (deep) for (const [k, v] of entries) if (re.test(k) && v && typeof v === "object" && !Array.isArray(v)) { const f = flat(v); if (f) return f; }
  for (const [, v] of entries) if (v && typeof v === "object" && !Array.isArray(v)) { const r = pick(v, re, deep, depth + 1); if (r !== undefined) return r; }
  return undefined;
}
const text = (v) => Array.isArray(v) ? v.map(text).join(", ") : v == null ? "" : typeof v === "object" ? "" : String(v);

const STRIP_BRAND = /^(apple|samsung|google|huawei|sony)\s+/i;
export function matchKey(name) {
  return String(name).toLowerCase().replace(/^(apple|samsung|google|huawei|sony|xiaomi)\s+/, "").replace(/[^a-z0-9]/g, "");
}
function cleanName(brand, raw) {
  let n = String(raw).replace(/\s+/g, " ").trim();
  if (STRIP_BRAND.test(n)) n = n.replace(STRIP_BRAND, "");
  if (brand === "Xiaomi") n = n.replace(/^xiaomi\s+(?=(redmi|poco|mi\s|black shark))/i, "");
  return n;
}
function guessType(name) {
  if (/watch/i.test(name)) return "watch";
  if (/ipad|\btab\b|\bpad\b|tablet/i.test(name)) return "tablet";
  if (/book/i.test(name)) return "laptop";
  return "phone";
}
function years(v) { const m = text(v).match(/\b(19|20)\d{2}\b/); return m ? Number(m[0]) : 0; }

export function parseStorage(v) {
  const out = new Set();
  const add = (n, unit) => { let gb = Number(n) * (/tb/i.test(unit) ? 1024 : 1); if (gb >= 16 && gb <= 4096) out.add(Math.round(gb)); };
  if (Array.isArray(v) && v.every((x) => typeof x === "number")) v.forEach((x) => add(x, "GB"));
  else {
    const s = text(v);
    for (const m of s.matchAll(/(\d+(?:\.\d+)?)\s*(GB|TB)\b(?!\s*RAM)/gi)) add(m[1], m[2]);
    if (!out.size) for (const m of s.matchAll(/\b(\d{2,4})\b/g)) add(m[1], "GB");
  }
  return [...out].sort((a, b) => a - b);
}
export function parseColours(v) {
  const parts = Array.isArray(v) ? v.flatMap((x) => text(x).split(/[,;\n]/)) : text(v).split(/[,;\n]| \/ /);
  const seen = new Set(), out = [];
  for (let p of parts) {
    p = p.replace(/\(.*?\)/g, "").replace(/\s+/g, " ").trim();
    if (!p || p.length > 32 || /^(and|or)$/i.test(p)) continue;
    const k = p.toLowerCase();
    if (!seen.has(k)) { seen.add(k); out.push(p); }
  }
  return out.slice(0, 16);
}
function bigRam(v) {
  let best = 0; for (const m of text(v).matchAll(/(\d+(?:\.\d+)?)\s*GB\s*RAM/gi)) best = Math.max(best, Number(m[1]));
  return best ? best + " GB" : "";
}

// One API record -> { n, y, t, s, c, sp }
export function normaliseDevice(brand, rec) {
  if (!rec || typeof rec !== "object") return null;
  const rawName = pick(rec, /^(name|model|model[\s_]?name|title|device([\s_]?name)?)$/i);
  if (!rawName) return null;
  const n = cleanName(brand, text(rawName));
  if (!n) return null;
  const mem = pick(rec, /^(internal([\s_]?(memory|storage))?|storage([\s_]?options)?|storages)$/i) ?? pick(rec, /^memory$/i, true);
  const ramField = pick(rec, /^ram([\s_]?(size|gb))?$/i);
  const scr = text(pick(rec, /^(display[\s_]?size|screen[\s_]?size|size)$/i) ?? pick(rec, /^(display|screen)$/i, true));
  const chip = text(pick(rec, /^(chipset|soc|chip)$/i)).replace(/\s*\(.*?\)\s*$/, "").trim();
  const bat = text(pick(rec, /^battery([\s_]?(capacity|type))?$/i, true));
  const cam = text(pick(rec, /^(main[\s_]?camera|rear[\s_]?camera|primary[\s_]?camera|camera)$/i, true));
  const scrM = scr.match(/(\d+(?:\.\d+)?)\s*(?:inches|inch|in|")/i) || scr.match(/^(\d+\.\d+)$/);
  const batM = bat.match(/(\d{3,5})\s*mAh/i), camM = cam.match(/(\d+(?:\.\d+)?)\s*MP/i);
  const ram = ramField ? (/gb/i.test(text(ramField)) ? text(ramField).replace(/\s+/g, " ").trim() : text(ramField) + " GB") : bigRam(mem);
  const sp = {};
  if (scrM) sp.scr = scrM[1] + '"';
  if (chip && chip.length < 40) sp.chip = chip;
  if (ram && /\d/.test(ram) && ram.length < 12) sp.ram = ram;
  if (batM) sp.bat = batM[1] + " mAh";
  if (camM) sp.cam = camM[1] + " MP";
  const colours = parseColours(pick(rec, /^(colou?rs?|available[\s_]?colou?rs?)$/i) ?? []);
  return {
    n,
    y: years(pick(rec, /^(announced|release(d)?([\s_]?(date|year))?|year|launch(ed)?)$/i)),
    t: guessType(n),
    s: parseStorage(mem ?? []),
    c: colours,
    sp,
  };
}

// A brand list -> recent, de-duplicated, capped
export function normaliseBrandList(brand, data, cfg) {
  const items = findArray(data);
  const rawKeys = items.length && typeof items[0] === "object" ? Object.keys(items[0]).slice(0, 40) : [];
  const seen = new Set(), out = [];
  for (const rec of items) {
    const d = normaliseDevice(brand, rec);
    if (!d) continue;
    if (d.y && d.y < cfg.minYear) continue;
    const k = matchKey(d.n);
    if (seen.has(k)) continue;
    seen.add(k); out.push(d);
  }
  out.sort((a, b) => (b.y || 0) - (a.y || 0) || a.n.localeCompare(b.n));
  return { models: out.slice(0, cfg.maxPerBrand), total: items.length, rawKeys };
}
