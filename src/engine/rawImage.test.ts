import { afterEach, describe, expect, it, vi } from "vitest";
import { RAW_DECODE, decodeRawImage, rawImageUrl } from "./rawImage";

afterEach(() => vi.unstubAllGlobals());

function stubDecode() {
  const bitmap = { width: 3, height: 2, close: vi.fn() };
  const createImageBitmap = vi.fn(async () => bitmap);
  vi.stubGlobal("createImageBitmap", createImageBitmap);
  return { bitmap, createImageBitmap };
}

describe("rawImage", () => {
  it("decodes with colour management off, so an embedded profile can't shift pixels", async () => {
    expect(RAW_DECODE).toEqual({ colorSpaceConversion: "none", premultiplyAlpha: "none" });
    const { createImageBitmap } = stubDecode();
    const blob = new Blob(["x"]);
    await decodeRawImage(blob);
    expect(createImageBitmap).toHaveBeenCalledWith(blob, RAW_DECODE);
  });

  it("re-encodes a URL's image through a canvas the image's size and releases the bitmap", async () => {
    const { bitmap, createImageBitmap } = stubDecode();
    const blob = new Blob(["png"]);
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, blob: async () => blob })));
    const drawImage = vi.fn();
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }), toDataURL: vi.fn(() => "data:image/png;base64,AAA") };
    vi.stubGlobal("document", { createElement: () => canvas });
    await expect(rawImageUrl("/tileAtlas.png")).resolves.toBe("data:image/png;base64,AAA");
    expect(createImageBitmap).toHaveBeenCalledWith(blob, RAW_DECODE);
    expect([canvas.width, canvas.height]).toEqual([3, 2]);
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0);
    expect(canvas.toDataURL).toHaveBeenCalledWith("image/png");
    expect(bitmap.close).toHaveBeenCalled();
  });

  it("throws a readable error when the image can't be fetched", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404, statusText: "Not Found" })));
    await expect(rawImageUrl("/missing.png")).rejects.toThrow("Couldn't load image /missing.png (404 Not Found)");
  });
});
