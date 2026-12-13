// ノートの中で削除された文章の捕捉。Vault の adapter の書き込み（write・process）を包み、
// 書き込む前の内容と比べて、消えた文章を控えに取る。
//
// adapter 層で包む理由はファイルの削除と同じ：エディタの保存（vault.modify）、vault.process、
// ほかのプラグインや同期の書き込みも、最後は adapter の write か process に行き着く。

import { around } from "monkey-around";
import { TFile, type App, type DataAdapter } from "obsidian";
import { newId, type StashEntry, type TrashStore } from "./store";
import { removedTexts } from "./text-diff";

type AnyFn = (this: DataAdapter, path: string, ...rest: unknown[]) => Promise<unknown>;

export interface TextCaptureOptions {
  enabled: boolean;
  /** これより短い（空白と改行を除いた文字数）削除は控えない。 */
  minChars: number;
  /** 書き込む前の内容を読むノートの大きさの上限。0 なら無制限。 */
  maxBytes: number;
}

export class TextDeletionCapture {
  constructor(
    private readonly app: App,
    private readonly store: TrashStore,
    private readonly options: () => TextCaptureOptions,
    private readonly report: (entry: StashEntry) => void,
  ) {}

  /** adapter を包む。戻り値で元に戻す。 */
  install(): () => void {
    const adapter = this.app.vault.adapter; // rules-allow: adapter（書き込みを捕捉する唯一の場所）
    const watched = (path: unknown) => this.watched(path);
    const compare = (path: string, before: string, after: string) => this.compare(path, before, after);
    const readOld = (path: string) => adapter.read(path).catch(() => null); // rules-allow: adapter

    return around(adapter as unknown as Record<"write" | "process", AnyFn>, {
      write: (next: AnyFn) =>
        async function (this: DataAdapter, path: string, ...rest: unknown[]) {
          const data = rest[0];
          if (!watched(path) || typeof data !== "string") return next.call(this, path, ...rest);
          const before = await readOld(path);
          const result = await next.call(this, path, ...rest);
          if (before !== null) compare(path, before, data);
          return result;
        },
      process: (next: AnyFn) =>
        async function (this: DataAdapter, path: string, ...rest: unknown[]) {
          const fn = rest[0];
          if (!watched(path) || typeof fn !== "function") return next.call(this, path, ...rest);
          let change: [string, string] | null = null;
          const wrapped = (data: string): string => {
            const out = (fn as (data: string) => string)(data);
            change = [data, out];
            return out;
          };
          const result = await next.call(this, path, wrapped, ...rest.slice(1));
          if (change) compare(path, ...(change as [string, string]));
          return result;
        },
    });
  }

  /** 見張るのは保管庫の索引にある Markdown のノートだけ（設定フォルダの中などは素通し）。 */
  private watched(path: unknown): boolean {
    const o = this.options();
    if (!o.enabled || typeof path !== "string") return false;
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile) || file.extension !== "md") return false;
    return o.maxBytes <= 0 || file.stat.size <= o.maxBytes;
  }

  /** 書き込みのあとで比べる（保存そのものは待たせない）。 */
  private compare(path: string, before: string, after: string): void {
    void this.record(path, before, after).catch((e: unknown) => console.error("Trash Can Undo: could not keep deleted text", e));
  }

  private async record(path: string, before: string, after: string): Promise<void> {
    if (before === after) return;
    // エディタの取り消しなどで文章が戻ってきたら、その控えはもう要らない
    const back = this.store.textsOf(path).filter((e) => e.text && after.includes(e.text.content.trim()));
    if (back.length > 0) await this.store.remove(back.map((e) => e.id));

    const o = this.options();
    for (const removed of removedTexts(before, after, o.minChars)) {
      const size = new TextEncoder().encode(removed.content).byteLength;
      if (o.maxBytes > 0 && size > o.maxBytes) continue;
      const id = newId();
      const entry: StashEntry = { id, batch: id, deletedAt: Date.now(), root: path, folder: false, items: [], size, opened: [], text: removed };
      await this.store.add(entry);
      this.report(entry);
    }
  }
}
