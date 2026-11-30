import { describe, expect, it } from "vitest";
import type { Material } from "../materials/types";
import { matchSheetRow, sheetMatchCounts } from "./bomSheet";

const mat = (id: number, name: string, sub_levels: string[] = []): Material =>
  ({ id, code: `EG-${id}`, category: "ic", category_label: "회로부품", kind: "general", kind_label: "범용", name, sub_levels, current_qty: 0, current_reels: null, last_in: null, last_out: null, updated_at: "" }) as Material;

const columns = ["No", "Item", "Reference number", "레이어", "파트명", "유형", "전압", "Value", "패키지", "Tolerance", "수량"];
const row = (over: Partial<Record<string, string>>) => columns.map((c) => over[c] ?? "");

describe("matchSheetRow", () => {
  const materials = [mat(1, "MC96F8216SUBN(T)"), mat(2, "MLCC", ["100nF", "0603", "X5R", "10V"]), mat(3, "MLCC", ["100nF", "0603", "X7R", "50V"]), mat(4, "저항", ["1KΩ", "0603"])];

  it("파트명이 있으면 파트명으로 찾는다", () => {
    const m = matchSheetRow(columns, row({ 파트명: "MC96F8216SUBN(T)" }), materials);
    expect(m.state).toBe("one");
    expect(m.materials[0].id).toBe(1);
  });
  it("Value·패키지·전압·유형이 모두 맞으면 하나로 좁힌다 (0.1uF = 100nF)", () => {
    const m = matchSheetRow(columns, row({ Value: "0.1uF", 패키지: "0603", 전압: "10V", 유형: "X5R" }), materials);
    expect(m.materials.map((x) => x.id)).toEqual([2]);
  });
  it("전압·유형을 몰라도 Value·패키지로 후보를 찾는다", () => {
    const m = matchSheetRow(columns, row({ Value: "100nF", 패키지: "0603", 전압: "35V", 유형: "X5R" }), materials);
    expect(m.state).toBe("many");
    expect(m.materials).toHaveLength(2);
  });
  it("없으면 none, 빈 줄도 none", () => {
    expect(matchSheetRow(columns, row({ Value: "22uF", 패키지: "1608" }), materials).state).toBe("none");
    expect(matchSheetRow(columns, row({}), materials).state).toBe("none");
  });
  it("개수를 센다", () => {
    const rows = [row({ 파트명: "MC96F8216SUBN(T)" }), row({ Value: "22uF", 패키지: "1608" })];
    expect(sheetMatchCounts(columns, rows, materials)).toEqual({ one: 1, many: 0, none: 1 });
  });
});
