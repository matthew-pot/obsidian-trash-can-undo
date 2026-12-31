// ノートの編集の捕捉。Vault の adapter の書き込み（write・append・process）を包み、
// 書き込む前の内容と比べて、変わったところを控えに取る。
//
// adapter 層で包む理由はファイルの削除と同じ：エディタの保存（vault.modify）、vault.process、
// ほかのプラグインや同期の書き込みも、最後は adapter の write・append・process のどれかに行き着く。

import { around } from "monkey-around";
import { TFile, type App, type DataAdapter } from "obsidian";
import { newId, type StashEntry, type TrashStore } from "./store";
import { canMerge, diffEdit, isSamePlace, type EditHunk } from "./text-diff";

type AnyFn = (this: DataAdapter, path: string, ...rest: unknown[]) => Promise<unknown>;

/** 入力中は数秒ごとに自動保存される。間がこれより空いたら、別の編集とする。 */
export const EDIT_GAP_MS = 10_000;
/** 休まず入力を続けても、これより長くは1件にまとめない。 */
export const EDIT_SPAN_MS = 2 * 60_000;
/** 続きの編集を待つノートの数（前後の全文を持つので、増やしすぎない）。 */
const MAX_SESSIONS = 10;

export interface EditCaptureOptions {
  enabled: boolean;
  /** 書き込む前の内容を読むノートの大きさの上限。0 なら無制限。 */
  maxBytes: number;
}

/** そのノートの一番新しい編集。続けて保存された変更はここにまとめる。 */
interface Session {
  entry: StashEntry;
  edit: EditHunk[];
  /** 編集を始める前と、最後に保存したときの全文。 */
  base: string;
  last: string;
  startedAt: number;
  lastAt: number;
  /** 最後に保存したときに変換中だった文字列。 */
  composing: string;
}

export class EditCapture {
  /** 日本語入力などで変換中の文字列（変換中でなければ空）。 */
  composing = "";
  private readonly sessions = new Map<string, Session>();

  constructor(
    private readonly app: App,
    private readonly store: TrashStore,
    private readonly options: () => EditCaptureOptions,
    private readonly report: (entry: StashEntry) => void,
  ) {}

  /** そのノートの次の変更を、これまでの編集とまとめない。 */
  seal(path: string): void {
    this.sessions.delete(path);
  }

  /** adapter を包む。戻り値で元に戻す。 */
  install(): () => void {
    const adapter = this.app.vault.adapter; // rules-allow: adapter（書き込みを捕捉する唯一の場所）
    const watched = (path: unknown) => this.watched(path);
    const compare = (path: string, before: string, after: string, composing: string) => this.compare(path, before, after, composing);
    const composing = () => this.composing;
    // 元の内容は「何も変えない process」で読む。adapter の書き込みの列に並ぶので、直前の書き込みの結果が読める
    const process = (adapter as unknown as { process: AnyFn }).process;
    const readOld = (path: string) =>
      process.call(adapter, path, (data: string) => data).then(
        (data) => (typeof data === "string" ? data : null),
        () => null,
      );

    return around(adapter as unknown as Record<"write" | "append" | "process", AnyFn>, {
      write: (next: AnyFn) =>
        async function (this: DataAdapter, path: string, ...rest: unknown[]) {
          const data = rest[0];
          if (!watched(path) || typeof data !== "string") return next.call(this, path, ...rest);
          const converting = composing();
          // 待たずに続けて呼び、呼ばれた順番のまま列に並べる（待つと、ほかの書き込みが先に入って上書きしてしまう）
          const reading = readOld(path);
          const result = await next.call(this, path, ...rest);
          const before = await reading;
          if (before !== null) compare(path, before, data, converting);
          return result;
        },
      append: (next: AnyFn) =>
        async function (this: DataAdapter, path: string, ...rest: unknown[]) {
          const data = rest[0];
          if (!watched(path) || typeof data !== "string") return next.call(this, path, ...rest);
          const converting = composing();
          // 待たずに続けて呼び、呼ばれた順番のまま列に並べる（待つと、ほかの書き込みが先に入って上書きしてしまう）
          const reading = readOld(path);
          const result = await next.call(this, path, ...rest);
          const before = await reading;
          if (before !== null) compare(path, before, before + data, converting);
          return result;
        },
      process: (next: AnyFn) =>
        async function (this: DataAdapter, path: string, ...rest: unknown[]) {
          const fn = rest[0];
          if (!watched(path) || typeof fn !== "function") return next.call(this, path, ...rest);
          const converting = composing();
          let change: [string, string] | null = null;
          const wrapped = (data: string): string => {
            const out = (fn as (data: string) => string)(data);
            change = [data, out];
            return out;
          };
          const result = await next.call(this, path, wrapped, ...rest.slice(1));
          if (change) compare(path, ...(change as [string, string]), converting);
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
  private compare(path: string, before: string, after: string, composing: string): void {
    void this.record(path, before, after, composing).catch((e: unknown) => console.error("Trash Can Undo: could not keep the edit", e));
  }

  /** 1回の書き込みを控えに取る。now は試験用。 */
  async record(path: string, before: string, after: string, composing = "", now = Date.now()): Promise<void> {
    if (before === after) return;
    const step = diffEdit(before, after);
    const session = this.sessions.get(path);
    // 控えがゴミ箱から消されていたら、続きとして扱わない（消したはずの文章が控えに戻ってしまう）
    const s = session && this.store.get(session.entry.id) ? session : undefined;
    const mergeable = s !== undefined && s.last === before && canMerge(s.edit, step, s.composing);
    if (mergeable && after === s.base) {
      // 消した文章をエディタの取り消しで戻したときなど。編集する前と同じになったので、控えはもう要らない
      this.sessions.delete(path);
      await this.store.remove([s.entry.id]);
      return;
    }

    const merged = mergeable && now - s.lastAt <= EDIT_GAP_MS && now - s.startedAt <= EDIT_SPAN_MS ? diffEdit(s.base, after) : null;
    const merge = merged !== null && s !== undefined && isSamePlace(s.edit, step, merged);
    const base = merge ? s.base : before;
    const edit = merge ? merged : step;
    const size = new TextEncoder().encode(edit.map((h) => h.removed + h.inserted + h.before + h.after).join("")).byteLength;
    const o = this.options();
    if (o.maxBytes > 0 && size > o.maxBytes) {
      this.sessions.delete(path);
      return;
    }
    const id = merge ? s.entry.id : newId(now);
    const entry: StashEntry = { id, batch: id, deletedAt: now, root: path, folder: false, items: [], size, opened: [], edit };
    this.sessions.delete(path);
    this.sessions.set(path, { entry, edit, base, last: after, startedAt: merge ? s.startedAt : now, lastAt: now, composing });
    if (this.sessions.size > MAX_SESSIONS) this.sessions.delete(this.sessions.keys().next().value!);
    await this.store.putEdit(entry);
    if (!merge) this.report(entry);
  }
}
