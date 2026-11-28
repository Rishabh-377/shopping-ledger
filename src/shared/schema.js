export async function sha256Hex(input) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
export async function makeDedupeKey(platform, orderId) {
  return sha256Hex(`${platform}:${orderId}`);
}
export function uuid() { return crypto.randomUUID(); }
export function parseRupeesToPaise(text) {
  if (text == null) return null;
  const cleaned = String(text).replace(/[₹,\s]/g, '');
  const m = cleaned.match(/-?\d+(\.\d{1,2})?/);
  if (!m) return null;
  const rupees = Number(m[0]);
  if (!Number.isFinite(rupees)) return null;
  return Math.round(rupees * 100);
}
