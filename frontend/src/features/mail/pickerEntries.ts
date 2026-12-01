import type { AddressBookEntry } from "../../lib/desktop";

/** ERP 쪽(연락처 메뉴·거래처 관리)에서 가져온 메일 주소 한 건 */
export interface ErpAddress {
  name: string;
  address: string;
  /** 회사(거래처) 이름 */
  company: string;
  /** 어디서 왔는가 */
  source: "연락처" | "거래처" | "거래처 담당자";
}

/** 받는 사람 고르기 목록의 한 건: 주소록 항목 + 어디서 온 주소인지 */
export interface PickerEntry extends AddressBookEntry {
  sources: string[];
}

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const label = (e: { name: string; address: string }) => (e.name || e.address).toLowerCase();

/**
 * 메일 주소록(내 연락처 + 보낸 주소)과 ERP 연락처·거래처 주소를 한 목록으로 합친다. 같은 주소는 한 줄로 합친다.
 * 추천: 메일 앱이 정한 추천(내 주소록에 있고 보낸 적 있음 / 3번 이상 보냄) + ERP 에도 있고 보낸 적도 있는 주소(여러 목록에 겹침).
 * 추천은 많이 보낸 순 → 최근에 보낸 순, 전체는 이름순이다.
 */
export function mergePickerEntries(book: AddressBookEntry[], erp: ErpAddress[], query: string): { recommended: PickerEntry[]; all: PickerEntry[] } {
  const q = query.trim().toLowerCase();
  const found = new Map<string, PickerEntry>();
  for (const b of book) found.set(b.address.toLowerCase(), { ...b, sentCount: b.sentCount ?? 0, recommended: !!b.recommended, sources: [] });
  for (const e of erp) {
    const address = e.address.trim();
    if (!EMAIL_RE.test(address)) continue;
    const key = address.toLowerCase();
    const old = found.get(key);
    if (old) {
      if (!old.sources.includes(e.source)) old.sources.push(e.source);
      if (!old.name && e.name) old.name = e.name;
      if (!old.memo && e.company) old.memo = e.company;
      if (old.sentCount > 0) old.recommended = true; // ERP 에도 있고 보낸 적도 있다 = 목록이 겹친다
    } else {
      if (q && !`${e.name} ${address} ${e.company}`.toLowerCase().includes(q)) continue;
      found.set(key, { name: e.name, address, memo: e.company, manual: false, lastUsed: 0, sentCount: 0, recommended: false, sources: [e.source] });
    }
  }
  const all = [...found.values()].sort((a, b) => label(a).localeCompare(label(b), "ko") || a.address.localeCompare(b.address));
  const recommended = all.filter((e) => e.recommended).sort((a, b) => b.sentCount - a.sentCount || b.lastUsed - a.lastUsed);
  return { recommended, all };
}
