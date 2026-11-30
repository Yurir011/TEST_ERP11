import { describe, expect, it } from "vitest";
import { canonicalItem, normTolerance, parseValue, samePackage, sameValue, sheetSpecs, specFields } from "./circuitSpec";

describe("값 읽기", () => {
  it("저항: 표기가 달라도 같은 값", () => {
    for (const same of ["4K7", "4.7K", "4.7KΩ", "4.7 KΩ", "4700", "4700Ω", "4K7옴"]) expect(sameValue("4.7KΩ", same)).toBe(true);
    expect(sameValue("1KΩ", "1K00")).toBe(true);
    expect(sameValue("0Ω", "0옴")).toBe(true);
    expect(sameValue("100Ω", "100R")).toBe(true);
    expect(sameValue("2.2Ω", "2R2")).toBe(true);
    expect(sameValue("1KΩ", "10KΩ")).toBe(false);
    expect(sameValue("1KΩ", "1MΩ")).toBe(false);
  });
  it("캡·인덕터: 단위 환산", () => {
    expect(sameValue("100nF", "0.1uF")).toBe(true);
    expect(sameValue("1uF", "1000nF")).toBe(true);
    expect(sameValue("100pF", "0.1nF")).toBe(true);
    expect(sameValue("100nF", "100pF")).toBe(false);
    expect(sameValue("2.2uH", "2200nH")).toBe(true);
    expect(sameValue("1KΩ", "1uF")).toBe(false); // 종류가 다르면 다른 값
  });
  it("읽을 수 없는 값은 글자가 같을 때만 같다", () => {
    expect(sameValue("ABC", "abc")).toBe(true);
    expect(sameValue("ABC", "ABD")).toBe(false);
    expect(sameValue("", "")).toBe(false);
    expect(parseValue("MC96F8216SUBN(T)")).toBeNull();
  });
});

describe("허용오차·패키지·Item", () => {
  it("엑셀의 0.05 는 5%", () => {
    expect(normTolerance("0.05")).toBe("5%");
    expect(normTolerance("0.1")).toBe("10%");
    expect(normTolerance("5%")).toBe("5%");
    expect(normTolerance("1")).toBe("1%");
    expect(normTolerance("")).toBe("");
  });
  it("0603 = 1608, 0402 = 1005", () => {
    expect(samePackage("0603", "0603/1608")).toBe(true);
    expect(samePackage("1608", "0603/1608")).toBe(true);
    expect(samePackage("1005", "0402/1005")).toBe(true);
    expect(samePackage("0603", "0402/1005")).toBe(false);
    expect(samePackage("24QFN", "24QFN")).toBe(true);
  });
  it("Item 이름과 입력칸", () => {
    expect(["cap", "CAP", "Resister", "저항", "pogo pin"].map(canonicalItem)).toEqual(["CAP", "CAP", "resistor", "resistor", "Pogo Pin"]);
    expect(specFields("resistor")).toEqual(["value", "package", "tolerance", "maker", "part_name"]);
    expect(specFields("IC")).toEqual(["part_name", "package", "maker"]);
  });
});

describe("엑셀 줄 → 표준 칸", () => {
  const cols = ["No", "Item", "Reference number", "레이어", "파트명", "유형", "전압", "Value", "패키지", "Tolerance", "제조사", "ROHS", "수량"];
  const row = (o: Record<string, string>) => cols.map((c) => o[c] ?? "");
  it("Item 이 비어 있으면 위의 Item 을 이어받고, 허용오차는 %로 바꾼다", () => {
    const specs = sheetSpecs(cols, [
      row({ Item: "IC", 파트명: "MC96F8216SUBN(T)", 패키지: "24QFN", 제조사: "ABOV" }),
      row({ 파트명: "P14C5N", 패키지: "-" }),
      row({ Item: "cap", 유형: "X5R", 전압: "10V", Value: "100nF", 패키지: "0603", Tolerance: "0.1" }),
      row({ Value: "1uF", 패키지: "0603", Tolerance: "0.2" }),
    ]);
    expect(specs[0]).toMatchObject({ item: "IC", part_name: "MC96F8216SUBN(T)", package: "24QFN", maker: "ABOV" });
    expect(specs[1]).toMatchObject({ item: "IC", part_name: "P14C5N", package: null });
    expect(specs[2]).toMatchObject({ item: "CAP", cap_type: "X5R", voltage: "10V", value: "100nF", tolerance: "10%" });
    expect(specs[3]).toMatchObject({ item: "CAP", value: "1uF", tolerance: "20%" });
  });
});
