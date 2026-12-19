import { getStore } from "@netlify/blobs";
import { json } from "../../lib/auth.mjs";

export const config = { path: "/api/submit" };

const clean = (v, n = 500) => String(v ?? "").replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, n);
const num = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n < 100000 ? Math.round(n) : 0; };
const normPhone = (v) => {
  let d = String(v || "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("0")) d = "44" + d.slice(1);
  return d;
};
// WhatsApp template parameters cannot contain new lines or tabs.
const oneLine = (t) => String(t).replace(/\s*\n+\s*/g, " | ").replace(/\s{2,}/g, " ").slice(0, 900);

// Structured answers from the trade-in page, so the shop app can fill in its form exactly.
const det = (d) => {
  if (!d || typeof d !== "object") return null;
  return {
    brand: clean(d.brand, 30), type: clean(d.type, 20), model: clean(d.model, 80),
    capacity: clean(d.capacity, 12), colour: clean(d.colour, 30), condition: clean(d.condition, 20),
    faults: Array.isArray(d.faults) ? d.faults.slice(0, 14).map((x) => clean(x, 40)) : [],
    battery: clean(d.battery, 30),
    repairs: Array.isArray(d.repairs) ? d.repairs.slice(0, 14).map((x) => clean(x, 40)) : [],
    message: clean(d.message, 400),
    year: Number(d.year) > 1990 && Number(d.year) < 2100 ? Number(d.year) : 0,
    specs: d.specs && typeof d.specs === "object"
      ? Object.fromEntries(["scr", "chip", "ram", "bat", "cam"].map((k) => [k, clean(d.specs[k], 40)]).filter(([, v]) => v))
      : {},
  };
};

const LABEL = { accept: "OFFER ACCEPTED", counter: "COUNTER OFFER", enquiry: "PRICE ENQUIRY", repair: "REPAIR BOOKING" };

export default async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  let b;
  try { b = await req.json(); } catch { return json({ error: "Bad request" }, 400); }
  if (b.website) return json({ ok: true }); // honeypot: bots fill this in

  const kind = ["accept", "counter", "enquiry", "repair"].includes(b.kind) ? b.kind : null;
  if (!kind) return json({ error: "Bad request" }, 400);
  const phone = normPhone(b.phone);
  if (phone.length < 10 || phone.length > 15) return json({ error: "Please enter a valid WhatsApp number" }, 400);
  const counter = num(b.counter);
  if (kind === "counter" && !counter) return json({ error: "Enter your price" }, 400);

  const rec = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    at: new Date().toISOString(),
    kind,
    name: clean(b.name, 80),
    phone,
    model: clean(b.model, 120),
    desc: clean(b.desc, 700),
    details: det(b.details),
    offer: num(b.offer),
    counter,
    done: false,
  };

  await getStore("requests").setJSON(rec.id, rec);

  const money = kind === "counter" ? `Customer wants £${rec.counter} (our offer £${rec.offer})`
    : kind === "accept" ? `Accepted £${rec.offer}`
    : kind === "repair" ? "Repair booking, needs a quote and a time" : "No instant price, needs a quote";
  const text = `${LABEL[kind]}\n${rec.name || "No name"} +${rec.phone}\n${rec.model}\n${money}\n${rec.desc}`;

  // Alerts run in parallel. One failing never blocks the others or the customer.
  await Promise.allSettled([sendEmail(rec, text), sendSlack(text), sendWhatsApp(rec, text)]);
  return json({ ok: true });
};

async function sendEmail(rec, text) {
  const { RESEND_API_KEY, NOTIFY_EMAIL, EMAIL_FROM } = process.env;
  if (!RESEND_API_KEY || !NOTIFY_EMAIL) return;
  await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: EMAIL_FROM || "Nano Tech <onboarding@resend.dev>",
      to: NOTIFY_EMAIL.split(",").map((s) => s.trim()),
      subject: `${LABEL[rec.kind]}: ${rec.model}`,
      text,
    }),
  });
}

async function sendSlack(text) {
  const url = process.env.SLACK_WEBHOOK_URL;
  if (!url) return;
  await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
}

async function wa(to, template, params) {
  const { WHATSAPP_TOKEN, WHATSAPP_PHONE_ID } = process.env;
  const res = await fetch(`https://graph.facebook.com/v21.0/${WHATSAPP_PHONE_ID}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${WHATSAPP_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to,
      type: "template",
      template: {
        name: template,
        language: { code: process.env.WHATSAPP_LANG || "en_GB" },
        components: [{ type: "body", parameters: params.map((t) => ({ type: "text", text: oneLine(t) })) }],
      },
    }),
  });
  if (!res.ok) console.error("WhatsApp error", res.status, await res.text());
}

async function sendWhatsApp(rec, text) {
  const { WHATSAPP_TOKEN, WHATSAPP_PHONE_ID, STAFF_WA_NUMBER, WHATSAPP_TEMPLATE, WHATSAPP_CUSTOMER_TEMPLATE } = process.env;
  if (!WHATSAPP_TOKEN || !WHATSAPP_PHONE_ID) return;
  const jobs = [];
  // To you: template with ONE variable holding the whole summary.
  if (STAFF_WA_NUMBER && WHATSAPP_TEMPLATE) jobs.push(wa(STAFF_WA_NUMBER, WHATSAPP_TEMPLATE, [text]));
  // To the customer (optional): template with ONE variable, their name.
  if (WHATSAPP_CUSTOMER_TEMPLATE) jobs.push(wa(rec.phone, WHATSAPP_CUSTOMER_TEMPLATE, [rec.name || "there"]));
  await Promise.allSettled(jobs);
}
