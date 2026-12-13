/** Decode base64 to UTF-8 in Node and Workers. */
export function decodeBase64(b64: string): string {
  const cleaned = b64.replace(/\s/g, "");
  if (typeof Buffer !== "undefined") {
    return Buffer.from(cleaned, "base64").toString("utf8");
  }
  const bin = atob(cleaned);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
