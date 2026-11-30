import type { Material } from "../materials/types";
import { matchSheetRow } from "./bomSheet";

/** 엑셀 줄 하나의 출고 계산 결과 */
export type PlanState = "skip" | "unmatched" | "choose" | "ok" | "short";
export interface PlanRow {
  idx: number;
  /** 제품 1개당 수량 (수량 칸이 비었거나 0 이면 null → 이번 BOM 에서 안 쓰는 줄) */
  qty: number | null;
  need: number;
  state: PlanState;
  material: Material | null;
  candidates: Material[];
  stock: number | null;
  /** 같은 자재가 여러 줄이면 자재 전체 필요량 기준으로 계산한다 */
  remain: number | null;
  short: number;
}

const norm = (s: string) => s.trim().toLowerCase();
const colIndex = (columns: string[], ...names: string[]) => columns.findIndex((c) => names.includes(norm(c)));

/** "수량" 칸을 1 이상의 정수로 읽는다. 비었거나 0·글자면 null (안 쓰는 줄). */
export function sheetQty(columns: string[], row: string[]): number | null {
  const i = colIndex(columns, "수량", "qty", "quantity");
  if (i < 0) return null;
  const n = Number((row[i] ?? "").replace(/,/g, "").trim());
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function sheetRef(columns: string[], row: string[]): string {
  const i = colIndex(columns, "reference number", "reference", "ref");
  return i < 0 ? "" : (row[i] ?? "").trim();
}

/** 줄마다 자재(자동 일치 또는 사람이 고른 것)·필요·재고·부족/잔여를 계산한다. picks: 줄 번호 → 사람이 고른 자재 id */
export function buildPlan(columns: string[], rows: string[][], units: number, materials: Material[], picks: Record<number, number> = {}): PlanRow[] {
  const byId = new Map(materials.map((m) => [m.id, m]));
  const base = rows.map((row, idx) => {
    const qty = sheetQty(columns, row);
    const match = matchSheetRow(columns, row, materials);
    const picked = picks[idx] !== undefined ? byId.get(picks[idx]) : undefined;
    const material = picked ?? (match.state === "one" ? match.materials[0] : null);
    return { idx, qty, match, material };
  });
  const perUnit = new Map<number, number>(); // 자재별 제품 1개당 합계 (같은 자재가 여러 줄일 때)
  for (const b of base) if (b.qty !== null && b.material) perUnit.set(b.material.id, (perUnit.get(b.material.id) ?? 0) + b.qty);
  return base.map<PlanRow>(({ idx, qty, match, material }) => {
    if (qty === null) return { idx, qty, need: 0, state: "skip", material, candidates: match.materials, stock: material?.current_qty ?? null, remain: null, short: 0 };
    const need = qty * units;
    if (!material) return { idx, qty, need, state: match.state === "many" ? "choose" : "unmatched", material: null, candidates: match.materials, stock: null, remain: null, short: 0 };
    const remain = material.current_qty - (perUnit.get(material.id) ?? qty) * units;
    return { idx, qty, need, state: remain < 0 ? "short" : "ok", material, candidates: match.materials, stock: material.current_qty, remain, short: Math.max(0, -remain) };
  });
}

export interface SheetReleaseRow {
  material_id: number;
  quantity: number;
  note: string | null;
  action: "release" | "hold";
}

/** 서버로 보낼 줄: 재고 충분 → 출고(단, excluded 로 뺀 자재 제외), 재고 부족 → 보류. 자재가 안 정해진 줄·안 쓰는 줄은 보내지 않는다. */
export function buildReleaseRows(columns: string[], rows: string[][], plan: PlanRow[], excluded: Set<number>): SheetReleaseRow[] {
  const out: SheetReleaseRow[] = [];
  for (const p of plan) {
    if (!p.material || p.qty === null) continue;
    if (p.state === "ok" && excluded.has(p.material.id)) continue;
    if (p.state !== "ok" && p.state !== "short") continue;
    out.push({ material_id: p.material.id, quantity: p.qty, note: sheetRef(columns, rows[p.idx]) || null, action: p.state === "ok" ? "release" : "hold" });
  }
  return out;
}

export interface PlanSummary {
  release: number; // 이번에 출고하는 자재 종류 수
  hold: number; // 재고 부족으로 보류하는 종류 수
  blocked: number; // 자재가 안 정해져 출고할 수 없는 줄 (목록에 없음 + 후보 선택 필요)
  skipped: number; // 수량 0 이라 안 쓰는 줄
  releaseQty: number; // 이번에 출고하는 낱개 합계
}

export function summarizePlan(plan: PlanRow[], excluded: Set<number>): PlanSummary {
  const rel = new Map<number, number>();
  const hold = new Set<number>();
  let blocked = 0;
  let skipped = 0;
  for (const p of plan) {
    if (p.state === "skip") skipped++;
    else if (p.state === "unmatched" || p.state === "choose") blocked++;
    else if (p.material && p.state === "ok" && !excluded.has(p.material.id)) rel.set(p.material.id, (rel.get(p.material.id) ?? 0) + p.need);
    else if (p.material && p.state === "short") hold.add(p.material.id);
  }
  return { release: rel.size, hold: hold.size, blocked, skipped, releaseQty: [...rel.values()].reduce((a, b) => a + b, 0) };
}

/** 지금 재고로 만들 수 있는 최대 제품 개수와, 가장 먼저 떨어지는 자재 */
export function maxProducible(plan: PlanRow[]): { units: number; material: Material } | null {
  const per = new Map<number, { m: Material; qty: number }>();
  for (const p of plan) {
    if (!p.material || p.qty === null) continue;
    const cur = per.get(p.material.id) ?? { m: p.material, qty: 0 };
    cur.qty += p.qty;
    per.set(p.material.id, cur);
  }
  let best: { units: number; material: Material } | null = null;
  for (const { m, qty } of per.values()) {
    const u = Math.floor(m.current_qty / qty);
    if (best === null || u < best.units) best = { units: u, material: m };
  }
  return best;
}
