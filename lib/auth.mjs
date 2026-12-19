import { createHash, timingSafeEqual } from "node:crypto";

const h = (s) => createHash("sha256").update(String(s)).digest();

// Staff requests send the password in the x-staff-key header.
export function isStaff(req) {
  const pw = process.env.STAFF_PASSWORD;
  if (!pw) return false;
  const given = req.headers.get("x-staff-key") || "";
  return timingSafeEqual(h(given), h(pw));
}

export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
