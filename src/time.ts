// 日時の表示。Obsidian の moment は型が any になるので、ブラウザ標準の Intl を使う。純粋関数。

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["week", 7 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
  ["second", 1],
];

/** 「3分前」「昨日」のような相対時刻。 */
export function relativeTime(then: number, now: number, locale: string): string {
  const seconds = Math.round((then - now) / 1000);
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size || unit === "second") return rtf.format(Math.round(seconds / size), unit);
  }
  return rtf.format(0, "second");
}

/** 日付と時刻（ツールチップ用）。 */
export function absoluteTime(then: number, locale: string): string {
  return new Date(then).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
}
