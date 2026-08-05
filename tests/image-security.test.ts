import { describe, expect, test } from "bun:test";
import {
  assertSafeImageUrl,
  decodeAndValidateImageBase64,
  isPrivateOrReservedIp,
  MAX_IMAGE_BINARY_BYTES,
  validateImageBytes,
} from "../src/talk_to_figma_mcp/image-security";

const pngHeader = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00,
]);

describe("image source security", () => {
  test("accepts supported image signatures and rejects arbitrary bytes", () => {
    expect(validateImageBytes(pngHeader)).toEqual(pngHeader);
    expect(() => validateImageBytes(new TextEncoder().encode("secret text"))).toThrow(
      "supported PNG, JPEG, GIF, or WebP"
    );
  });

  test("rejects images above the binary size limit", () => {
    const oversized = new Uint8Array(MAX_IMAGE_BINARY_BYTES + 1);
    oversized.set(pngHeader);
    expect(() => validateImageBytes(oversized)).toThrow("9MB");
  });

  test("validates base64 before forwarding it to Figma", () => {
    const encoded = Buffer.from(pngHeader).toString("base64");
    expect(decodeAndValidateImageBase64(encoded)).toEqual(pngHeader);
    expect(() => decodeAndValidateImageBase64("not base64 !")).toThrow(
      "valid base64"
    );
  });

  test("recognizes private and reserved network addresses", () => {
    expect(isPrivateOrReservedIp("127.0.0.1")).toBe(true);
    expect(isPrivateOrReservedIp("10.0.0.1")).toBe(true);
    expect(isPrivateOrReservedIp("192.168.1.1")).toBe(true);
    expect(isPrivateOrReservedIp("::1")).toBe(true);
    expect(isPrivateOrReservedIp("93.184.216.34")).toBe(false);
  });

  test("rejects local and private image URLs", async () => {
    const resolver = async () => [{ address: "127.0.0.1" }];
    await expect(assertSafeImageUrl("http://localhost/image.png", resolver)).rejects.toThrow(
      "local or private"
    );
    await expect(assertSafeImageUrl("file:///tmp/image.png", resolver)).rejects.toThrow(
      "HTTP or HTTPS"
    );
    await expect(assertSafeImageUrl("https://internal.example/image.png", resolver)).rejects.toThrow(
      "local or private"
    );
  });

  test("accepts a public HTTPS image URL", async () => {
    const resolver = async () => [{ address: "93.184.216.34" }];
    const url = await assertSafeImageUrl(
      "https://example.com/image.png",
      resolver
    );
    expect(url.hostname).toBe("example.com");
  });
});
