// パスの計算。純粋関数（Obsidian に依存しない）。パスは Vault の正規化済みパス（"a/b/c.md"、先頭に / なし）。

/** 親フォルダのパス。ルート直下なら ""。 */
export function parentOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

/** 末尾の名前。 */
export function nameOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** 画面に出す名前。ノート（.md）は Obsidian と同じく拡張子を省く。 */
export function displayName(path: string): string {
  const name = nameOf(path);
  return name.toLowerCase().endsWith(".md") && name.length > 3 ? name.slice(0, -3) : name;
}

/** "a/b/c.md" → ["a", "a/b"]（ルートは含めない）。 */
export function ancestorsOf(path: string): string[] {
  const parts = path.split("/").slice(0, -1);
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
}

/** root 以下のパスを、newRoot 以下の同じ位置に写す。 */
export function remap(path: string, root: string, newRoot: string): string {
  if (path === root) return newRoot;
  if (!path.startsWith(root + "/")) throw new Error(`${path} is not under ${root}`);
  return newRoot + path.slice(root.length);
}

/**
 * path が使われていれば、Obsidian と同じく「名前 1.md」「名前 2.md」…の空いている最初のものを返す。
 * フォルダは名前全体の後ろに番号を付ける（"v1.2" のような名前を拡張子と見なさない）。
 */
export function freePath(path: string, isFolder: boolean, exists: (p: string) => boolean): string {
  if (!exists(path)) return path;
  const parent = parentOf(path);
  const name = nameOf(path);
  const dot = isFolder ? -1 : name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  for (let n = 1; ; n++) {
    const candidate = (parent ? parent + "/" : "") + `${base} ${n}${ext}`;
    if (!exists(candidate)) return candidate;
  }
}

/** バイト数を読みやすく。 */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let v = bytes / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[u]}`;
}
