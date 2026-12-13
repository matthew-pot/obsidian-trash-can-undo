import { describe, expect, it } from "vitest";
import { TrashStore, type BlobIO, type StashEntry } from "../src/store";
import { putBack, removedTexts, visibleLength } from "../src/text-diff";

const para = (n: number) => `Paragraph ${n} has enough words in it to count as a real deletion.\n`;
const note = (ns: number[]) => ns.map(para).join("\n");

describe("removedTexts", () => {
  it("finds a deleted paragraph with its place", () => {
    const before = note([1, 2, 3]);
    const after = note([1, 3]);
    const [r, ...rest] = removedTexts(before, after, 30);
    expect(rest).toEqual([]);
    expect(r!.content.trim()).toBe(para(2).trim());
    expect(before.slice(r!.offset, r!.offset + r!.content.length)).toBe(r!.content);
    expect(before.endsWith(r!.after) || before.includes(r!.before + r!.content + r!.after)).toBe(true);
  });

  it("finds text deleted from the middle of a line", () => {
    const before = "Keep this. Remove this whole sentence that is long enough to keep. Keep that.\n";
    const after = "Keep this. Keep that.\n";
    const [r] = removedTexts(before, after, 30);
    expect(r!.content).toBe("Remove this whole sentence that is long enough to keep. ");
  });

  it("ignores short deletions, typing, moves and reordering", () => {
    expect(removedTexts("hello world\n", "hello\n", 30)).toEqual([]);
    expect(removedTexts(note([1, 2]), note([1, 2]) + "more text typed at the end of the note\n", 30)).toEqual([]);
    expect(removedTexts(note([1, 2, 3]), note([3, 1, 2]), 30)).toEqual([]);
    expect(removedTexts("", note([1]), 30)).toEqual([]);
  });

  it("finds several deletions in one save", () => {
    const rs = removedTexts(note([1, 2, 3, 4, 5]), note([1, 3, 5]), 30);
    expect(rs.map((r) => r.content.trim())).toEqual([para(2).trim(), para(4).trim()]);
  });

  it("keeps a whole emptied note", () => {
    const [r] = removedTexts(note([1, 2]), "", 30);
    expect(r!.content).toBe(note([1, 2]));
    expect(r!.before).toBe("");
    expect(r!.after).toBe("");
  });

  it("counts characters without spaces", () => {
    expect(visibleLength(" a b\n\tc ")).toBe(3);
    expect(removedTexts("日本語の文章をここに書いて、それを削除します。\n残る\n", "残る\n", 10)).toHaveLength(1);
  });
});

describe("putBack", () => {
  it("puts the text back where it was", () => {
    const before = note([1, 2, 3]);
    const [r] = removedTexts(before, note([1, 3]), 30);
    expect(putBack(note([1, 3]), r!)).toEqual({ content: before, placement: "placed" });
  });

  it("finds the place after the note has changed around it", () => {
    const before = note([1, 2, 3]);
    const [r] = removedTexts(before, note([1, 3]), 30);
    const now = "New first line\n\n" + note([1, 3]) + "\nNew last line\n";
    const out = putBack(now, r!);
    expect(out.placement).toBe("placed");
    expect(out.content).toBe("New first line\n\n" + before + "\nNew last line\n");
  });

  it("uses only one side when the other has changed", () => {
    const [r] = removedTexts(note([1, 2, 3]), note([1, 3]), 30);
    const out = putBack(note([1, 9]), r!);
    expect(out.placement).toBe("placed");
    expect(out.content.indexOf(para(2))).toBeGreaterThan(out.content.indexOf(para(1)));
    expect(out.content.indexOf(para(2))).toBeLessThan(out.content.indexOf(para(9)));
  });

  it("appends when the place is gone, and does nothing when the text is there", () => {
    const [r] = removedTexts(note([1, 2, 3]), note([1, 3]), 30);
    expect(putBack("Something else entirely", r!)).toEqual({ content: "Something else entirely\n" + r!.content, placement: "appended" });
    expect(putBack(note([2]), r!).placement).toBe("already");
  });

  it("refills an emptied note", () => {
    const [r] = removedTexts(note([1, 2]), "", 30);
    expect(putBack("", r!)).toEqual({ content: note([1, 2]), placement: "placed" });
  });
});

function memoryIO(): BlobIO {
  let index: string | null = null;
  return {
    readIndex: async () => index,
    writeIndex: async (t) => void (index = t),
    readBlob: async () => new ArrayBuffer(0),
    writeBlob: async () => undefined,
    removeBlob: async () => undefined,
    listBlobs: async () => [],
  };
}

describe("TrashStore with text", () => {
  const file = (id: string, batch: string): StashEntry => ({ id, batch, deletedAt: 1, root: `${id}.md`, folder: false, items: [], size: 1, opened: [] });
  const text = (id: string, root: string): StashEntry => ({
    ...file(id, id),
    root,
    text: { content: "x", offset: 0, before: "", after: "" },
  });

  it("leaves text out of Ctrl/Cmd+Z and follows renames", async () => {
    const io = memoryIO();
    const store = new TrashStore(io);
    await store.add(file("a", "1"));
    await store.add(text("t", "dir/Note.md"));
    expect(store.latestBatch().map((e) => e.id)).toEqual(["a"]);
    expect(store.deletions.map((e) => e.id)).toEqual(["a"]);
    await store.renamed("dir", "moved");
    expect(store.textsOf("moved/Note.md").map((e) => e.id)).toEqual(["t"]);
    expect(store.get("a")!.root).toBe("a.md");
    const again = new TrashStore(io);
    await again.load();
    expect(again.entries.map((e) => [e.id, e.root])).toEqual([["a", "a.md"], ["t", "moved/Note.md"]]);
  });
});
