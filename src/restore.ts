// 控えからの復元。元の場所に戻し、同じ名前のものが既にあれば「名前 1.md」のように番号を付ける。
// ノートの編集は、変更されたところを前後の文章で探して、変更する前に戻す。

import { TFile, TextFileView, normalizePath, type App } from "obsidian";
import { ancestorsOf, freePath, remap } from "./paths";
import type { StashEntry, TrashStore } from "./store";
import { isPassage, revertEdit, type EditHunk, type RevertResult } from "./text-diff";

/** 編集の取り消しの結果。created：ノートが無くなっていたので、削除された文章だけのノートを作った。noNote：ノートが無い。 */
export type EditResult = RevertResult | "created" | "noNote";

export interface RestoreResult {
  /** 戻した先のパス（番号が付いたときは付いた方）。 */
  restored: { entry: StashEntry; path: string }[];
  /** 編集を取り消したノートと、その結果。 */
  edits: { entry: StashEntry; path: string; result: EditResult }[];
  failed: { entry: StashEntry; error: string }[];
  /** 削除されたときにタブで開いていて、戻したファイル。 */
  reopen: TFile[];
}

/** seal：そのノートの次の変更を、これまでの編集の控えとまとめないようにする（取り消しも1件の編集として控え、取り消せるように）。 */
export async function restoreEntries(
  app: App,
  store: TrashStore,
  entries: StashEntry[],
  seal: (path: string) => void,
): Promise<RestoreResult> {
  const result: RestoreResult = { restored: [], edits: [], failed: [], reopen: [] };
  const done: string[] = [];
  // フォルダを先に（浅いものから）戻すと、その中にあったファイルが元のフォルダに収まる
  const ordered = [...entries].sort((a, b) => depth(a.root) - depth(b.root) || a.deletedAt - b.deletedAt);

  for (const entry of ordered) {
    try {
      if (entry.edit) {
        const edit = await undoEdit(app, entry.root, entry.edit, seal);
        result.edits.push({ entry, ...edit });
        // 取り消せなかった編集の控えは残す（文章をコピーできるように）
        if (edit.result !== "changed" && edit.result !== "noNote") done.push(entry.id);
        continue;
      }
      const root = await freeVaultPath(app, entry.root, entry.folder);
      for (const dir of ancestorsOf(root)) await ensureFolder(app, dir);

      for (const item of entry.items) {
        const path = remap(item.path, entry.root, root);
        if (item.folder) {
          await ensureFolder(app, path);
        } else if (item.blob) {
          const data = await store.readBlob(item.blob);
          const opts = { ctime: item.ctime, mtime: item.mtime };
          const file = await app.vault.createBinary(path, data, opts);
          if (entry.opened.includes(item.path)) result.reopen.push(file);
        }
      }
      result.restored.push({ entry, path: root });
      done.push(entry.id);
    } catch (e) {
      result.failed.push({ entry, error: e instanceof Error ? e.message : String(e) });
    }
  }

  await store.remove(done);
  return result;
}

async function undoEdit(app: App, root: string, edit: EditHunk[], seal: (path: string) => void): Promise<{ path: string; result: EditResult }> {
  const file = app.vault.getAbstractFileByPath(root);
  if (!(file instanceof TFile)) {
    const only = edit.length === 1 ? edit[0]! : null;
    if (!only || only.inserted !== "" || !isPassage(only.removed)) return { path: root, result: "noNote" };
    const path = await freeVaultPath(app, root, false);
    for (const dir of ancestorsOf(path)) await ensureFolder(app, dir);
    await app.vault.create(path, only.removed);
    return { path, result: "created" };
  }
  // エディタで開いていて、まだ保存されていない編集を先に書き出す（書き出さないと、取り消しと食い違う）
  const views: TextFileView[] = [];
  app.workspace.iterateAllLeaves((leaf) => {
    if (leaf.view instanceof TextFileView && leaf.view.file === file) views.push(leaf.view);
  });
  for (const view of views) await view.save();
  let result: RevertResult = "changed";
  seal(root);
  await app.vault.process(file, (current) => {
    const out = revertEdit(current, edit);
    result = out.result;
    return out.content;
  });
  seal(root);
  return { path: root, result };
}

/**
 * 空いているパスを返す。保管庫の索引に加えてディスクも確かめる：大文字小文字を区別しない端末で
 * 名前の大文字小文字だけが違うもの（Note.md と note.md）や、まだ索引に無いファイルとぶつからないようにする。
 */
async function freeVaultPath(app: App, path: string, isFolder: boolean): Promise<string> {
  const fs = app.vault.adapter; // rules-allow: adapter（索引に無いファイルはここでしか確かめられない）
  const taken = new Set<string>();
  for (;;) {
    const candidate = freePath(path, isFolder, (p) => taken.has(p) || app.vault.getAbstractFileByPath(normalizePath(p)) !== null);
    if (!(await fs.exists(candidate))) return candidate;
    taken.add(candidate);
  }
}

async function ensureFolder(app: App, path: string): Promise<void> {
  if (app.vault.getAbstractFileByPath(path)) return;
  try {
    await app.vault.createFolder(path);
  } catch (e) {
    // 同時に作られていた場合は問題ない
    if (!app.vault.getAbstractFileByPath(path)) throw e;
  }
}

function depth(path: string): number {
  return path.split("/").length;
}
