// 削除の捕捉。Vault の adapter の削除系メソッドを包み、消える直前に中身を控えに取る。
//
// adapter 層で包む理由：ファイル一覧の「削除」（fileManager.trashFile）は、設定が「システムのゴミ箱」だと
// vault.trash を通らずに adapter.trashSystem を直接呼ぶ。vault.trash / vault.delete / 他のプラグインの
// 削除も、最後はすべて adapter の trashSystem・trashLocal・remove・rmdir のどれかに行き着く。

import { around } from "monkey-around";
import { FileView, TextFileView, TFile, TFolder, type App, type DataAdapter, type TAbstractFile } from "obsidian";
import { newId, type StashEntry, type StashItem, type TrashStore } from "./store";

const METHODS = ["trashSystem", "trashLocal", "remove", "rmdir"] as const;
type Method = (typeof METHODS)[number];
type AnyFn = (this: DataAdapter, path: string, ...rest: unknown[]) => Promise<unknown>;

/** 続けて削除されたものを、一度の Undo で戻す1組にまとめる間隔。 */
export const BATCH_GAP_MS = 1500;

export interface CaptureOptions {
  /** 1回の削除で控えを取る上限。0 なら無制限。 */
  maxEntryBytes: number;
}

export type CaptureEvent =
  | { kind: "captured"; entry: StashEntry }
  | { kind: "skipped"; path: string; reason: "tooLarge" | "error"; detail?: string };

class TooLarge extends Error {}

export class DeletionCapture {
  /** 控えを取っている最中のパス。trashSystem 失敗→trashLocal のように同じ削除が二度来たら素通しする。 */
  private readonly busy = new Set<string>();
  private lastAt = 0;
  private lastBatch = "";

  constructor(
    private readonly app: App,
    private readonly store: TrashStore,
    private readonly options: () => CaptureOptions,
    private readonly report: (e: CaptureEvent) => void,
  ) {}

  /** adapter を包む。戻り値で元に戻す。 */
  install(): () => void {
    const adapter = this.app.vault.adapter; // rules-allow: adapter（削除を捕捉する唯一の場所）
    const factories: Partial<Record<Method, (next: AnyFn) => AnyFn>> = {};
    const intercept = (path: string, run: () => Promise<unknown>) => this.intercept(path, run);
    for (const m of METHODS) {
      if (typeof (adapter as unknown as Record<string, unknown>)[m] !== "function") continue;
      factories[m] = (next: AnyFn) =>
        function (this: DataAdapter, path: string, ...rest: unknown[]) {
          return intercept(path, () => next.call(this, path, ...rest));
        };
    }
    return around(adapter as unknown as Record<Method, AnyFn>, factories);
  }

  private async intercept(path: string, run: () => Promise<unknown>): Promise<unknown> {
    const target = typeof path === "string" ? this.app.vault.getAbstractFileByPath(path) : null;
    // Vault の索引に無いもの（.obsidian の中など）と、二重の呼び出しは素通し
    if (!target || target.path === "/" || this.busy.has(target.path)) return run();

    this.busy.add(target.path);
    const startedAt = Date.now();
    try {
      let pending: StashEntry | null = null;
      try {
        pending = await this.snapshot(target, startedAt);
      } catch (e) {
        this.report({
          kind: "skipped",
          path: target.path,
          reason: e instanceof TooLarge ? "tooLarge" : "error",
          detail: e instanceof Error ? e.message : String(e),
        });
      }

      let result: unknown;
      try {
        result = await run();
      } catch (e) {
        if (pending) await this.store.discardBlobs(blobsOf(pending));
        throw e;
      }

      if (pending) {
        // trashSystem が false を返したときなど、実際には消えていなければ控えは要らない
        const stillThere = await this.app.vault.adapter.exists(target.path); // rules-allow: adapter
        if (stillThere) {
          await this.store.discardBlobs(blobsOf(pending));
        } else {
          await this.store.add(pending);
          this.report({ kind: "captured", entry: pending });
        }
      }
      return result;
    } finally {
      this.busy.delete(target.path);
      // 大きなファイルを続けて削除しても1組になるよう、間隔は前の削除が終わった時刻から数える
      this.lastAt = Date.now();
    }
  }

  private async snapshot(target: TAbstractFile, now: number): Promise<StashEntry> {
    const id = newId(now);
    const batch = now - this.lastAt <= BATCH_GAP_MS && this.lastBatch ? this.lastBatch : id;
    this.lastAt = now;
    this.lastBatch = batch;

    const limit = this.options().maxEntryBytes;
    const all = collect(target);
    const paths = new Set(all.map((f) => f.path));

    // エディタで開いていて、まだ保存されていない編集を先に書き出す（書き出さないと、直前の入力が控えに入らない）
    const opened: string[] = [];
    const unsaved: TextFileView[] = [];
    this.app.workspace.iterateAllLeaves((leaf) => {
      const file = leaf.view instanceof FileView ? leaf.view.file : null;
      if (!file || !paths.has(file.path)) return;
      if (!opened.includes(file.path)) opened.push(file.path);
      if (leaf.view instanceof TextFileView) unsaved.push(leaf.view);
    });
    for (const view of unsaved) {
      try {
        await view.save();
      } catch (e) {
        console.error("Trash Can Undo: could not save before deleting", e);
      }
    }

    const total = all.reduce((s, f) => s + (f instanceof TFile ? f.stat.size : 0), 0);
    if (limit > 0 && total > limit) throw new TooLarge(`${total} bytes`);

    const items: StashItem[] = [];
    const written: string[] = [];
    try {
      let n = 0;
      for (const f of all) {
        if (f instanceof TFile) {
          const blob = `${id}-${n++}`;
          const data = await this.app.vault.readBinary(f);
          await this.store.writeBlob(blob, data);
          written.push(blob);
          items.push({ path: f.path, folder: false, blob, size: data.byteLength, ctime: f.stat.ctime, mtime: f.stat.mtime });
        } else {
          items.push({ path: f.path, folder: true });
        }
      }
    } catch (e) {
      await this.store.discardBlobs(written);
      throw e;
    }

    return {
      id,
      batch,
      // 上の書き出し（保存）よりあとの時刻にする：「削除のあとに編集したか」の判断で、この保存を編集と見なさないため
      deletedAt: Date.now(),
      root: target.path,
      folder: target instanceof TFolder,
      items,
      size: items.reduce((s, i) => s + (i.size ?? 0), 0),
      opened,
    };
  }
}

/** target 自身と、フォルダならその中身すべて（浅い順）。 */
function collect(target: TAbstractFile): TAbstractFile[] {
  const out: TAbstractFile[] = [];
  const queue: TAbstractFile[] = [target];
  while (queue.length) {
    const f = queue.shift()!;
    out.push(f);
    if (f instanceof TFolder) queue.push(...f.children);
  }
  return out;
}

function blobsOf(e: StashEntry): string[] {
  return e.items.flatMap((i) => (i.blob ? [i.blob] : []));
}
