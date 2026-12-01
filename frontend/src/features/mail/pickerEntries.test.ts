import { describe, expect, it } from "vitest";
import type { AddressBookEntry } from "../../lib/desktop";
import { mergePickerEntries, type ErpAddress } from "./pickerEntries";

const book = (address: string, over: Partial<AddressBookEntry> = {}): AddressBookEntry => ({ name: "", address, memo: "", manual: false, lastUsed: 0, sentCount: 0, recommended: false, ...over });
const erp = (address: string, over: Partial<ErpAddress> = {}): ErpAddress => ({ name: "", address, company: "", source: "연락처", ...over });

describe("받는 사람 고르기 목록 합치기", () => {
  it("같은 주소는 한 줄로 합치고 어디서 온 주소인지 표시한다", () => {
    const r = mergePickerEntries([book("a@x.com", { sentCount: 2 })], [erp("A@x.com", { name: "가나", company: "한빛", source: "거래처 담당자" })], "");
    expect(r.all).toHaveLength(1);
    expect(r.all[0]).toMatchObject({ name: "가나", memo: "한빛", sources: ["거래처 담당자"] });
  });

  it("ERP 에도 있고 보낸 적도 있으면(겹치면) 추천, 보낸 적 없으면 추천이 아니다", () => {
    const r = mergePickerEntries([book("both@x.com", { sentCount: 1 }), book("only@x.com")], [erp("both@x.com"), erp("only@x.com"), erp("erp@x.com")], "");
    expect(r.recommended.map((e) => e.address)).toEqual(["both@x.com"]);
    expect(r.all.map((e) => e.address).sort()).toEqual(["both@x.com", "erp@x.com", "only@x.com"]);
  });

  it("메일 앱이 정한 추천은 그대로 두고, 많이 보낸 순으로 정렬한다", () => {
    const r = mergePickerEntries([book("a@x.com", { sentCount: 3, recommended: true, lastUsed: 1 }), book("b@x.com", { sentCount: 5, recommended: true, lastUsed: 2 })], [], "");
    expect(r.recommended.map((e) => e.address)).toEqual(["b@x.com", "a@x.com"]);
  });

  it("ERP 에만 있는 주소는 검색어에 맞는 것만 넣고, 형식이 잘못된 주소는 뺀다", () => {
    const r = mergePickerEntries([], [erp("kim@x.com", { name: "김" }), erp("lee@x.com", { name: "이" }), erp("잘못된주소")], "김");
    expect(r.all.map((e) => e.address)).toEqual(["kim@x.com"]);
  });

  it("예전 앱 버전(sentCount·recommended 없음)의 주소록도 문제없이 합친다", () => {
    const old = { name: "옛", address: "old@x.com", memo: "", manual: false, lastUsed: 0 } as AddressBookEntry;
    expect(mergePickerEntries([old], [], "").recommended).toEqual([]);
  });
});
