// ノートの編集の検出（保存の前後の差分）と、その取り消し。純粋関数（Obsidian に依存しない）。

/** 変更の前後に控えておく文字数（取り消す位置を探す手がかり）。 */
export const CONTEXT_CHARS = 100;
/** 前後の文章が合わせてこれだけ合わなければ、その場所とは見なさない。 */
const MIN_CLUE_CHARS = 12;
/** ただし、すぐ前とすぐ後ろが両方ともこれだけ合えばよい（近くに別の編集があるとき）。 */
const CLOSE_CLUE_CHARS = 4;
/** 一覧で変更の前に添える文字数（後ろはこの2倍）。 */
const NEARBY_CHARS = 15;
/** 一番よく合う場所は、次によく合う場所のこの倍以上合っていること。 */
const CLEAR_LEAD = 1.5;
/** 削除の取り消しで元の位置が見つからないとき、ノートの末尾に加える（または新しいノートにする）最小の長さ。短い断片を加えても意味が無いため。 */
const PASSAGE_CHARS = 30;
/** 行単位の差分（LCS）を計算する上限（変更された行数の積）。超えたら変更部分をまとめて1つと見なす。 */
const MAX_LCS_CELLS = 1_000_000;

/** 1か所の変更：removed が inserted に置き換わった。追加だけなら removed が、削除だけなら inserted が空。 */
export interface EditHunk {
  removed: string;
  inserted: string;
  /** 変更されたあとのノートでの位置（文字数）。 */
  offset: number;
  /** 変更されたあとのノートでの、直前・直後の文章（最大 CONTEXT_CHARS 文字）。 */
  before: string;
  after: string;
}

/** 空白と改行を除いた文字数。 */
export function visibleLength(text: string): number {
  return text.replace(/\s/g, "").length;
}

/** ひとまとまりの文章といえる長さか。 */
export function isPassage(text: string): boolean {
  return visibleLength(text) >= PASSAGE_CHARS;
}

/** oldText から newText への変更。位置の順。 */
export function diffEdit(oldText: string, newText: string): EditHunk[] {
  if (oldText === newText) return [];
  return hunks(oldText, newText).map((h) => {
    // 書き換えられた行の中で、実際に変わった部分だけにする
    const head = commonPrefix(h.removed, h.inserted);
    const tail = commonSuffix(h.removed, h.inserted, head);
    const inserted = h.inserted.slice(head, h.inserted.length - tail);
    const offset = h.offset + head;
    const end = offset + inserted.length;
    return {
      removed: h.removed.slice(head, h.removed.length - tail),
      inserted,
      offset,
      before: newText.slice(Math.max(0, offset - CONTEXT_CHARS), offset),
      after: newText.slice(end, end + CONTEXT_CHARS),
    };
  });
}

/**
 * 続けて保存された変更（step）を、それまでの編集（soFar）と1件にまとめてよいか。
 * まとめると途中の状態は残らないので、入力したあとで消した文章が失われるときはまとめない。
 * composing は soFar の保存のときに変換中だった文字列：確定で置き換わっただけなら、失われるものは無い。
 */
export function canMerge(soFar: EditHunk[], step: EditHunk[], composing: string): boolean {
  if (soFar.every((h) => h.inserted === "") || step.every((h) => h.removed === "")) return true;
  return step.length === 1 && composing.includes(step[0]!.removed);
}

/**
 * まとめた編集（merged）が、続いた1か所の変更になっているか。離れた場所の変更は、別々に取り消せるようにまとめない。
 * 同じ行の離れた場所なら、間の変わっていない文章を巻き込むので、消えた文章が合計より長くなる。
 */
export function isSamePlace(soFar: EditHunk[], step: EditHunk[], merged: EditHunk[]): boolean {
  const removed = (edit: EditHunk[]) => edit.reduce((n, h) => n + h.removed.length, 0);
  return merged.length <= Math.max(soFar.length, step.length) && removed(merged) <= removed(soFar) + removed(step);
}

/**
 * undone：取り消した。already：削除した文章がすでにノートにある。appended：位置が見つからず末尾に加えた。
 * changed：その場所がさらに変更されていて取り消せない（ノートには触れない）。
 */
export type RevertResult = "undone" | "already" | "appended" | "changed";

/** current に対して編集を取り消す。変更が複数あれば、すべて取り消せるときだけ行う。 */
export function revertEdit(current: string, edit: EditHunk[]): { content: string; result: RevertResult } {
  const only = edit.length === 1 && edit[0]!.inserted === "" && isPassage(edit[0]!.removed) ? edit[0]! : null;
  // 削除した文章が（貼り付けなどで）戻っていれば、二重に入れない
  const places = edit.map((h) => findPlace(current, h));
  if (only && !places[0]?.exact && current.includes(only.removed.trim())) return { content: current, result: "already" };

  let content = "";
  let from = 0;
  for (const [i, h] of edit.entries()) {
    const at = places[i]?.at ?? null;
    if (at === null || at < from) {
      if (!only) return { content: current, result: "changed" };
      const sep = current === "" || current.endsWith("\n") ? "" : "\n";
      return { content: current + sep + only.removed, result: "appended" };
    }
    content += current.slice(from, at) + h.removed;
    from = at + h.inserted.length;
  }
  return { content: content + current.slice(from), result: "undone" };
}

interface Place {
  at: number;
  /** 控えた前後の文章がすべて合った。 */
  exact: boolean;
}

/**
 * 変更された場所を探す。前後の文章が何文字続けて合うかを位置ごとに数え、一番よく合うところにする。
 * 似た行が並ぶノートで別の場所を変えてしまわないよう、次によく合うところとの差が小さければ、分からないとする。
 */
function findPlace(text: string, h: EditHunk): Place | null {
  let best: { at: number; before: number; after: number; score: number } | null = null;
  let second = 0;
  let count = 0;
  const visit = (at: number): void => {
    count++;
    const before = matchBefore(text, at, h.before);
    const after = matchAfter(text, at + h.inserted.length, h.after);
    const score = before + after;
    // 同じだけ合うなら、元の位置に近い方
    if (!best || score > best.score || (score === best.score && Math.abs(at - h.offset) < Math.abs(best.at - h.offset))) {
      if (best) second = best.score;
      best = { at, before, after, score };
    } else if (score > second) {
      second = score;
    }
  };
  if (h.inserted === "") for (let at = 0; at <= text.length; at++) visit(at);
  else for (let at = text.indexOf(h.inserted); at >= 0; at = text.indexOf(h.inserted, at + 1)) visit(at);

  const found = best as { at: number; before: number; after: number; score: number } | null;
  if (!found) return null;
  if (found.score === CONTEXT_CHARS * 2) return { at: found.at, exact: true };
  const close = found.before >= CLOSE_CLUE_CHARS && found.after >= CLOSE_CLUE_CHARS;
  const enough = close || found.score >= MIN_CLUE_CHARS || (count === 1 && h.inserted.length >= MIN_CLUE_CHARS);
  return enough && found.score >= second * CLEAR_LEAD ? { at: found.at, exact: false } : null;
}

/** at の直前が、控えた文章の終わりから何文字続けて合うか。控えがノートの先頭まであり、そこまで合えば満点。 */
function matchBefore(text: string, at: number, clue: string): number {
  let n = 0;
  while (n < clue.length && n < at && text[at - 1 - n] === clue[clue.length - 1 - n]) n++;
  return n === clue.length && n === at ? CONTEXT_CHARS : n;
}

function matchAfter(text: string, at: number, clue: string): number {
  let n = 0;
  while (n < clue.length && at + n < text.length && text[at + n] === clue[n]) n++;
  return n === clue.length && at + n === text.length ? CONTEXT_CHARS : n;
}

/** 変更のすぐ前後の、同じ行の文章。 */
export function nearbyText(h: EditHunk): { before: string; after: string } {
  // 文字の途中で切らないよう、コードポイントで数える
  const before = [...h.before.slice(h.before.lastIndexOf("\n") + 1)].slice(-NEARBY_CHARS).join("");
  const after = [...h.after.split("\n", 1)[0]!].slice(0, NEARBY_CHARS * 2).join("");
  return { before, after };
}

/** 一覧に1行で見せるための文章。空白や改行だけなら、記号にして見えるようにする。 */
export function previewText(text: string): string {
  if (text.trim() !== "") return text.replace(/\s+/g, " ").slice(0, 200);
  return text.replace(/\r?\n/g, "↵").replace(/\t/g, "⇥").replace(/\s/g, "␣").slice(0, 200);
}

interface LineHunk {
  /** 新しい方での開始位置（文字数）。 */
  offset: number;
  removed: string;
  inserted: string;
}

/** 行単位の差分。変更のまとまりごとに、消えた行と加わった行を返す。 */
function hunks(oldText: string, newText: string): LineHunk[] {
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
  for (const line of b) offsets.push(offsets[offsets.length - 1]! + line.length);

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
    offset: offsets[start + h.b0]!,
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
  // 絵文字など、2単位で1文字のものを途中で切らない
  return i > 0 && isHighSurrogate(a, i - 1) ? i - 1 : i;
}

function commonSuffix(a: string, b: string, skip: number): number {
  let i = 0;
  while (i < a.length - skip && i < b.length - skip && a[a.length - 1 - i] === b[b.length - 1 - i]) i++;
  return i > 0 && isLowSurrogate(a, a.length - i) ? i - 1 : i;
}

function isHighSurrogate(s: string, i: number): boolean {
  const c = s.charCodeAt(i);
  return c >= 0xd800 && c <= 0xdbff;
}

function isLowSurrogate(s: string, i: number): boolean {
  const c = s.charCodeAt(i);
  return c >= 0xdc00 && c <= 0xdfff;
}
