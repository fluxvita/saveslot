// The unit vocabulary `units@1` (docs/zh-CN/spec/03-data-model/10-types-and-units.md «Unit vocabulary»):
// the codes, their dimensions and factors, and the default scales, are the workspace's shared source
// (`shared/contract-values/units.ts`, built into this package as ../shared/units.ts), so that
// connector-core writes units exactly as they are here. The written forms, for suggesting a code,
// are here.

import type { CompiledUnit } from "../event/compiled.ts";
import * as vocabulary from "../shared/units.ts";

/** The unit of a code (case-sensitive), or undefined when the code is not in `units@1`. */
export const unitOf: (code: string) => CompiledUnit | undefined = vocabulary.unitOf;

/** Every code of `units@1`. */
export const unitCodes: () => readonly string[] = vocabulary.unitCodes;

/** The default scale of a quantity field in `unit` (10 «Precision and rounding»): a currency's minor unit, else 6. */
export const defaultScale: (unit: CompiledUnit) => number = vocabulary.defaultScale;

/**
 * Written forms of the units (10 «Unit synonym table»), used here only to suggest a code for a unit that is
 * not one. Latin letters compare without case.
 */
const SPELLINGS: Readonly<Record<string, readonly string[]>> = {
  CNY: ["元", "块", "块钱", "圆", "人民币", "RMB", "¥", "￥"],
  USD: ["美元", "美金", "dollar", "dollars", "$"],
  EUR: ["欧元", "euro", "euros", "€"],
  JPY: ["日元", "円", "yen"],
  HKD: ["港币", "港元", "HK$"],
  GBP: ["英镑", "pound", "pounds", "£"],
  km: ["公里", "千米"],
  m: ["米", "meter", "meters"],
  cm: ["厘米", "公分"],
  mm: ["毫米"],
  mi: ["英里", "mile", "miles"],
  ft: ["英尺", "foot", "feet"],
  in: ["英寸", "inch", "inches"],
  yd: ["码", "yard", "yards"],
  kg: ["公斤", "千克"],
  g: ["克"],
  mg: ["毫克"],
  ug: ["微克", "µg", "μg", "mcg"],
  lb: ["磅", "lbs", "pound", "pounds"],
  oz: ["盎司"],
  h: ["小时", "钟头", "hr", "hrs", "hour", "hours"],
  min: ["分钟", "分", "mins", "minute", "minutes"],
  s: ["秒", "秒钟", "sec", "secs"],
  ms: ["毫秒"],
  d: ["天", "日", "day", "days"],
  wk: ["周", "星期", "礼拜", "week", "weeks"],
  L: ["升"],
  mL: ["毫升"],
  floz: ["液量盎司", "液体盎司", "盎司", "fl oz", "fl. oz.", "oz"],
  kcal: ["千卡", "大卡"],
  cal: ["卡"],
  kJ: ["千焦"],
  J: ["焦", "焦耳"],
  "/min": ["次/分", "次/分钟", "每分钟", "bpm"],
  "/s": ["每秒"],
  "/h": ["每小时"],
  "/d": ["每天"],
  "km/h": ["公里/小时", "公里每小时", "kph"],
  "m/s": ["米/秒", "米每秒"],
  "mi/h": ["英里/小时", "mph"],
  "%": ["％", "percent"],
  Cel: ["度", "摄氏度", "℃", "°C"],
  degF: ["华氏度", "℉", "°F"],
  K: ["开"],
};

const foldLatin = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());

/**
 * Full English spellings, singular, for suggesting a code only (10 «Units outside the vocabulary»). Not written
 * forms of `units@1`: a literal hit (10 «Unit synonym table») does not take them, so adding one changes no
 * checker version.
 */
const SUGGEST_ONLY: Readonly<Record<string, readonly string[]>> = {
  km: ["kilometer", "kilometre"],
  m: ["metre"],
  cm: ["centimeter", "centimetre"],
  mm: ["millimeter", "millimetre"],
  kg: ["kilogram", "kilogramme", "kilo"],
  g: ["gram", "gramme"],
  mg: ["milligram", "milligramme"],
  ug: ["microgram", "microgramme"],
  L: ["liter", "litre"],
  mL: ["milliliter", "millilitre"],
  oz: ["ounce"],
  floz: ["fluid ounce"],
  s: ["second"],
  ms: ["millisecond"],
  kcal: ["kilocalorie", "calorie"],
  cal: ["calorie"],
  kJ: ["kilojoule"],
  J: ["joule"],
  Cel: ["celsius"],
  degF: ["fahrenheit"],
  K: ["kelvin"],
};

/**
 * The codes `text` (folded) names: a code without case, a written form, a full spelling. Without
 * `currencies`, no currency's code by case: a word stripped of its plural is not one (`cups` is
 * no Cuban peso).
 */
function named(t: string, currencies = true): Set<string> {
  const out = new Set<string>();
  for (const code of unitCodes()) {
    if (!currencies && unitOf(code)?.dimension.startsWith("currency:")) continue;
    if (foldLatin(code) === t) out.add(code);
  }
  for (const table of [SPELLINGS, SUGGEST_ONLY]) {
    for (const [code, forms] of Object.entries(table)) {
      if (forms.some((f) => foldLatin(f) === t)) out.add(code);
    }
  }
  return out;
}

/** The candidates given at most. */
const CANDIDATES_MAX = 3;

/**
 * Codes to suggest for a unit that is not in `units@1` (10 «Units outside the vocabulary»): codes equal to it
 * without case, codes one of whose written forms or full spellings it is; when none, the same for
 * it without a plural `s` or `es` (`kcals`, `kilometers`), currencies' codes left out. Nothing by edit distance: unit codes are
 * short, and one or two letters off is often another unit (`ml` and `mg`). Sorted, at most three;
 * may be empty.
 */
export function unitCandidates(text: string): string[] {
  const t = foldLatin(text.trim());
  let out = named(t);
  if (out.size === 0) {
    out = new Set(
      [t.replace(/s$/, ""), t.replace(/es$/, "")]
        .filter((x) => x !== t && x !== "")
        .flatMap((x) => [...named(x, false)]),
    );
  }
  return [...out].sort().slice(0, CANDIDATES_MAX);
}
