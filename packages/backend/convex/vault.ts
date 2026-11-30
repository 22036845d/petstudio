const bytes = (value: string) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
const base64 = (value: Uint8Array) =>
  btoa(Array.from(value, (c) => String.fromCharCode(c)).join(""));
async function key() {
  const raw = process.env.CONNECTION_SEAL_KEY;
  if (!raw) throw Error("缺少服务端 CONNECTION_SEAL_KEY");
  return await crypto.subtle.importKey("raw", bytes(raw), "AES-GCM", false, ["encrypt", "decrypt"]);
}
export async function seal(scope: string, value: unknown) {
  const iv = crypto.getRandomValues(new Uint8Array(12)),
    aad = new TextEncoder().encode(scope);
  const result = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad },
    await key(),
    new TextEncoder().encode(JSON.stringify(value)),
  );
  return `${base64(iv)}.${base64(new Uint8Array(result))}`;
}
export async function unseal(
  scope: string,
  value: string,
): Promise<{ accessToken?: string; refreshToken?: string; expiresAt?: number }> {
  const [iv, encrypted] = value.split(".");
  if (!iv || !encrypted) throw Error("外部授权记录无效");
  const result = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes(iv), additionalData: new TextEncoder().encode(scope) },
    await key(),
    bytes(encrypted),
  );
  return JSON.parse(new TextDecoder().decode(result)) as {
    accessToken?: string;
    refreshToken?: string;
    expiresAt?: number;
  };
}
