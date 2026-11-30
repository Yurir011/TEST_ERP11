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

describe("표준 칸 자재와 맞추기", () => {
  const spec = (over: Record<string, string | null>) => ({ item: null, part_name: null, cap_type: null, voltage: null, value: null, package: null, tolerance: null, maker: null, ...over });
  const smat = (id: number, stock: number, sp: ReturnType<typeof spec>): Material => ({ ...mat(id, sp.part_name ?? sp.value ?? "", stock), spec: sp }) as Material;
  const cols2 = ["No", "Item", "Reference number", "파트명", "유형", "전압", "Value", "패키지", "Tolerance", "제조사", "수량"];
  const r2 = (o: Record<string, string>) => cols2.map((c) => o[c] ?? "");
  const stock = [
    smat(1, 9000, spec({ item: "resistor", value: "4.7KΩ", package: "0402/1005", tolerance: "1%", maker: "TA-I" })),
    smat(2, 500, spec({ item: "resistor", value: "4.7KΩ", package: "0603/1608", tolerance: "5%", maker: "SAMSUNG" })),
    smat(3, 3000, spec({ item: "CAP", value: "100nF", package: "0603/1608", tolerance: "10%", maker: "MURATA" })),
    smat(4, 8000, spec({ item: "CAP", value: "100nF", package: "0603/1608", tolerance: "10%", maker: "SAMSUNG" })),
    smat(5, 100, spec({ item: "IC", part_name: "MC96F8216SUBN(T)", package: "24QFN" })),
  ];

  it("저항은 표기가 달라도 값·패키지·허용오차로 맞는다 (더 정밀한 자재는 괜찮다)", () => {
    const rows = [r2({ Item: "resistor", 파트명: "1/4W", Value: "4.7KΩ", 패키지: "1005", Tolerance: "0.05", 수량: "2" }), r2({ Value: "4.7KΩ", 패키지: "0603", Tolerance: "0.05", 수량: "1" })];
    const plan = buildPlan(cols2, rows, 10, stock);
    expect(plan[0].material?.id).toBe(1); // 1005 = 0402, 1% 는 5% 요구를 만족
    expect(plan[1].material?.id).toBe(2);
  });
  it("엑셀이 더 정밀한 허용오차를 요구하면 덜 정밀한 자재는 안 맞는다", () => {
    const plan = buildPlan(cols2, [r2({ Item: "resistor", Value: "4.7KΩ", 패키지: "0603", Tolerance: "0.01", 수량: "1" })], 1, stock);
    expect(plan[0].state).toBe("unmatched");
  });
  it("후보가 여럿이면 후보로 나오고, 자동 선택하면 재고가 넉넉한 자재를 고른다", () => {
    const rows = [r2({ Item: "cap", 유형: "X5R", 전압: "10V", Value: "0.1uF", 패키지: "0603", Tolerance: "0.1", 수량: "2" })];
    expect(buildPlan(cols2, rows, 1000, stock)[0]).toMatchObject({ state: "choose", candidates: expect.any(Array) });
    const auto = buildPlan(cols2, rows, 1000, stock, {}, true)[0]; // 필요 2000: 3000 과 8000 둘 다 충분 → 재고 많은 쪽
    expect(auto).toMatchObject({ state: "ok", auto: true });
    expect(auto.material?.id).toBe(4);
    const picked = buildPlan(cols2, rows, 1000, stock, { 0: 3 }, true)[0]; // 사람이 고르면 그것이 우선
    expect(picked.material?.id).toBe(3);
    expect(picked.auto).toBe(false);
  });
  it("파트명으로 맞는 부품(IC)", () => {
    const plan = buildPlan(cols2, [r2({ Item: "IC", 파트명: "mc96f8216subn(t)", 패키지: "24QFN", 수량: "1" })], 200, stock);
    expect(plan[0]).toMatchObject({ state: "short", short: 100 });
  });
});
