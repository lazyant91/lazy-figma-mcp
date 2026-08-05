import { lookup } from "node:dns/promises";
import { stat, readFile } from "node:fs/promises";
import { isIP } from "node:net";
import { isAbsolute } from "node:path";

export const MAX_IMAGE_BINARY_BYTES = 9 * 1024 * 1024;
const MAX_IMAGE_BASE64_CHARS =
  Math.ceil(MAX_IMAGE_BINARY_BYTES / 3) * 4 + 128;
const MAX_IMAGE_REDIRECTS = 3;
const IMAGE_FETCH_TIMEOUT_MS = 10000;

export type ResolveHost = (
  hostname: string
) => Promise<Array<{ address: string }>>;

const defaultResolver: ResolveHost = async (hostname) =>
  await lookup(hostname, { all: true, verbatim: true });

function parseIpv4(address: string): number[] | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const octets = parts.map(Number);
  if (
    octets.some(
      (part, index) =>
        !Number.isInteger(part) ||
        part < 0 ||
        part > 255 ||
        String(part) !== String(Number(parts[index]))
    )
  ) {
    return null;
  }
  return octets;
}

export function isPrivateOrReservedIp(address: string): boolean {
  const normalized = address.replace(/^\[|\]$/g, "").toLowerCase();
  const version = isIP(normalized);

  if (version === 4) {
    const octets = parseIpv4(normalized);
    if (!octets) return true;
    const [a, b] = octets;
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 0) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && octets[2] === 2) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && octets[2] === 100) ||
      (a === 203 && b === 0 && octets[2] === 113) ||
      a >= 224
    );
  }

  if (version === 6) {
    if (normalized.includes("%")) return true;
    if (normalized === "::" || normalized === "::1") return true;
    if (normalized.startsWith("::ffff:")) return true;
    if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true;
    if (/^fe[89ab]/.test(normalized)) return true;
    if (normalized.startsWith("ff")) return true;
    if (normalized.startsWith("2001:db8")) return true;
    return false;
  }

  return true;
}

function hasSupportedImageSignature(bytes: Uint8Array): boolean {
  const png =
    bytes.length >= 8 &&
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every(
      (value, index) => bytes[index] === value
    );
  const jpeg =
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff;
  const gif =
    bytes.length >= 6 &&
    (Buffer.from(bytes.subarray(0, 6)).toString("ascii") === "GIF87a" ||
      Buffer.from(bytes.subarray(0, 6)).toString("ascii") === "GIF89a");
  const webp =
    bytes.length >= 12 &&
    Buffer.from(bytes.subarray(0, 4)).toString("ascii") === "RIFF" &&
    Buffer.from(bytes.subarray(8, 12)).toString("ascii") === "WEBP";

  return png || jpeg || gif || webp;
}

export function validateImageBytes(bytes: Uint8Array): Uint8Array {
  if (bytes.byteLength === 0) {
    throw new Error("Image data is empty.");
  }
  if (bytes.byteLength > MAX_IMAGE_BINARY_BYTES) {
    throw new Error("Image exceeds the 9MB binary size limit.");
  }
  if (!hasSupportedImageSignature(bytes)) {
    throw new Error("Image must be a supported PNG, JPEG, GIF, or WebP file.");
  }
  return bytes;
}

export function decodeAndValidateImageBase64(value: string): Uint8Array {
  const stripped = value.replace(/^data:[^;,]+;base64,/, "").trim();
  if (
    stripped.length === 0 ||
    stripped.length > MAX_IMAGE_BASE64_CHARS ||
    stripped.length % 4 === 1 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(stripped)
  ) {
    throw new Error("Image data must be valid base64.");
  }

  const bytes = Buffer.from(stripped, "base64");
  return validateImageBytes(bytes);
}

export async function readLocalImageFile(imagePath: string): Promise<Uint8Array> {
  if (!isAbsolute(imagePath)) {
    throw new Error("imagePath must be an absolute path.");
  }

  const fileInfo = await stat(imagePath);
  if (!fileInfo.isFile()) {
    throw new Error("imagePath must refer to a regular file.");
  }
  if (fileInfo.size > MAX_IMAGE_BINARY_BYTES) {
    throw new Error("Image exceeds the 9MB binary size limit.");
  }

  return validateImageBytes(await readFile(imagePath));
}

export async function assertSafeImageUrl(
  input: string,
  resolver: ResolveHost = defaultResolver
): Promise<URL> {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new Error("imageUrl must be a valid URL.");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("imageUrl must use HTTP or HTTPS.");
  }
  if (url.username || url.password) {
    throw new Error("imageUrl must not contain credentials.");
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local")
  ) {
    throw new Error("imageUrl must not target a local or private address.");
  }

  if (isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new Error("imageUrl must not target a local or private address.");
    }
    return url;
  }

  const addresses = await resolver(hostname);
  if (
    addresses.length === 0 ||
    addresses.some(({ address }) => isPrivateOrReservedIp(address))
  ) {
    throw new Error("imageUrl must not target a local or private address.");
  }

  return url;
}

async function readResponseBytes(response: Response): Promise<Uint8Array> {
  const declaredLength = Number(response.headers.get("content-length") || 0);
  if (declaredLength > MAX_IMAGE_BINARY_BYTES) {
    throw new Error("Image exceeds the 9MB binary size limit.");
  }
  if (!response.body) {
    throw new Error("Image response has no body.");
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_IMAGE_BINARY_BYTES) {
      await reader.cancel();
      throw new Error("Image exceeds the 9MB binary size limit.");
    }
    chunks.push(value);
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

export async function fetchRemoteImage(
  input: string,
  resolver: ResolveHost = defaultResolver,
  fetchImpl: typeof fetch = fetch
): Promise<Uint8Array> {
  let currentUrl = await assertSafeImageUrl(input, resolver);

  for (let redirectCount = 0; redirectCount <= MAX_IMAGE_REDIRECTS; redirectCount++) {
    const response = await fetchImpl(currentUrl, {
      redirect: "manual",
      signal: AbortSignal.timeout(IMAGE_FETCH_TIMEOUT_MS),
    });

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location || redirectCount === MAX_IMAGE_REDIRECTS) {
        throw new Error("Image URL exceeded the redirect limit.");
      }
      currentUrl = await assertSafeImageUrl(
        new URL(location, currentUrl).toString(),
        resolver
      );
      continue;
    }

    if (!response.ok) {
      throw new Error(`Failed to fetch image URL (HTTP ${response.status}).`);
    }
    const contentType = response.headers.get("content-type")?.toLowerCase() || "";
    if (!contentType.startsWith("image/")) {
      throw new Error("Image URL response must have an image content type.");
    }

    return validateImageBytes(await readResponseBytes(response));
  }

  throw new Error("Image URL exceeded the redirect limit.");
}
