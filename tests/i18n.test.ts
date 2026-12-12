import { describe, expect, it } from "vitest";
import * as fs from "fs";
import { en } from "../src/i18n/en";
import { DICTIONARIES, Translator } from "../src/i18n";
import { SUPPORTED_LOCALES } from "../src/i18n/locale";

const vars = (v: unknown) => [...new Set([...JSON.stringify(v).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort().join();

describe("dictionaries", () => {
  for (const locale of SUPPORTED_LOCALES.filter((l) => l !== "en")) {
    it(`${locale} has every key, the same placeholders as en and an other form`, () => {
      const dict = DICTIONARIES[locale] as Record<string, unknown>;
      for (const k of Object.keys(en)) {
        expect(dict[k], `${locale} ${k}`).toBeDefined();
        expect(vars(dict[k]), `${locale} ${k}`).toBe(vars(en[k as keyof typeof en]));
        if (typeof dict[k] === "object") expect((dict[k] as { other?: string }).other, `${locale} ${k}`).toBeTypeOf("string");
      }
    });
  }
  it("every locale file exists", () => {
    for (const l of SUPPORTED_LOCALES) expect(fs.existsSync(`src/i18n/${l}.ts`), l).toBe(true);
  });
  it("picks plural forms by language", () => {
    expect(new Translator("ru").t("notice.deletedMany", { count: 3 })).toBe("Удалено 3 элемента");
    expect(new Translator("ru").t("notice.deletedMany", { count: 5 })).toBe("Удалено 5 элементов");
    expect(new Translator("zh-TW").t("modal.title")).toBe("垃圾桶");
  });
});
