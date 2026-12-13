// HMAC helpers para verificar firmas de webhooks entrantes (F07.6).
// Web Crypto API nativa de Deno — sin dependencias externas.

// hmacSha256Hex — firma `body` con `secret` (HMAC-SHA256) y devuelve el digest
// en hex. Se usa para recomputar la firma esperada y compararla con la del header.
export async function hmacSha256Hex(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  )
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body))
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
}

// timingSafeEqual — comparación de strings en tiempo constante. Evita el timing
// attack de un `===` que corta en el primer byte distinto. Si difieren en largo,
// devuelve false (sin short-circuit informativo: el largo de un hex de SHA-256 es
// público, no filtra el secreto).
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let mismatch = 0
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return mismatch === 0
}
