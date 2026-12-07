export async function makeDedupeKey(platform, orderId) {
  const input = new TextEncoder().encode(`${platform}:${orderId}`);
  const buffer = await crypto.subtle.digest('SHA-256', input);
  return [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
