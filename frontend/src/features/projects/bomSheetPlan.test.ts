import { describe, expect, it } from "vitest";
import type { Material } from "../materials/types";
import { buildPlan, buildReleaseRows, maxProducible, sheetQty, summarizePlan } from "./bomSheetPlan";

const mat = (id: number, name: string, stock: number, sub_levels: string[] = []): Material =>
  ({ id, code: `EG-${id}`, category: "ic", category_label: "회로부품", kind: "general", kind_label: "범용", name, sub_levels, current_qty: stock, current_reels: null, last_in: null, last_out: null, updated_at: "" }) as Material;

const cols = ["No", "Item", "Reference number", "파트명", "Value", "패키지", "수량"];
const r = (ref: string, part: string, value: string, pkg: string, qty: string) => ["", "", ref, part, value, pkg, qty];
const mats = [mat(1, "MC96F8216SUBN(T)", 600), mat(2, "MLCC", 1000, ["100nF", "0603"]), mat(3, "MLCC", 5000, ["100nF", "0603", "X7R"]), mat(4, "Pogo", 523)];
const rows = [r("U1", "MC96F8216SUBN(T)", "", "", "1"), r("C3 , C9", "", "100nF", "0603", "2"), r("POGO1", "Pogo", "", "", "1"), r("C30", "", "10uF", "1608", "1"), r("Q4", "FET", "", "", "0")];

describe("출고 계산", () => {
  it("수량 칸을 읽는다", () => {
    expect(sheetQty(cols, r("", "", "", "", "1,200"))).toBe(1200);
    expect(sheetQty(cols, r("", "", "", "", "0"))).toBeNull();
    expect(sheetQty(cols, r("", "", "", "", ""))).toBeNull();
  });
  it("필요·보유·부족을 줄마다 계산한다", () => {
    const plan = buildPlan(cols, rows, 800, mats);
    expect(plan[0]).toMatchObject({ state: "short", need: 800, stock: 600, short: 200 });
    expect(plan[1].state).toBe("choose"); // 100nF 0603 후보가 둘
    expect(plan[2]).toMatchObject({ state: "short", short: 277 });
    expect(plan[3].state).toBe("unmatched");
    expect(plan[4].state).toBe("skip");
  });
  it("후보를 고르면 계산에 들어간다", () => {
    const plan = buildPlan(cols, rows, 100, mats, { 1: 2 });
    expect(plan[1]).toMatchObject({ state: "ok", need: 200, remain: 800 });
  });
  it("서버로 보낼 줄: 충분하면 출고, 부족하면 보류, 정해지지 않은 줄은 뺀다", () => {
    const plan = buildPlan(cols, rows, 800, mats, { 1: 3 });
    expect(buildReleaseRows(cols, rows, plan, new Set()).map((x) => [x.material_id, x.action])).toEqual([[1, "hold"], [3, "release"], [4, "hold"]]);
    expect(buildReleaseRows(cols, rows, plan, new Set([3])).map((x) => x.material_id)).toEqual([1, 4]); // 3번 자재는 이번에 제외
    expect(summarizePlan(plan, new Set())).toEqual({ release: 1, hold: 2, blocked: 1, skipped: 1, releaseQty: 1600 });
  });
  it("같은 자재가 두 줄이면 합쳐서 재고를 비교한다", () => {
    const two = [r("C1", "", "100nF", "0603 X7R", "3"), r("C2", "", "100nF", "0603 X7R", "3")];
    const plan = buildPlan(cols, two, 1000, [mat(3, "MLCC", 5000, ["100nF", "0603", "X7R"])]);
    expect(plan.map((p) => p.state)).toEqual(["short", "short"]); // (3+3) × 1000 = 6000 > 5000
  });
  it("최대 생산 가능 수량", () => {
    const plan = buildPlan(cols, rows, 1, mats, { 1: 3 });
    expect(maxProducible(plan)).toMatchObject({ units: 523, material: { id: 4 } });
  });
});
