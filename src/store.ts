// 削除したファイルの控え（ストア）。Obsidian に依存しない：読み書きは BlobIO を通す。
//
// 構成：
//   index.json … 削除したファイルとフォルダの控えの一覧（StashEntry[]）
//   blobs/<id>  … ファイル1つ分の中身
//   edits.jsonl … ノートの編集の控え（edit を持つ StashEntry）。1行に1つ、put（追加・上書き）か del（削除）
// 編集は入力中に数秒ごとに増えるので、全体を書き直さずに末尾に書き足し、無駄な行が増えたらまとめて書き直す。
// 一覧と中身は同じ場所に置く（片方だけが別の端末に同期されて食い違うことがないように）。

import type { EditHunk } from "./text-diff";

export interface StashItem {
  /** 削除されたときのパス。 */
  path: string;
  folder: boolean;
  /** ファイルの中身の控えの名前（フォルダには無い）。 */
  blob?: string;
  size?: number;
  ctime?: number;
  mtime?: number;
}

export interface StashEntry {
  id: string;
  /** 同時に削除されたもの（複数選択して削除など）は同じ batch を持ち、Undo で一緒に戻る。 */
  batch: string;
  deletedAt: number;
  /** 削除されたもの（ファイルかフォルダ）のパス。 */
  root: string;
  folder: boolean;
  /** root 自身と、フォルダならその中身すべて。浅い順。 */
  items: StashItem[];
  /** 中身の合計バイト数。 */
  size: number;
  /** 削除されたときにタブで開いていたファイルのパス。 */
  opened: string[];
  /** ノートの編集の控え。このとき root はそのノートのパスで、items は空。 */
  edit?: EditHunk[];
}

/** 0.2.0 が index.json に入れていた、ノートから削除された文章の控え。 */
interface LegacyTextEntry extends StashEntry {
  text?: { content: string; offset: number; before: string; after: string };
}

type LogLine = { put: StashEntry } | { del: string[] };

export interface BlobIO {
  readIndex(): Promise<string | null>;
  writeIndex(text: string): Promise<void>;
  readEdits(): Promise<string | null>;
  writeEdits(text: string): Promise<void>;
  appendEdits(text: string): Promise<void>;
  readBlob(name: string): Promise<ArrayBuffer>;
  writeBlob(name: string, data: ArrayBuffer): Promise<void>;
  removeBlob(name: string): Promise<void>;
  listBlobs(): Promise<string[]>;
}

export interface PurgeLimits {
  /** これより古い控えを消す。0 なら無期限。 */
  keepDays: number;
  /** 合計がこれを超えたら古い順に消す。0 なら無制限。 */
  maxTotalBytes: number;
}

/** 編集のログに、要らない行がこれだけ（と、生きている控えの数だけ）たまったら書き直す。 */
const LOG_SLACK = 500;

const DAY = 24 * 60 * 60 * 1000;

export class TrashStore {
  /** 古い順。 */
  private list: StashEntry[] = [];
  /** edits.jsonl の行数。読み込めていなければ null（読めなかった控えを消さないよう、書き直さない）。 */
  private logLines: number | null = null;
  private writing: Promise<void> = Promise.resolve();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly io: BlobIO) {}

  get entries(): readonly StashEntry[] {
    return this.list;
  }

  get totalSize(): number {
    return this.list.reduce((sum, e) => sum + e.size, 0);
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** 一覧を読み、中身の無い控えと、どの控えにも属さない中身を片付ける。 */
  async load(): Promise<void> {
    const text = await this.io.readIndex();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    const indexed: LegacyTextEntry[] = isIndex(parsed) ? parsed.entries : [];
    const entries = indexed.filter((e) => !e.text);
    const legacy = indexed.flatMap((e) => (e.text ? [fromLegacy(e, e.text)] : []));
    // 編集の控えが読めなくても、削除したファイルの控えは使えるようにする（読めなかったログには書き足すだけで、書き直さない）
    const log = await this.io.readEdits().then(readLog, (e: unknown) => {
      console.error("Trash Can Undo: could not read the edits", e);
      return null;
    });
    const blobs = new Set(await this.io.listBlobs());
    const files = entries.filter((e) => e.items.every((i) => !i.blob || blobs.has(i.blob)));
    const edits = new Map([...legacy, ...(log?.entries ?? [])].map((e) => [e.id, e]));
    this.list = [...files, ...edits.values()].sort((a, b) => a.deletedAt - b.deletedAt);
    this.logLines = log ? log.lines : null;
    const used = new Set(this.list.flatMap((e) => e.items.flatMap((i) => (i.blob ? [i.blob] : []))));
    for (const b of blobs) if (!used.has(b)) await this.io.removeBlob(b).catch(() => undefined);
    // 先に編集のログへ移してから、一覧から外す（途中で止まっても失われないように）
    if (!log) await this.log(legacy.map((e) => ({ put: e })));
    else if (legacy.length > 0 || log.lines !== edits.size) await this.rewriteLog();
    if (files.length !== indexed.length) await this.save();
    this.emit();
  }

  /** ファイルとフォルダの削除の控え（ノートの編集を除く）。古い順。 */
  get deletions(): StashEntry[] {
    return this.list.filter((e) => !e.edit);
  }

  /** 一番新しい batch の、ファイルとフォルダの削除の控え（無ければ空）。 */
  latestBatch(): StashEntry[] {
    const deletions = this.deletions;
    const last = deletions[deletions.length - 1];
    return last ? deletions.filter((e) => e.batch === last.batch) : [];
  }

  /** ノートやフォルダの名前が変わったら、編集の控えの行き先も付け替える。 */
  async renamed(oldPath: string, newPath: string): Promise<void> {
    const moved = this.list.filter((e) => e.edit && (e.root === oldPath || e.root.startsWith(oldPath + "/")));
    if (moved.length === 0) return;
    for (const e of moved) e.root = newPath + e.root.slice(oldPath.length);
    await this.log(moved.map((e) => ({ put: e })));
    this.emit();
  }

  get(id: string): StashEntry | undefined {
    return this.list.find((e) => e.id === id);
  }

  readBlob(name: string): Promise<ArrayBuffer> {
    return this.io.readBlob(name);
  }

  writeBlob(name: string, data: ArrayBuffer): Promise<void> {
    return this.io.writeBlob(name, data);
  }

  /** 書きかけの控えを捨てるとき用。 */
  async discardBlobs(names: string[]): Promise<void> {
    for (const n of names) await this.io.removeBlob(n).catch(() => undefined);
  }

  async add(entry: StashEntry): Promise<void> {
    this.list.push(entry);
    await this.save();
    this.emit();
  }

  /** ノートの編集の控えを加える。同じ id のものがあれば置き換えて、一番新しいものにする。 */
  async putEdit(entry: StashEntry): Promise<void> {
    const at = this.list.findLastIndex((e) => e.id === entry.id);
    if (at >= 0) this.list.splice(at, 1);
    this.list.push(entry);
    this.emit();
    await this.log([{ put: entry }]);
  }

  /** 控えを一覧から外し、中身も消す。 */
  async remove(ids: string[]): Promise<void> {
    const doomed = new Set(ids);
    const gone = this.list.filter((e) => doomed.has(e.id));
    if (gone.length === 0) return;
    this.list = this.list.filter((e) => !doomed.has(e.id));
    const edits = gone.filter((e) => e.edit).map((e) => e.id);
    if (edits.length > 0) await this.log([{ del: edits }]);
    if (edits.length < gone.length) await this.save();
    this.emit();
    await this.discardBlobs(gone.flatMap((e) => e.items.flatMap((i) => (i.blob ? [i.blob] : []))));
  }

  /** 期限切れの控えと、容量を超えた分の古い控えを消す。消した数を返す。 */
  async purge(now: number, limits: PurgeLimits): Promise<number> {
    const doomed = new Set<string>();
    if (limits.keepDays > 0) {
      for (const e of this.list) if (now - e.deletedAt > limits.keepDays * DAY) doomed.add(e.id);
    }
    if (limits.maxTotalBytes > 0) {
      let total = this.list.filter((e) => !doomed.has(e.id)).reduce((s, e) => s + e.size, 0);
      for (const e of this.list) {
        if (total <= limits.maxTotalBytes) break;
        if (doomed.has(e.id)) continue;
        doomed.add(e.id);
        total -= e.size;
      }
    }
    await this.remove([...doomed]);
    return doomed.size;
  }

  private log(lines: LogLine[]): Promise<void> {
    const live = this.list.length - this.deletions.length;
    if (this.logLines !== null && this.logLines + lines.length > live * 2 + LOG_SLACK) return this.rewriteLog();
    if (this.logLines !== null) this.logLines += lines.length;
    const text = toLog(lines);
    return this.enqueue(() => this.io.appendEdits(text));
  }

  private rewriteLog(): Promise<void> {
    const edits = this.list.filter((e) => e.edit);
    this.logLines = edits.length;
    const text = toLog(edits.map((e) => ({ put: e })));
    return this.enqueue(() => this.io.writeEdits(text));
  }

  private save(): Promise<void> {
    const text = JSON.stringify({ version: 1, entries: this.deletions });
    return this.enqueue(() => this.io.writeIndex(text));
  }

  /** 書き込みを順番に並べる（重なると古い内容で上書きされうる）。 */
  private enqueue(write: () => Promise<void>): Promise<void> {
    this.writing = this.writing.catch(() => undefined).then(write);
    return this.writing;
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }
}

function toLog(lines: LogLine[]): string {
  return lines.map((l) => JSON.stringify(l) + "\n").join("");
}

/** 編集のログを読む。書きかけで終わった行などの読めない行は飛ばす。 */
function readLog(text: string | null): { entries: StashEntry[]; lines: number } {
  const entries = new Map<string, StashEntry>();
  let lines = 0;
  for (const line of (text ?? "").split("\n")) {
    if (line === "") continue;
    lines++;
    try {
      const l = JSON.parse(line) as { put?: StashEntry; del?: string[] };
      if (l.put && Array.isArray(l.put.edit) && Array.isArray(l.put.items)) entries.set(l.put.id, l.put);
      if (Array.isArray(l.del)) for (const id of l.del) entries.delete(id);
    } catch {
      // 読めない行。lines と控えの数が合わなくなるので、読み込みのあとで書き直される
    }
  }
  return { entries: [...entries.values()], lines };
}

function fromLegacy(entry: LegacyTextEntry, text: NonNullable<LegacyTextEntry["text"]>): StashEntry {
  const { text: _, ...rest } = entry;
  return { ...rest, edit: [{ removed: text.content, inserted: "", offset: text.offset, before: text.before, after: text.after }] };
}

function isIndex(v: unknown): v is { version: 1; entries: StashEntry[] } {
  if (typeof v !== "object" || v === null) return false;
  const o = v as { version?: unknown; entries?: unknown };
  return o.version === 1 && Array.isArray(o.entries);
}

/** 衝突しにくい短い ID。 */
export function newId(now: number = Date.now()): string {
  return now.toString(36) + Math.random().toString(36).slice(2, 8);
}
