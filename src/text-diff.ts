// ノートの中で削除された文章の検出と、元の位置への差し戻し。純粋関数（Obsidian に依存しない）。

/** 削除された文章の前後に控えておく文字数（差し戻す位置を探す手がかり）。 */
export const CONTEXT_CHARS = 100;
/** 行単位の差分（LCS）を計算する上限（変更された行数の積）。超えたら変更部分をまとめて1つと見なす。 */
const MAX_LCS_CELLS = 1_000_000;

export interface RemovedText {
  /** 削除された文章。 */
  content: string;
  /** 削除される前のノートでの位置（文字数）。 */
  offset: number;
  /** 直前・直後の文章（最大 CONTEXT_CHARS 文字）。 */
  before: string;
  after: string;
}

/** 空白と改行を除いた文字数。 */
export function visibleLength(text: string): number {
  return text.replace(/\s/g, "").length;
}

/**
 * oldText から newText への変更で消えた文章（minChars 文字以上）を返す。
 * 同じノートの別の場所に残っているもの（移動・並べ替え）は含めない。
 */
export function removedTexts(oldText: string, newText: string, minChars: number): RemovedText[] {
  if (oldText === newText) return [];
  const out: RemovedText[] = [];
  for (const hunk of hunks(oldText, newText)) {
    const removed = hunk.removed;
    const inserted = hunk.inserted;
    // 書き換えられた行の中で、実際に消えた部分だけにする（行の一部の書き換えは前後の共通部分を除く）
    const head = commonPrefix(removed, inserted);
    const tail = commonSuffix(removed, inserted, head);
    const content = removed.slice(head, removed.length - tail);
    if (visibleLength(content) < Math.max(1, minChars)) continue;
    if (newText.includes(content.trim())) continue;
    const offset = hunk.offset + head;
    out.push({
      content,
      offset,
      before: oldText.slice(Math.max(0, offset - CONTEXT_CHARS), offset),
      after: oldText.slice(offset + content.length, offset + content.length + CONTEXT_CHARS),
    });
  }
  return out;
}

export type Placement = "placed" | "appended" | "already";

/** current に削除された文章を差し戻す。元の前後の文章が見つかればそこに、無ければ末尾に加える。 */
export function putBack(current: string, removed: RemovedText): { content: string; placement: Placement } {
  if (current.includes(removed.content.trim())) return { content: current, placement: "already" };
  const at = findPlace(current, removed);
  if (at === null) {
    const sep = current === "" || current.endsWith("\n") ? "" : "\n";
    return { content: current + sep + removed.content, placement: "appended" };
  }
  return { content: current.slice(0, at) + removed.content + current.slice(at), placement: "placed" };
}

/** 差し戻す位置。前後両方 → 前だけ → 後ろだけ の順に、手がかりを短くしながら探す。候補が複数なら元の位置に近いもの。 */
function findPlace(text: string, r: RemovedText): number | null {
  const lengths = [CONTEXT_CHARS, 40, 12];
  const nearest = (candidates: number[]): number | null =>
    candidates.length === 0 ? null : candidates.reduce((a, b) => (Math.abs(b - r.offset) < Math.abs(a - r.offset) ? b : a));
  // 手がかりが空なのはノートの先頭（末尾）だったとき
  const endsBefore = (len: number): number[] => {
    const b = r.before.slice(-len);
    return b === "" ? [0] : occurrences(text, b).map((i) => i + b.length);
  };
  const startsAfter = (len: number): number[] => {
    const a = r.after.slice(0, len);
    return a === "" ? [text.length] : occurrences(text, a);
  };
  for (const len of lengths) {
    const after = new Set(startsAfter(len));
    const hit = nearest(endsBefore(len).filter((p) => after.has(p)));
    if (hit !== null) return hit;
  }
  for (const len of lengths) {
    if (r.before === "") break;
    const hit = nearest(endsBefore(len));
    if (hit !== null) return hit;
  }
  for (const len of lengths) {
    if (r.after === "") break;
    const hit = nearest(startsAfter(len));
    if (hit !== null) return hit;
  }
  return null;
}

function occurrences(text: string, needle: string): number[] {
  const out: number[] = [];
  for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + 1)) out.push(i);
  return out;
}

interface Hunk {
  /** 古い方での開始位置（文字数）。 */
  offset: number;
  removed: string;
  inserted: string;
}

/** 行単位の差分。変更のまとまりごとに、消えた行と加わった行を返す。 */
function hunks(oldText: string, newText: string): Hunk[] {
  const a = splitLines(oldText);
  const b = splitLines(newText);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const offsets: number[] = [0];
  for (const line of a) offsets.push(offsets[offsets.length - 1]! + line.length);

  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const pairs = midA.length * midB.length <= MAX_LCS_CELLS ? lcsPairs(midA, midB) : [];

  // 一致する行の間が変更のまとまり。空白だけの行が1行一致しているだけなら、前後をつなげて1つにする
  const out: { a0: number; a1: number; b0: number; b1: number }[] = [];
  let pa = 0;
  let pb = 0;
  for (const [i, j] of [...pairs, [midA.length, midB.length] as [number, number]]) {
    if (i > pa || j > pb) {
      const prev = out[out.length - 1];
      if (prev && prev.a1 === pa - 1 && prev.b1 === pb - 1 && midA[pa - 1]!.trim() === "") {
        prev.a1 = i;
        prev.b1 = j;
      } else {
        out.push({ a0: pa, a1: i, b0: pb, b1: j });
      }
    }
    pa = i + 1;
    pb = j + 1;
  }
  return out.map((h) => ({
    offset: offsets[start + h.a0]!,
    removed: midA.slice(h.a0, h.a1).join(""),
    inserted: midB.slice(h.b0, h.b1).join(""),
  }));
}

/** 最長共通部分列で一致する行の組（それぞれの位置）。 */
function lcsPairs(a: string[], b: string[]): [number, number][] {
  const n = a.length;
  const m = b.length;
  if (n === 0 || m === 0) return [];
  const width = m + 1;
  const table = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * width + j] = a[i] === b[j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
    }
  }
  const pairs: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      pairs.push([i, j]);
      i++;
      j++;
    } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) {
      i++;
    } else {
      j++;
    }
  }
  return pairs;
}

/** 改行を残したまま行に分ける。 */
function splitLines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

function commonPrefix(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

function commonSuffix(a: string, b: string, skip: number): number {
  let i = 0;
  while (i < a.length - skip && i < b.length - skip && a[a.length - 1 - i] === b[b.length - 1 - i]) i++;
  return i;
}
