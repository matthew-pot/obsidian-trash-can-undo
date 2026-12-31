import { describe, expect, it, vi } from "vitest";
import { TFile, type App } from "obsidian";
import { TrashStore, type BlobIO, type StashEntry } from "../src/store";
import { EDIT_GAP_MS, EDIT_SPAN_MS, EditCapture } from "../src/text-capture";
import { diffEdit, nearbyText, previewText, revertEdit } from "../src/text-diff";

vi.mock("obsidian", () => ({ TFile: class {} }));

const para = (n: number) => `Paragraph ${n} has enough words in it to count as a real deletion.\n`;
const note = (ns: number[]) => ns.map(para).join("\n");
const undo = (before: string, after: string, current = after) => revertEdit(current, diffEdit(before, after));

describe("diffEdit and revertEdit", () => {
  it.each([
    ["one character deleted", "hello world\n", "hello word\n"],
    ["one character added", "hello\n", "hello!\n"],
    ["one character replaced", "cat\n", "cut\n"],
    ["a space deleted", "a b\n", "ab\n"],
    ["a line break added", "ab", "a\nb"],
    ["a blank line deleted", "a\n\nb\n", "a\nb\n"],
    ["a repeated letter deleted", "aaaa\n", "aaa\n"],
    ["everything deleted", note([1, 2]), ""],
    ["a note filled in", "", "x"],
    ["paragraphs moved", note([1, 2, 3]), note([3, 1, 2])],
    ["one of two equal paragraphs deleted", note([1, 2, 1]), note([1, 2])],
    ["several places at once", note([1, 2, 3, 4, 5]), note([1, 3, 6, 5]).replace("Paragraph 1", "Section 1")],
    ["an emoji replaced", "😀\n", "😁\n"],
    ["an emoji replaced by one with the same ending", "\u{1F600}\n", "\u{1FA00}\n"],
  ])("undoes %s", (_name, before, after) => {
    expect(undo(before, after)).toEqual({ content: before, result: "undone" });
  });

  it("never cuts a character in two", () => {
    expect(diffEdit("a😀b", "a😁b")[0]).toMatchObject({ removed: "😀", inserted: "😁", offset: 1 });
    expect(diffEdit("a\u{1F600}b", "a\u{1FA00}b")[0]).toMatchObject({ removed: "\u{1F600}", inserted: "\u{1FA00}" });
  });

  it("finds the place after the note has changed around it", () => {
    const now = "New first line\n\n" + note([1, 3]) + "\nNew last line\n";
    expect(undo(note([1, 2, 3]), note([1, 3]), now)).toEqual({
      content: "New first line\n\n" + note([1, 2, 3]) + "\nNew last line\n",
      result: "undone",
    });
    const line = "The quick brown fox jumps over the dog.\n";
    expect(undo(line, line.replace("the dog", "the lazy dog"), "Title\n" + line.replace("the dog", "the lazy dog"))).toEqual({
      content: "Title\n" + line,
      result: "undone",
    });
  });

  it("uses only one side when the other has changed", () => {
    const { content, result } = undo(note([1, 2, 3]), note([1, 3]), note([1, 9]));
    expect(result).toBe("undone");
    expect(content).toContain(para(1) + "\n" + para(2));
  });

  it("finds the place between other small edits nearby, if there is only one like it", () => {
    const [before, after] = ["# Title\n\nThe cat sat.\n", "# Title\n\nThe at sat.\n"];
    expect(undo(before, after, "# Title\n\n\nThe at sat!.\n")).toEqual({ content: "# Title\n\n\nThe cat sat!.\n", result: "undone" });
    const twice = "# Title\n\n\nThe at sat!. The at sat!.\n";
    expect(undo(before, after, twice)).toEqual({ content: twice, result: "changed" });
  });

  it("does not touch the note when the place has changed", () => {
    expect(undo("a cat\n", "a cut\n", "something else\n")).toEqual({ content: "something else\n", result: "changed" });
    // 短い削除は、位置が分からなければ末尾に加えない
    expect(undo("a cat\n", "a ct\n", "something else\n").result).toBe("changed");
    // 複数のうち1か所でも取り消せなければ、どこも変えない
    const now = note([1, 3]).replace("Paragraph 1", "Section 1");
    expect(undo(note([1, 2]), note([3, 2]).replace("Paragraph 2", "Section 2"), now)).toEqual({ content: now, result: "changed" });
  });

  it("does not guess between lines that look alike", () => {
    const list = (n: number) => "- [ ] task\n".repeat(n);
    const after = list(5) + "- [x] task\n" + list(5);
    // 前後が大きく変わり、チェックの付いた行がいくつもある
    const now = "- [x] task\n- [x] task\n- [x] task\n";
    expect(undo(list(11), after, now)).toEqual({ content: now, result: "changed" });
  });

  it("undoes any change between two texts, in many places at once", () => {
    let seed = 5;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const text = () => Array.from({ length: rnd(9) }, () => ["a", "b", "", "aa", " "][rnd(5)]).join(rnd(5) ? "\n" : "\r\n") + (rnd(2) ? "\n" : "");
    for (let i = 0; i < 2000; i++) {
      const [a, b] = [text(), text()];
      expect(undo(a, b).content).toBe(a);
    }
  });

  it("adds a deleted passage at the end when its place is gone, unless it is already there", () => {
    expect(undo(note([1, 2, 3]), note([1, 3]), "Something else")).toEqual({
      content: "Something else\n" + diffEdit(note([1, 2, 3]), note([1, 3]))[0]!.removed,
      result: "appended",
    });
    expect(undo(note([1, 2, 3]), note([1, 3]), note([2])).result).toBe("already");
    expect(undo(note([1, 2, 3]), note([1, 3]), note([1, 2, 3])).result).toBe("already");
  });

  it("shows the text around an edit on the same line", () => {
    expect(nearbyText(diffEdit("top\nThe cat sat.\nend", "top\nThe at sat.\nend")[0]!)).toEqual({ before: "The ", after: "at sat." });
  });

  it("shows spaces and line breaks in the preview", () => {
    expect(previewText("a\n b")).toBe("a b");
    expect(previewText(" \n\t")).toBe("␣↵⇥");
  });
});

function memoryIO(files: { index?: string; edits?: string } = {}): BlobIO & { files: typeof files } {
  return {
    files,
    readIndex: async () => files.index ?? null,
    writeIndex: async (t) => void (files.index = t),
    readEdits: async () => files.edits ?? null,
    writeEdits: async (t) => void (files.edits = t),
    appendEdits: async (t) => void (files.edits = (files.edits ?? "") + t),
    readBlob: async () => new ArrayBuffer(0),
    writeBlob: async () => undefined,
    removeBlob: async () => undefined,
    listBlobs: async () => [],
  };
}

async function setup() {
  const store = new TrashStore(memoryIO());
  await store.load();
  const capture = new EditCapture({} as App, store, () => ({ enabled: true, maxBytes: 0 }), () => undefined);
  let now = 1_000_000;
  let text = "";
  const save = async (next: string, wait = 2000, composing = "") => {
    now += wait;
    await capture.record("n.md", text, next, composing, now);
    text = next;
  };
  const edits = () => store.entries.map((e) => e.edit!.map((h) => [h.removed, h.inserted]));
  return { store, capture, save, edits };
}

describe("EditCapture", () => {
  it("joins typing into one edit, until a pause or a long time", async () => {
    const { save, edits } = await setup();
    await save("one");
    await save("one two");
    expect(edits()).toEqual([[["", "one two"]]]);
    await save("one two three", EDIT_GAP_MS + 1);
    expect(edits()).toEqual([[["", "one two"]], [["", " three"]]]);
    let t = "one two three";
    for (let ms = 0; ms <= EDIT_SPAN_MS; ms += 2000) await save((t += "."));
    expect(edits()).toHaveLength(3);
  });

  it("keeps text that was typed and deleted right away", async () => {
    const { save, edits } = await setup();
    await save("draft");
    await save("");
    expect(edits()).toEqual([[["", "draft"]], [["draft", ""]]]);
  });

  it("joins a deletion with what replaces it, and drops it when the text comes back", async () => {
    const { save, edits } = await setup();
    await save("old text");
    await save("text", EDIT_GAP_MS + 1);
    await save("new text");
    expect(edits()[1]).toEqual([["old", "new"]]);
    await save("new", EDIT_GAP_MS + 1);
    await save("new text", 60_000);
    expect(edits()).toHaveLength(2);
  });

  it("does not split at the conversion of an input method", async () => {
    const { save, edits } = await setup();
    await save("これはにほn", 2000, "にほn");
    await save("これは日本語です");
    expect(edits()).toEqual([[["", "これは日本語です"]]]);
    await save("これは日本です");
    expect(edits()).toHaveLength(2);
  });

  it("keeps edits in separate places apart, also within a line", async () => {
    const { save, edits, capture } = await setup();
    await save("The cat sat.\n\nThe dog ran.\n");
    capture.seal("n.md");
    await save("The at sat.\n\nThe dog ran.\n");
    await save("The at sat!.\n\nThe dog ran.\n");
    await save("The at sat!.\n\nThe dog ran!.\n");
    expect(edits().slice(1)).toEqual([[["c", ""]], [["", "!"]], [["", "!"]]]);
  });

  it("does not bring back an edit that was deleted forever", async () => {
    const { save, edits, store } = await setup();
    await save("secret");
    await store.remove(store.entries.map((e) => e.id));
    await save("secret and more");
    expect(edits()).toEqual([[["", " and more"]]]);
  });

  it("keeps writes in the order they were made", async () => {
    let data = "start\n";
    let queue: Promise<unknown> = Promise.resolve();
    const enqueue = <T>(run: () => Promise<T>): Promise<T> => {
      const p = queue.then(run, run);
      queue = p;
      return p;
    };
    const adapter = {
      write: (_: string, d: string) => enqueue(async () => void (data = d)),
      append: (_: string, d: string) => enqueue(async () => void (data += d)),
      process: (_: string, fn: (d: string) => string) => enqueue(async () => (data = fn(data))),
    };
    const file = Object.assign(new TFile(), { extension: "md", stat: { size: 1 } });
    const app = { vault: { adapter, getAbstractFileByPath: () => file } } as unknown as App;
    const store = new TrashStore(memoryIO());
    await store.load();
    const capture = new EditCapture(app, store, () => ({ enabled: true, maxBytes: 0 }), () => undefined);
    const uninstall = capture.install();
    await Promise.all([adapter.write("n.md", "written\n"), adapter.process("n.md", (d) => d + "processed\n"), adapter.append("n.md", "appended\n")]);
    uninstall();
    expect(data).toBe("written\nprocessed\nappended\n");
    let text = data;
    for (const e of [...store.entries].reverse()) text = revertEdit(text, e.edit!).content;
    expect(text).toBe("start\n");
  });

  it("starts a new edit after seal", async () => {
    const { save, edits, capture } = await setup();
    await save("one");
    capture.seal("n.md");
    await save("one two");
    expect(edits()).toHaveLength(2);
  });

  it("can undo any run of edits back to the start, and keeps all text that was ever saved", async () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let run = 0; run < 60; run++) {
      const { save, store, capture } = await setup();
      const start = Array.from({ length: rnd(6) }, () => `line ${rnd(4)}\n`).join("");
      await save(start);
      capture.seal("n.md");
      const base = store.entries.length;
      let text = start;
      const typed: string[] = [];
      for (let i = 0; i < 25; i++) {
        const at = rnd(text.length + 1);
        const word = rnd(3) > 0 ? `<${run}-${i}>` + ["", "\n", " "][rnd(3)]! : "";
        text = text.slice(0, at) + word + text.slice(at + rnd(8));
        if (word) typed.push(word.trim());
        await save(text, EDIT_GAP_MS * rnd(2) + 1);
      }
      const all = store.entries.slice(base);
      const kept = text + all.flatMap((e) => e.edit!.map((h) => h.removed + "\n" + h.inserted)).join("\n");
      // 後の入力で分断された語は、分かれたまま控えに入る。まるごと消えたものが無いことを確かめる
      for (const w of typed) expect(kept.includes(w) || kept.includes(w.slice(0, 2)) || kept.includes(w.slice(-2)), w).toBe(true);
      for (const e of [...all].reverse()) {
        const out = revertEdit(text, e.edit!);
        expect(out.result).toBe("undone");
        text = out.content;
      }
      expect(text).toBe(start);
    }
  });
});

describe("TrashStore with edits", () => {
  const file = (id: string, batch: string): StashEntry => ({ id, batch, deletedAt: 1, root: `${id}.md`, folder: false, items: [], size: 1, opened: [] });
  const edit = (id: string, root: string, deletedAt = 2): StashEntry => ({ ...file(id, id), root, deletedAt, edit: diffEdit("ab", "a") });

  it("leaves edits out of Ctrl/Cmd+Z and follows renames", async () => {
    const io = memoryIO();
    const store = new TrashStore(io);
    await store.load();
    await store.add(file("a", "1"));
    await store.putEdit(edit("t", "dir/Note.md"));
    expect(store.latestBatch().map((e) => e.id)).toEqual(["a"]);
    await store.renamed("dir", "moved");
    const again = new TrashStore(io);
    await again.load();
    expect(again.entries.map((e) => [e.id, e.root])).toEqual([["a", "a.md"], ["t", "moved/Note.md"]]);
    expect(io.files.index).not.toContain("Note.md");
  });

  it("replaces an edit, removes it, and survives a line cut short", async () => {
    const io = memoryIO();
    const store = new TrashStore(io);
    await store.load();
    await store.putEdit(edit("t", "1.md"));
    await store.putEdit(edit("u", "2.md", 3));
    await store.putEdit(edit("t", "1.md", 4));
    expect(store.entries.map((e) => e.id)).toEqual(["u", "t"]);
    await store.remove(["u"]);
    io.files.edits += '{"put":{"id":"cut';
    const again = new TrashStore(io);
    await again.load();
    expect(again.entries.map((e) => [e.id, e.deletedAt])).toEqual([["t", 4]]);
    expect(io.files.edits!.split("\n")).toHaveLength(2);
  });

  it("keeps the log from growing without limit", async () => {
    const io = memoryIO();
    const store = new TrashStore(io);
    await store.load();
    for (let i = 0; i < 2000; i++) await store.putEdit(edit("t", "1.md", i));
    expect(io.files.edits!.split("\n").length).toBeLessThan(600);
    const again = new TrashStore(io);
    await again.load();
    expect(again.entries[0]!.deletedAt).toBe(1999);
  });

  it("keeps the deleted files when the edits cannot be read", async () => {
    const io = memoryIO({ index: JSON.stringify({ version: 1, entries: [file("a", "1")] }), edits: "unread" });
    io.readEdits = () => Promise.reject(new Error("no access"));
    const log = vi.spyOn(console, "error").mockReturnValue(undefined);
    const store = new TrashStore(io);
    await store.load();
    log.mockRestore();
    await store.add(file("b", "2"));
    expect(store.deletions.map((e) => e.id)).toEqual(["a", "b"]);
    await store.putEdit(edit("t", "n.md"));
    expect(io.files.edits!.startsWith("unread")).toBe(true);
  });

  it("takes over the text kept by 0.2.0", async () => {
    const text = { content: "b", offset: 1, before: "a", after: "" };
    const io = memoryIO({ index: JSON.stringify({ version: 1, entries: [file("a", "1"), { ...file("t", "t"), root: "n.md", text }] }) });
    const store = new TrashStore(io);
    await store.load();
    expect(revertEdit("a", store.get("t")!.edit!)).toEqual({ content: "ab", result: "undone" });
    expect(store.deletions.map((e) => e.id)).toEqual(["a"]);
    expect(io.files.index).not.toContain('"t"');
    expect(io.files.edits).toContain('"t"');
  });
});
