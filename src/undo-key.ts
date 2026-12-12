// Ctrl/Cmd+Z を削除の取り消しに使ってよいかの判断。純粋関数（DOM の要素は呼び出し側で調べて渡す）。

export interface KeyLike {
  key: string;
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
  isComposing?: boolean;
}

/**
 * Mac は Cmd+Z、それ以外は Ctrl+Z（Shift・Alt なし）。
 * 押されたキーの文字で判断する（Dvorak などでは Z の位置が違う）。
 * ラテン文字以外の配列（キリル文字など）のときだけ、キーの位置（code）で判断する。
 */
export function isUndoKey(e: KeyLike, isMac: boolean): boolean {
  if (e.defaultPrevented || e.isComposing) return false;
  if (e.shiftKey || e.altKey) return false;
  if (isMac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey) return false;
  const key = e.key.toLowerCase();
  if (key === "z") return true;
  // ASCII の文字や記号が出る配列（Dvorak では Z の位置が「;」）は、位置では判断しない
  const nonLatin = key.length === 1 && key.charCodeAt(0) > 0x7f;
  return nonLatin && e.code === "KeyZ";
}

export type FocusKind =
  /** ファイル一覧・空のタブなど、取り消す対象を持たない場所 */
  | "other"
  /** Markdown エディタ（CodeMirror） */
  | "editor"
  /** 入力欄・テキストエリア・その他の編集できる要素（名前の変更中など） */
  | "input"
  /** モーダルが開いている */
  | "modal";

export interface UndoContext {
  focus: FocusKind;
  /** 一番新しい控えの削除時刻。控えが無ければ null。 */
  latestDeletedAt: number | null;
  /**
   * Ctrl/Cmd+Z が Obsidian 側で取り消しになる対象（フォーカスのあるエディタや、前面のキャンバスなど）が
   * 最後に編集された時刻。対象が無い（ファイル一覧にいるなど）か、編集されていなければ null。
   */
  activeEditedAt: number | null;
  now: number;
  /** この分数より前の削除は Ctrl/Cmd+Z では戻さない。0 なら無期限。 */
  windowMinutes: number;
  /** エディタにフォーカスがあるときも、削除のあと何も編集していなければ戻すか。 */
  inEditor: boolean;
}

/** Ctrl/Cmd+Z を削除の取り消しに使わない理由。使うなら null。 */
export type DeclineReason = "noEntries" | "input" | "modal" | "expired" | "editedSince" | "editorOff";

export function undoDecision(c: UndoContext): DeclineReason | null {
  if (c.latestDeletedAt === null) return "noEntries";
  if (c.focus === "input") return "input";
  if (c.focus === "modal") return "modal";
  if (c.windowMinutes > 0 && c.now - c.latestDeletedAt > c.windowMinutes * 60_000) return "expired";
  // 削除のあとに開いているファイルを編集していたら、その編集の取り消しを優先する（キャンバスなども同じ）
  if (c.activeEditedAt !== null && c.activeEditedAt > c.latestDeletedAt) return "editedSince";
  if (c.focus === "editor" && !c.inEditor) return "editorOff";
  return null;
}

export function shouldUndoDeletion(c: UndoContext): boolean {
  return undoDecision(c) === null;
}

/** フォーカスのある要素から FocusKind を決める。 */
export function classifyFocus(el: Element | null, modalOpen: boolean): FocusKind {
  if (modalOpen) return "modal";
  if (!el) return "other";
  if (el.closest(".cm-editor")) return "editor";
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return "input";
  if ((el as HTMLElement).isContentEditable) return "input";
  return "other";
}
