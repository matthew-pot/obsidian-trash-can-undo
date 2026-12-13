// 控えからの復元。元の場所に戻し、同じ名前のものが既にあれば「名前 1.md」のように番号を付ける。
// ノートの中で削除された文章は、そのノートの元の位置（前後の文章で探す）に差し戻す。

import { TFile, TextFileView, normalizePath, type App } from "obsidian";
import { ancestorsOf, freePath, remap } from "./paths";
import type { StashEntry, TrashStore } from "./store";
import { putBack, type Placement } from "./text-diff";

/** 文章の戻し方。created：ノートが無くなっていたので、その文章だけのノートを作った。 */
export type TextPlacement = Placement | "created";

export interface RestoreResult {
  /** 戻した先のパス（番号が付いたときは付いた方）。文章なら、戻したノートと戻し方。 */
  restored: { entry: StashEntry; path: string; text?: TextPlacement }[];
  failed: { entry: StashEntry; error: string }[];
  /** 削除されたときにタブで開いていて、戻したファイル。 */
  reopen: TFile[];
}

export async function restoreEntries(app: App, store: TrashStore, entries: StashEntry[]): Promise<RestoreResult> {
  const result: RestoreResult = { restored: [], failed: [], reopen: [] };
  const done: string[] = [];
  // フォルダを先に（浅いものから）戻すと、その中にあったファイルが元のフォルダに収まる
  const ordered = [...entries].sort((a, b) => depth(a.root) - depth(b.root) || a.deletedAt - b.deletedAt);

  for (const entry of ordered) {
    try {
      if (entry.text) {
        result.restored.push({ entry, path: entry.root, text: await restoreText(app, entry) });
        done.push(entry.id);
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

async function restoreText(app: App, entry: StashEntry): Promise<TextPlacement> {
  const removed = entry.text!;
  const file = app.vault.getAbstractFileByPath(entry.root);
  if (!(file instanceof TFile)) {
    const path = await freeVaultPath(app, entry.root, false);
    for (const dir of ancestorsOf(path)) await ensureFolder(app, dir);
    await app.vault.create(path, removed.content);
    return "created";
  }
  // エディタで開いていて、まだ保存されていない編集を先に書き出す（書き出さないと、差し戻しと食い違う）
  const views: TextFileView[] = [];
  app.workspace.iterateAllLeaves((leaf) => {
    if (leaf.view instanceof TextFileView && leaf.view.file === file) views.push(leaf.view);
  });
  for (const view of views) await view.save();
  let placement: Placement = "already";
  await app.vault.process(file, (current) => {
    const out = putBack(current, removed);
    placement = out.placement;
    return out.content;
  });
  return placement;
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
