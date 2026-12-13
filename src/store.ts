// 削除したファイルの控え（ストア）。Obsidian に依存しない：読み書きは BlobIO を通す。
//
// 構成：
//   index.json … 控えの一覧（StashEntry[]）
//   blobs/<id>  … ファイル1つ分の中身
// ノートの中で削除された文章（text を持つ控え）は、中身を一覧に直接持つ（保存のたびに照らし合わせるため）。
// 一覧と中身は同じ場所に置く（片方だけが別の端末に同期されて食い違うことがないように）。

import type { RemovedText } from "./text-diff";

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
  /** ノートの中で削除された文章の控え。このとき root はそのノートのパスで、items は空。 */
  text?: RemovedText;
}

export interface BlobIO {
  readIndex(): Promise<string | null>;
  writeIndex(text: string): Promise<void>;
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

const DAY = 24 * 60 * 60 * 1000;

export class TrashStore {
  /** 古い順。 */
  private list: StashEntry[] = [];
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
    const entries = isIndex(parsed) ? parsed.entries : [];
    const blobs = new Set(await this.io.listBlobs());
    this.list = entries.filter((e) => e.items.every((i) => !i.blob || blobs.has(i.blob)));
    const used = new Set(this.list.flatMap((e) => e.items.flatMap((i) => (i.blob ? [i.blob] : []))));
    for (const b of blobs) if (!used.has(b)) await this.io.removeBlob(b).catch(() => undefined);
    if (this.list.length !== entries.length) await this.save();
    this.emit();
  }

  /** ファイルとフォルダの削除の控え（ノートの中の文章を除く）。古い順。 */
  get deletions(): StashEntry[] {
    return this.list.filter((e) => !e.text);
  }

  /** 一番新しい batch の、ファイルとフォルダの削除の控え（無ければ空）。 */
  latestBatch(): StashEntry[] {
    const deletions = this.deletions;
    const last = deletions[deletions.length - 1];
    return last ? deletions.filter((e) => e.batch === last.batch) : [];
  }

  /** そのノートから削除された文章の控え。 */
  textsOf(path: string): StashEntry[] {
    return this.list.filter((e) => e.text && e.root === path);
  }

  /** ノートやフォルダの名前が変わったら、文章の控えの行き先も付け替える。 */
  async renamed(oldPath: string, newPath: string): Promise<void> {
    let changed = false;
    for (const e of this.list) {
      if (!e.text) continue;
      if (e.root === oldPath || e.root.startsWith(oldPath + "/")) {
        e.root = newPath + e.root.slice(oldPath.length);
        changed = true;
      }
    }
    if (!changed) return;
    await this.save();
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

  /** 控えを一覧から外し、中身も消す。 */
  async remove(ids: string[]): Promise<void> {
    const gone = this.list.filter((e) => ids.includes(e.id));
    if (gone.length === 0) return;
    this.list = this.list.filter((e) => !ids.includes(e.id));
    await this.save();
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

  private save(): Promise<void> {
    // 書き込みを順番に並べる（重なると古い一覧で上書きされうる）
    const text = JSON.stringify({ version: 1, entries: this.list });
    this.writing = this.writing.catch(() => undefined).then(() => this.io.writeIndex(text));
    return this.writing;
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }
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
