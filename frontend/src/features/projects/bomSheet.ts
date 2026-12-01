import { canonicalItem, normTolerance, samePackage, sameValue, voltageNum, type MaterialSpec } from "../materials/circuitSpec";
import { matchKeyword, type Material } from "../materials/types";

/** 서버가 읽어 준 BOM 엑셀: 머리글(columns)과 줄(rows)을 엑셀 그대로 담는다. */
export interface BomSheet {
  sheets: string[];
  sheet: string;
  title: string;
  columns: string[];
  rows: string[][];
}

export type SheetMatchState = "one" | "many" | "none";
export interface SheetMatch {
  state: SheetMatchState;
  materials: Material[];
}

const norm = (s: string) => s.trim().toLowerCase();
const colIndex = (columns: string[], ...names: string[]) => columns.findIndex((c) => names.includes(norm(c)));

const lc = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
const tolNum = (s: string | null | undefined) => {
  const m = /^(\d+(?:\.\d+)?)%$/.exec(normTolerance(s));
  return m ? Number(m[1]) : null;
};

/** 엑셀 줄(e)이 자재(s)와 같은 부품인가. 표준 칸끼리 비교한다.
 * Value 가 있는 부품(CAP·resistor·IND)은 값(단위 환산)·패키지(0603 = 1608)·유형·전압(같아야 함)·Tolerance(더 정밀한 쪽은 괜찮음)를 보고,
 * Value 가 없으면 파트명이 같은지 본다. 제조사는 달라도 같은 부품으로 본다 (제조사별 자재가 여럿이면 후보로 나온다). */
export function specMatches(e: MaterialSpec, s: MaterialSpec): boolean {
  if (e.item && s.item && canonicalItem(e.item) !== canonicalItem(s.item)) return false;
  const eItem = canonicalItem(e.item);
  const partsKnown = e.part_name && s.part_name;
  if (eItem !== "CAP" && eItem !== "resistor" && partsKnown && lc(e.part_name) !== lc(s.part_name)) return false;
  if (partsKnown && lc(e.part_name) === lc(s.part_name) && eItem !== "CAP" && eItem !== "resistor") return true;
  if (e.value) {
    if (!s.value || !sameValue(e.value, s.value)) return false;
    if (e.package && s.package && !samePackage(e.package, s.package)) return false;
    const et = tolNum(e.tolerance);
    const st = tolNum(s.tolerance);
    if (et !== null && st !== null && st > et) return false; // 엑셀이 요구한 것보다 덜 정밀한 자재는 안 된다
    if (e.cap_type && s.cap_type && lc(e.cap_type) !== lc(s.cap_type)) return false;
    const ev = voltageNum(e.voltage);
    const sv = voltageNum(s.voltage);
    if (ev !== null && sv !== null && sv !== ev) return false; // 전압이 다르면 다른 자재다 (10V 와 16V 는 따로)
    return true;
  }
  return !!partsKnown && lc(e.part_name) === lc(s.part_name);
}

/** 엑셀 한 줄을 자재 목록(자재관리)의 자재와 맞춰 본다.
 * 표준 칸으로 적힌 자재는 spec(그 줄의 표준 칸)과 칸끼리 비교하고, 예전 방식으로 적힌 자재는 글자(파트명 또는 Value·패키지…)로 찾는다.
 * 하나면 "one", 여럿이면 "many"(고르기 필요 / 재고 많은 것 추천), 없으면 "none". */
export function matchSheetRow(columns: string[], row: string[], materials: Material[], spec?: MaterialSpec): SheetMatch {
  const found: Material[] = [];
  if (spec) found.push(...materials.filter((m) => m.spec && specMatches(spec, m.spec)));
  const legacy = materials.filter((m) => !m.spec);
  if (legacy.length > 0) found.push(...legacyMatches(columns, row, legacy));
  return { state: found.length === 0 ? "none" : found.length === 1 ? "one" : "many", materials: found };
}

function legacyMatches(columns: string[], row: string[], materials: Material[]): Material[] {
  const get = (...names: string[]) => {
    const i = colIndex(columns, ...names);
    return i < 0 ? "" : (row[i] ?? "").trim();
  };
  const part = get("파트명", "part", "part number");
  const attempts: string[][] = part
    ? [[part]]
    : [
        [get("value"), get("패키지", "package"), get("전압"), get("유형")],
        [get("value"), get("패키지", "package")],
      ];
  for (const tokens of attempts) {
    const words = tokens.flatMap((t) => t.split(/\s+/)).filter((w) => w && w !== "-");
    if (words.length === 0) continue;
    const found = materials.filter((m) => words.every((w) => matchKeyword(m, w)));
    if (found.length > 0) return found;
  }
  return [];
}

export function sheetMatchCounts(columns: string[], rows: string[][], materials: Material[]): Record<SheetMatchState, number> {
  const counts: Record<SheetMatchState, number> = { one: 0, many: 0, none: 0 };
  for (const r of rows) counts[matchSheetRow(columns, r, materials).state]++;
  return counts;
}
