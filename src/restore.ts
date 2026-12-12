// 控えからの復元。元の場所に戻し、同じ名前のものが既にあれば「名前 1.md」のように番号を付ける。

import { TFile, normalizePath, type App } from "obsidian";
import { ancestorsOf, freePath, remap } from "./paths";
import type { StashEntry, TrashStore } from "./store";

export interface RestoreResult {
  /** 戻した先のパス（番号が付いたときは付いた方）。 */
  restored: { entry: StashEntry; path: string }[];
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
      const exists = (p: string) => app.vault.getAbstractFileByPath(normalizePath(p)) !== null;
      const root = freePath(entry.root, entry.folder, exists);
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
