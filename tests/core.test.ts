import { describe, expect, it } from "vitest";
import { absoluteTime, relativeTime } from "../src/time";
import { ancestorsOf, displayName, formatSize, freePath, remap } from "../src/paths";
import { TrashStore, type BlobIO, type StashEntry } from "../src/store";
import { isUndoKey, shouldUndoDeletion, type KeyLike, type UndoContext } from "../src/undo-key";

describe("paths", () => {
  it("freePath numbers files before the extension and folders after the whole name", () => {
    const taken = new Set(["a/Note.md", "a/Note 1.md", "v1.2"]);
    const exists = (p: string) => taken.has(p);
    expect(freePath("a/Note.md", false, exists)).toBe("a/Note 2.md");
    expect(freePath("a/Other.md", false, exists)).toBe("a/Other.md");
    expect(freePath("v1.2", true, exists)).toBe("v1.2 1");
  });
  it("remap and ancestors", () => {
    expect(remap("x/y/z.md", "x/y", "x/y 1")).toBe("x/y 1/z.md");
    expect(() => remap("x/yy/z.md", "x/y", "q")).toThrow();
    expect(ancestorsOf("a/b/c.md")).toEqual(["a", "a/b"]);
    expect(ancestorsOf("c.md")).toEqual([]);
  });
  it("displayName drops .md only", () => {
    expect(displayName("a/Note.md")).toBe("Note");
    expect(displayName("a/pic.png")).toBe("pic.png");
    expect(displayName("Folder")).toBe("Folder");
  });
  it("formatSize", () => {
    expect(formatSize(500)).toBe("500 B");
    expect(formatSize(1536)).toBe("1.5 KB");
    expect(formatSize(300 * 1024 * 1024)).toBe("300 MB");
  });
});

function memoryIO() {
  const blobs = new Map<string, ArrayBuffer>();
  let index: string | null = null;
  const io: BlobIO = {
    readIndex: async () => index,
    writeIndex: async (t) => void (index = t),
    readEdits: async () => null,
    writeEdits: async () => undefined,
    appendEdits: async () => undefined,
    readBlob: async (n) => blobs.get(n)!,
    writeBlob: async (n, d) => void blobs.set(n, d),
    removeBlob: async (n) => void blobs.delete(n),
    listBlobs: async () => [...blobs.keys()],
  };
  return { io, blobs, getIndex: () => index };
}

function entry(id: string, batch: string, deletedAt: number, size = 10): StashEntry {
  return { id, batch, deletedAt, root: `${id}.md`, folder: false, items: [{ path: `${id}.md`, folder: false, blob: `${id}-0`, size }], size, opened: [] };
}

describe("TrashStore", () => {
  it("groups the latest batch and removes blobs with entries", async () => {
    const { io, blobs } = memoryIO();
    const store = new TrashStore(io);
    for (const [id, b, t] of [["a", "1", 1], ["b", "2", 2], ["c", "2", 3]] as const) {
      await store.writeBlob(`${id}-0`, new ArrayBuffer(1));
      await store.add(entry(id, b, t));
    }
    expect(store.latestBatch().map((e) => e.id)).toEqual(["b", "c"]);
    await store.remove(["b", "c"]);
    expect(store.latestBatch().map((e) => e.id)).toEqual(["a"]);
    expect([...blobs.keys()]).toEqual(["a-0"]);
  });

  it("purges by age, then oldest first by total size", async () => {
    const { io } = memoryIO();
    const store = new TrashStore(io);
    const day = 86_400_000;
    for (const [id, t] of [["old", 0], ["mid", 9 * day], ["new", 10 * day]] as const) {
      await store.writeBlob(`${id}-0`, new ArrayBuffer(1));
      await store.add(entry(id, id, t, 100));
    }
    expect(await store.purge(10 * day, { keepDays: 5, maxTotalBytes: 0 })).toBe(1);
    expect(await store.purge(10 * day, { keepDays: 0, maxTotalBytes: 150 })).toBe(1);
    expect(store.entries.map((e) => e.id)).toEqual(["new"]);
  });

  it("load drops entries whose blobs are gone and orphan blobs", async () => {
    const { io, blobs } = memoryIO();
    const first = new TrashStore(io);
    await first.writeBlob("a-0", new ArrayBuffer(1));
    await first.add(entry("a", "a", 1));
    await first.add(entry("b", "b", 2)); // b-0 は書かれていない
    blobs.set("stray", new ArrayBuffer(1));
    const second = new TrashStore(io);
    await second.load();
    expect(second.entries.map((e) => e.id)).toEqual(["a"]);
    expect([...blobs.keys()]).toEqual(["a-0"]);
  });

  it("load survives a broken index", async () => {
    const { io } = memoryIO();
    await io.writeIndex("{not json");
    const store = new TrashStore(io);
    await store.load();
    expect(store.entries).toEqual([]);
  });
});

const key = (o: Partial<KeyLike>): KeyLike => ({
  key: "z", code: "KeyZ", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false, ...o,
});

describe("undo key", () => {
  it("matches Cmd+Z on Mac and Ctrl+Z elsewhere, not redo", () => {
    expect(isUndoKey(key({ metaKey: true }), true)).toBe(true);
    expect(isUndoKey(key({ ctrlKey: true }), true)).toBe(false);
    expect(isUndoKey(key({ ctrlKey: true }), false)).toBe(true);
    expect(isUndoKey(key({ metaKey: true, shiftKey: true }), true)).toBe(false);
    expect(isUndoKey(key({ metaKey: true, key: "я" }), true)).toBe(true); // 英字以外の配列は位置で判断
    expect(isUndoKey(key({ metaKey: true, key: ";", code: "KeyZ" }), true)).toBe(false); // Dvorak：Z の位置は「;」
    expect(isUndoKey(key({ metaKey: true, key: "q", code: "KeyZ" }), true)).toBe(false); // 英字の別配列：Z の位置でも別の字
    expect(isUndoKey(key({ metaKey: true, key: "z", code: "Slash" }), true)).toBe(true); // Dvorak の Z
    expect(isUndoKey(key({ metaKey: true, defaultPrevented: true }), true)).toBe(false);
  });

  const base: UndoContext = { focus: "other", latestDeletedAt: 1000, activeEditedAt: null, now: 2000, windowMinutes: 10, inEditor: true };
  it("decides when Ctrl/Cmd+Z restores", () => {
    expect(shouldUndoDeletion(base)).toBe(true);
    expect(shouldUndoDeletion({ ...base, latestDeletedAt: null })).toBe(false);
    expect(shouldUndoDeletion({ ...base, focus: "input" })).toBe(false);
    expect(shouldUndoDeletion({ ...base, focus: "modal" })).toBe(false);
    expect(shouldUndoDeletion({ ...base, focus: "editor" })).toBe(true);
    expect(shouldUndoDeletion({ ...base, focus: "editor", inEditor: false })).toBe(false);
    expect(shouldUndoDeletion({ ...base, activeEditedAt: 1500 })).toBe(false);
    expect(shouldUndoDeletion({ ...base, activeEditedAt: 500 })).toBe(true);
    expect(shouldUndoDeletion({ ...base, now: 1000 + 11 * 60_000 })).toBe(false);
    expect(shouldUndoDeletion({ ...base, now: 1000 + 11 * 60_000, windowMinutes: 0 })).toBe(true);
  });
});

describe("time", () => {
  it("relative and absolute times follow the locale", () => {
    const now = Date.UTC(2026, 11, 12, 12, 0, 0);
    expect(relativeTime(now - 3 * 60_000, now, "en")).toBe("3 minutes ago");
    expect(relativeTime(now - 3 * 60_000, now, "ja")).toBe("3 分前");
    expect(relativeTime(now - 24 * 3600_000, now, "en")).toBe("yesterday");
    expect(relativeTime(now - 2_000, now, "en")).toBe("2 seconds ago");
    expect(absoluteTime(now, "en")).toMatch(/2026/);
  });
});
