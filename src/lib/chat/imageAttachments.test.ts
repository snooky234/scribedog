import { describe, expect, it, vi } from "vitest";

import type { AiChatMessage } from "@/lib/aiClient";
import {
  inlineAttachedImages,
  isAttachableImageName,
  sliceKeepingImages,
  type AttachedChatImage
} from "./imageAttachments";

// The vault side of the module reads files and decodes pixels; only the pure
// half is covered here — where an attached image lands in the outgoing payload,
// and that the two halves of the module share one budget instead of each
// spending it in full.
vi.mock("@/platform/paths", () => ({
  dirname: async (path: string) => path,
  join: async (...parts: string[]) => parts.join("/"),
  normalize: async (path: string) => path
}));
vi.mock("@/platform/vaultFs", () => ({
  readFile: async () => new Uint8Array(),
  stat: async () => ({ mtime: new Date(0), size: 0 })
}));
vi.mock("@/store/useAppStore", () => ({
  useAppStore: { getState: () => ({ folderPath: null, selectedFilePath: null }) }
}));

function image(name: string): AttachedChatImage {
  return { id: name, name, base64: `base64-of-${name}`, mimeType: "image/png" };
}

describe("isAttachableImageName", () => {
  it("takes the raster formats a vision request accepts", () => {
    expect(isAttachableImageName("foto.png")).toBe(true);
    expect(isAttachableImageName("Scan.JPEG")).toBe(true);
    expect(isAttachableImageName("logo.webp")).toBe(true);
  });

  it("refuses SVG and non-images", () => {
    // Markup, not pixels: no provider takes it and createImageBitmap refuses it,
    // so attaching one could only end in "unreadable".
    expect(isAttachableImageName("diagramm.svg")).toBe(false);
    expect(isAttachableImageName("Notiz.md")).toBe(false);
    expect(isAttachableImageName("README")).toBe(false);
  });
});

function payloads(...names: string[]): Record<string, AttachedChatImage> {
  return Object.fromEntries(names.map((name) => [name, image(name)]));
}

function turn(content: string, ...names: string[]): AiChatMessage {
  return { role: "user", content, attachedImageNames: names, attachedImageIds: names };
}

function sentPaths(messages: AiChatMessage[]): string[][] {
  return messages.map((message) =>
    message.role === "user" ? (message.images ?? []).map((entry) => entry.path) : []
  );
}

describe("inlineAttachedImages", () => {
  it("leaves a history without images untouched", () => {
    const messages: AiChatMessage[] = [{ role: "user", content: "Hallo" }];

    expect(inlineAttachedImages(messages, {})).toBe(messages);
  });

  it("keeps a picture on the message it was sent with, for a follow-up too", () => {
    const history: AiChatMessage[] = [
      turn("Was ist das?", "a.png"),
      { role: "assistant", content: "Eine Puppe." },
      { role: "user", content: "Welche Farbe hat die Brille?" }
    ];

    const result = inlineAttachedImages(history, payloads("a.png"));

    expect(sentPaths(result)).toEqual([["a.png"], [], []]);
    expect(result[2]).toBe(history[2]);
    expect(sentPaths(history)).toEqual([[], [], []]);
  });

  it("tells the model the picture is already here", () => {
    // The transcript that prompted this: raw image blocks with nothing naming
    // them, and a small model answering "please upload the image".
    const { content } = inlineAttachedImages([turn("Was steht da?", "a.png")], payloads("a.png"))[0];

    expect(content).toContain("a.png");
    expect(content).toContain("nothing to upload");
    expect(content).toContain("get_image does not apply here");
    expect(content).toContain("Was steht da?");
  });

  it("caps the images of one request, newest message first", () => {
    const history = [turn("alt", "a", "b"), turn("mitte", "c", "d"), turn("neu", "e")];
    const result = inlineAttachedImages(history, payloads("a", "b", "c", "d", "e"));

    expect(sentPaths(result)).toEqual([["a"], ["c", "d"], ["e"]]);
    expect(result[0].content).toContain("had attached b ");
  });

  it("says so when a picture did not survive a restart", () => {
    const history: AiChatMessage[] = [
      { role: "user", content: "Was ist das?", attachedImageNames: ["a.png"] }
    ];
    const result = inlineAttachedImages(history, {});

    expect(sentPaths(result)).toEqual([[]]);
    expect(result[0].content).toContain("no longer included");
  });

  it("leaves room for an image the agent asked for afterwards", () => {
    const history: AiChatMessage[] = [
      turn("Frage", "a", "b", "c", "d"),
      { role: "user", content: "Here is the image you requested", imagePaths: ["images/doc.png"] }
    ];

    expect(sentPaths(inlineAttachedImages(history, payloads("a", "b", "c", "d")))[0]).toHaveLength(3);
  });
});

describe("sliceKeepingImages", () => {
  it("moves the pictures from before the cut onto the first turn", () => {
    const history: AiChatMessage[] = [turn("Plane das", "a.png"), { role: "user", content: "Schritt 1" }];
    const sliced = sliceKeepingImages(history, 1, payloads("a.png"));

    expect(sentPaths(inlineAttachedImages(sliced, payloads("a.png")))).toEqual([["a.png"]]);
  });
});

describe("attachImageData beside the attachments", () => {
  it("keeps the attached images", async () => {
    const { attachImageData } = await import("./imageAttachments");
    // The document image cannot resolve (no folder is open in this mock), so
    // what survives is what inlineAttachedImages put there.
    const history: AiChatMessage[] = [
      { role: "user", content: "Frage", imagePaths: ["images/doc.png"] },
      turn("Und das?", "a.png")
    ];
    const result = await attachImageData(inlineAttachedImages(history, payloads("a.png")));

    expect(sentPaths(result)).toEqual([[], ["a.png"]]);
  });
});
