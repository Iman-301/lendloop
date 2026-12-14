// HMAC-SHA256 signing shared by both directions of the n8n integration.
//
// Signed message: `${timestamp}.${METHOD}.${path}.${body}`
// Headers:        x-lendloop-timestamp (unix seconds)
//                 x-lendloop-signature ("sha256=<hex>")
// Including method + path stops a signature for one endpoint being replayed on
// another; the timestamp window limits replay of a captured request.

export const SIGNATURE_HEADER = "x-lendloop-signature";
export const TIMESTAMP_HEADER = "x-lendloop-timestamp";
export const MAX_CLOCK_SKEW_SECONDS = 300;

const encoder = new TextEncoder();

export function signingString(timestamp: string, method: string, path: string, body: string): string {
  return `${timestamp}.${method.toUpperCase()}.${path}.${body}`;
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time comparison so response timing doesn't leak the signature. */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signRequest(args: {
  secret: string;
  method: string;
  path: string;
  body: string;
  now?: number;
}): Promise<Record<string, string>> {
  const timestamp = Math.floor((args.now ?? Date.now()) / 1000).toString();
  const sig = await hmacSha256Hex(args.secret, signingString(timestamp, args.method, args.path, args.body));
  return { [TIMESTAMP_HEADER]: timestamp, [SIGNATURE_HEADER]: `sha256=${sig}` };
}

export type VerifyResult = { ok: true } | { ok: false; reason: string };

export async function verifyRequest(args: {
  secret: string;
  method: string;
  path: string;
  body: string;
  timestamp: string | null;
  signature: string | null;
  now?: number;
}): Promise<VerifyResult> {
  if (!args.timestamp || !args.signature) return { ok: false, reason: "missing signature headers" };
  if (!/^\d{1,12}$/.test(args.timestamp)) return { ok: false, reason: "bad timestamp" };
  const nowSec = Math.floor((args.now ?? Date.now()) / 1000);
  if (Math.abs(nowSec - Number(args.timestamp)) > MAX_CLOCK_SKEW_SECONDS) {
    return { ok: false, reason: "timestamp outside allowed window" };
  }
  const expected = await hmacSha256Hex(
    args.secret,
    signingString(args.timestamp, args.method, args.path, args.body),
  );
  const given = args.signature.startsWith("sha256=") ? args.signature.slice(7) : args.signature;
  return timingSafeEqual(expected, given.toLowerCase()) ? { ok: true } : { ok: false, reason: "bad signature" };
}
