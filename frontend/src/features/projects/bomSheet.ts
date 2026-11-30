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

/** 엑셀 한 줄을 자재 목록(자재관리)의 자재와 맞춰 본다.
 * 파트명이 있으면 그것으로, 없으면(캡·저항 등) Value·패키지·전압·유형으로 찾는다. 모두 맞는 게 없으면 Value·패키지만으로 다시 찾는다.
 * 단위값은 같은 값으로 본다 (100nF = 0.1uF). 하나면 "one", 여럿이면 "many"(고르기 필요), 없으면 "none". */
export function matchSheetRow(columns: string[], row: string[], materials: Material[]): SheetMatch {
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
    if (found.length > 0) return { state: found.length === 1 ? "one" : "many", materials: found };
  }
  return { state: "none", materials: [] };
}

export function sheetMatchCounts(columns: string[], rows: string[][], materials: Material[]): Record<SheetMatchState, number> {
  const counts: Record<SheetMatchState, number> = { one: 0, many: 0, none: 0 };
  for (const r of rows) counts[matchSheetRow(columns, r, materials).state]++;
  return counts;
}
