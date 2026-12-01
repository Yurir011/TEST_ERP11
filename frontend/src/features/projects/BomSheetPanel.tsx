import { AlertCircle, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useDialog } from "../../components/ui/dialog/useDialog";
import { SOFT_BADGE } from "../../components/ui/softBadge";
import { ApiError, apiGet, apiPost, downloadFile } from "../../lib/api";
import { logDebug, logError } from "../../lib/logger";
import type { Material, MaterialDetail } from "../materials/types";
import { sheetSpecs } from "../materials/circuitSpec";
import type { BomLine } from "./bom";
import { BomRegisterModal } from "./BomRegisterModal";
import type { BomSheet } from "./bomSheet";
import { buildPlan, buildReleaseRows, maxProducible, summarizePlan, type PlanRow } from "./bomSheetPlan";

type Filter = "all" | "short" | "ok" | "blocked";
const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "전체" },
  { key: "short", label: "부족" },
  { key: "ok", label: "충분" },
  { key: "blocked", label: "자재 없음·선택 필요" },
];
const fmt = (n: number) => n.toLocaleString("ko-KR");
const inputCls = "rounded-lg border border-border bg-bg px-2 py-1 text-xs outline-none focus:border-primary";

/** 엑셀 열 이름으로 값을 읽는다 (새 자재 등록 창의 기본 이름용) */
function suggestName(columns: string[], row: string[]): string {
  const get = (...names: string[]) => {
    const i = columns.findIndex((c) => names.includes(c.trim().toLowerCase()));
    return i < 0 ? "" : (row[i] ?? "").trim();
  };
  const part = get("파트명");
  if (part) return part;
  return [get("value"), get("패키지", "package")].filter((v) => v && v !== "-").join(" ") || get("reference number");
}

/**
 * 올려 둔 BOM 엑셀(.xlsx)을 엑셀 모양 그대로 보여 주고, 출고 개수를 넣으면 자재관리의 현재 재고와 견주어 필요·보유·부족/잔여를 계산하는 칸.
 * 줄은 자재관리의 자재와 자동으로 맞춰진다 (후보가 여럿이면 고르고, 없으면 [자재관리에 등록]). [출고 진행]을 누르면
 * 충분한 자재는 출고(자재관리 입출고 내역에 "생산 불출"로 기록), 부족한 자재는 보류분으로 남는다.
 */
export function BomSheetPanel({ projectId, base, fileId, filename, onClose }: { projectId: number; base: string; fileId: number; filename: string; onClose: () => void }) {
  const dialog = useDialog();
  const [sheetName, setSheetName] = useState<string | null>(null);
  const [data, setData] = useState<BomSheet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [materials, setMaterials] = useState<Material[] | null>(null);
  const [bomLines, setBomLines] = useState<BomLine[]>([]);
  const [units, setUnits] = useState("1");
  const [filter, setFilter] = useState<Filter>("all");
  const [picks, setPicks] = useState<Record<number, number>>({}); // 줄 번호 → 사람이 고른 자재 id
  const [excluded, setExcluded] = useState<Set<number>>(new Set()); // 이번 출고에서 뺀 자재 id
  const [busy, setBusy] = useState(false);
  const [releaseError, setReleaseError] = useState<string | null>(null);
  const [registerFor, setRegisterFor] = useState<{ idx: number; name: string } | null>(null);
  const rowSpecs = useMemo(() => (data ? sheetSpecs(data.columns, data.rows) : []), [data]);

  useEffect(() => {
    let alive = true;
    setData(null);
    setError(null);
    setPicks({});
    setExcluded(new Set());
    const q = sheetName ? `?sheet=${encodeURIComponent(sheetName)}` : "";
    logDebug("BomSheet", `BOM 엑셀 보기 시작: file_id=${fileId}, sheet=${sheetName ?? "(자동)"}`);
    apiGet<BomSheet>(`${base}/files/${fileId}/sheet${q}`)
      .then((r) => {
        if (!alive) return;
        logDebug("BomSheet", `BOM 엑셀 보기 성공: rows=${r.rows.length}`);
        setData(r);
      })
      .catch((err) => {
        if (!alive) return;
        logError("BomSheet", "BOM 엑셀 보기 실패", err);
        setError(err instanceof ApiError ? err.message : "엑셀을 불러오지 못했습니다.");
      });
    return () => {
      alive = false;
    };
  }, [base, fileId, sheetName]);

  const loadMaterials = useCallback(() => {
    return apiGet<Material[]>("/api/materials")
      .then(setMaterials)
      .catch((err) => {
        logError("BomSheet", "자재 목록 조회 실패 (자재관리 권한이 없으면 재고 비교를 할 수 없습니다)", err);
        setMaterials((m) => m ?? []);
      });
  }, []);
  const loadBomLines = useCallback(() => {
    return apiGet<BomLine[]>(`/api/projects/${projectId}/bom`)
      .then(setBomLines)
      .catch((err) => logError("BomSheet", "프로젝트 BOM 조회 실패 (출고 누계를 표시하지 못합니다)", err));
  }, [projectId]);
  useEffect(() => {
    void loadMaterials();
    void loadBomLines();
  }, [loadMaterials, loadBomLines]);

  // 다른 화면에서 자재를 등록·입고하고 돌아오면 최신 자재·재고로 다시 맞춘다 (창 포커스·탭 복귀·1분 간격)
  const [refreshing, setRefreshing] = useState(false);
  const refreshAll = useCallback(async () => {
    logDebug("BomSheet", "자재·재고 새로고침");
    setRefreshing(true);
    try {
      await Promise.all([loadMaterials(), loadBomLines()]);
    } finally {
      setRefreshing(false);
    }
  }, [loadMaterials, loadBomLines]);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshAll();
    };
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    const timer = window.setInterval(onVisible, 60_000);
    return () => {
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(timer);
    };
  }, [refreshAll]);

  const unitsNum = Number(units);
  const unitsValid = Number.isInteger(unitsNum) && unitsNum >= 1 && unitsNum <= 100000;
  const noMaterials = materials !== null && materials.length === 0;
  const plan = useMemo<PlanRow[] | null>(() => (data && materials ? buildPlan(data.columns, data.rows, unitsValid ? unitsNum : 1, materials, picks, true) : null), [data, materials, unitsNum, unitsValid, picks]);
  const summary = useMemo(() => (plan ? summarizePlan(plan, excluded) : null), [plan, excluded]);
  const maxUnits = useMemo(() => (plan ? maxProducible(plan) : null), [plan]);
  const lineByMaterial = useMemo(() => new Map(bomLines.flatMap((l) => (l.material_id === null ? [] : [[l.material_id, l] as const]))), [bomLines]);

  const counts = useMemo(() => {
    const c = { short: 0, ok: 0, blocked: 0 };
    const seen = new Set<number>();
    for (const p of plan ?? []) {
      if (p.state === "unmatched" || p.state === "choose") c.blocked++;
      else if ((p.state === "ok" || p.state === "short") && p.material && !seen.has(p.material.id)) {
        seen.add(p.material.id);
        c[p.state]++;
      }
    }
    return c;
  }, [plan]);

  const visible = (p: PlanRow) => filter === "all" || (filter === "blocked" ? p.state === "unmatched" || p.state === "choose" : p.state === filter);

  function toggleExcluded(materialId: number) {
    setExcluded((s) => {
      const n = new Set(s);
      if (n.has(materialId)) n.delete(materialId);
      else n.add(materialId);
      return n;
    });
  }

  async function handleRelease() {
    if (!data || !plan || !summary) return;
    if (!unitsValid) return setReleaseError("출고할 제품 개수를 1 이상의 정수로 입력해 주세요.");
    if (summary.release === 0) return setReleaseError("재고가 충분해 이번에 출고할 자재가 없습니다.");
    const rows = buildReleaseRows(data.columns, data.rows, plan, excluded);
    const extra = [summary.hold > 0 ? `재고가 모자란 ${summary.hold}종은 보류분으로 남깁니다.` : "", summary.blocked > 0 ? `자재를 정하지 못한 ${summary.blocked}줄은 출고되지 않습니다.` : ""].filter(Boolean).join("\n");
    if (!(await dialog.confirm(`제품 ${fmt(unitsNum)}개분, ${summary.release}종 ${fmt(summary.releaseQty)}개를 출고합니다. 자재관리 입출고 내역에 기록됩니다.${extra ? `\n${extra}` : ""}\n진행할까요?`, { okLabel: "출고 진행" }))) return;
    setBusy(true);
    setReleaseError(null);
    try {
      logDebug("BomSheet", `엑셀 출고 시도: project_id=${projectId}, units=${unitsNum}, rows=${rows.length}`);
      const lines = await apiPost<BomLine[]>(`/api/projects/${projectId}/bom/release-sheet`, { units: unitsNum, rows, source_name: filename });
      logDebug("BomSheet", `엑셀 출고 성공: release=${summary.release}, hold=${summary.hold}`);
      setBomLines(lines);
      await loadMaterials(); // 재고가 줄었으니 계산을 새 재고로 다시 한다
      setExcluded(new Set());
      dialog.notify(`제품 ${fmt(unitsNum)}개분, ${summary.release}종을 출고했습니다.${summary.hold > 0 ? ` 재고가 모자란 ${summary.hold}종은 보류분으로 남겼습니다.` : ""}`);
    } catch (err) {
      logError("BomSheet", "엑셀 출고 실패", err);
      setReleaseError(err instanceof ApiError ? err.message : "출고하지 못했습니다.");
      void loadMaterials();
    } finally {
      setBusy(false);
    }
  }

  async function handleRegistered(m: MaterialDetail) {
    const target = registerFor;
    setRegisterFor(null);
    if (!target) return;
    logDebug("BomSheet", `엑셀 줄에 새 자재 연결: idx=${target.idx}, material_id=${m.id}, code=${m.code}`);
    await loadMaterials();
    setPicks((p) => ({ ...p, [target.idx]: m.id }));
    dialog.notify(`자재관리에 등록하고 연결했습니다 (${m.code}). ${m.current_qty > 0 ? `재고 ${fmt(m.current_qty)}개.` : "재고는 0개라 입고 후 출고할 수 있습니다."}`);
  }

  function linkCell(p: PlanRow) {
    if (!data) return null;
    if (noMaterials) return "-";
    if (p.material && p.candidates.length > 1) {
      // 같은 부품의 자재가 여럿(제조사별 등): 재고가 넉넉한 것을 자동으로 골라 두고, 바꿀 수 있다
      return (
        <select aria-label="자재 바꾸기" value={p.material.id} onChange={(e) => setPicks((x) => ({ ...x, [p.idx]: Number(e.target.value) }))} className={inputCls} title={p.auto ? "재고가 넉넉한 자재를 자동으로 골랐습니다" : undefined}>
          {p.candidates.map((m) => (
            <option key={m.id} value={m.id}>
              {m.code} {m.spec?.voltage ?? ""} {m.spec?.maker ?? ""} {m.spec?.tolerance ?? ""} (재고 {fmt(m.current_qty)})
              {m.id === p.material!.id && p.auto ? " · 자동" : ""}
            </option>
          ))}
        </select>
      );
    }
    if (p.material) {
      return (
        <span title={`${p.material.name}${p.material.sub_levels.length ? ` · ${p.material.sub_levels.join(" / ")}` : ""}`} className={`px-2 py-0.5 font-semibold ${SOFT_BADGE.green}`}>
          {p.material.code}
        </span>
      );
    }
    if (p.state === "choose") {
      return (
        <select aria-label="자재 고르기" value="" onChange={(e) => e.target.value && setPicks((x) => ({ ...x, [p.idx]: Number(e.target.value) }))} className={inputCls}>
          <option value="">후보 {p.candidates.length}개 · 고르기</option>
          {p.candidates.map((m) => (
            <option key={m.id} value={m.id}>
              {m.code} {m.name} {m.sub_levels.join("/")} (재고 {fmt(m.current_qty)})
            </option>
          ))}
        </select>
      );
    }
    if (p.state === "skip") return <span className="text-text-muted">-</span>;
    return (
      <button type="button" onClick={() => setRegisterFor({ idx: p.idx, name: suggestName(data.columns, data.rows[p.idx]) })} className="rounded-lg border border-tile-orange-fg px-2 py-0.5 text-xs font-semibold text-tile-orange-fg hover:bg-tile-orange">
        자재관리에 등록
      </button>
    );
  }

  function actionCell(p: PlanRow) {
    const line = p.material ? lineByMaterial.get(p.material.id) : undefined;
    const history = line && (line.released > 0 || line.pending_units > 0) && (
      <span className="block text-[11px] text-text-muted">
        {line.released > 0 && `누계 출고 ${fmt(line.released)}`}
        {line.released > 0 && line.pending_units > 0 && " · "}
        {line.pending_units > 0 && <b className="text-tile-orange-fg">보류 제품 {fmt(line.pending_units)}개분</b>}
      </span>
    );
    if (p.state === "skip") return <span className="text-text-muted">제외 (수량 0)</span>;
    if (p.state === "unmatched" || p.state === "choose") return <span className={`px-2 py-0.5 font-semibold ${SOFT_BADGE.orange}`}>출고 불가</span>;
    if (p.state === "short")
      return (
        <>
          <span className={`px-2 py-0.5 font-semibold ${SOFT_BADGE.red}`}>보류</span>
          {history}
        </>
      );
    const m = p.material!;
    return (
      <>
        <label className="inline-flex cursor-pointer items-center gap-1.5">
          <input type="checkbox" checked={!excluded.has(m.id)} onChange={() => toggleExcluded(m.id)} aria-label={`${m.name} 이번 출고에 포함`} className="h-4 w-4 accent-primary" />
          <span className={excluded.has(m.id) ? "text-text-muted" : "font-semibold"}>{excluded.has(m.id) ? "이번엔 제외" : "출고"}</span>
        </label>
        {history}
      </>
    );
  }

  return (
    <div className="mt-4">
      <div role="region" aria-label="BOM 엑셀 보기" className="flex max-h-[85vh] w-full flex-col rounded-2xl border border-border bg-surface">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-3">
          <h3 className="min-w-0 break-all text-base font-semibold">{filename}</h3>
          {data && data.sheets.length > 1 && (
            <select aria-label="시트 선택" value={data.sheet} onChange={(e) => setSheetName(e.target.value)} className="rounded-lg border border-border bg-bg px-2 py-1 text-sm">
              {data.sheets.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          )}
          <button type="button" onClick={() => void refreshAll()} disabled={refreshing} className="ml-auto rounded-lg border border-border px-3 py-1.5 text-xs font-medium hover:bg-bg disabled:opacity-60">
            {refreshing ? "새로고침 중..." : "자재 새로고침"}
          </button>
          <button
            type="button"
            onClick={() => void downloadFile(`${base}/files/${fileId}/file`, filename).catch((err) => logError("BomSheet", "파일 받기 실패", err))}
            className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium hover:bg-bg"
          >
            엑셀 받기
          </button>
          <button type="button" onClick={onClose} aria-label="닫기" className="text-text-muted hover:text-text">
            <X size={18} />
          </button>
        </div>

        {error && <p className="px-5 py-6 text-sm text-danger">{error}</p>}
        {!error && !data && <p className="px-5 py-10 text-center text-sm text-text-muted">불러오는 중...</p>}

        {data && (
          <>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3 text-sm">
              {data.title && <b className="text-sm">{data.title}</b>}
              <label className="flex items-center gap-2 font-semibold">
                출고할 제품 개수
                <input
                  type="number"
                  min={1}
                  max={100000}
                  value={units}
                  onChange={(e) => {
                    setUnits(e.target.value);
                    setReleaseError(null);
                  }}
                  className="w-28 rounded-lg border border-border bg-bg px-3 py-1.5 text-right text-base font-bold outline-none focus:border-primary"
                />
                개
              </label>
              <span className="text-xs text-text-muted">필요 = 수량 × 출고 개수 · 보유 = 자재관리 현재 재고 · 잔여 = 보유 − 필요</span>
            </div>

            {plan && summary && !noMaterials && (
              <div className="flex flex-wrap items-center gap-2 px-5 pb-3 text-xs">
                <span className="rounded-full bg-bg px-2.5 py-1 font-medium text-text-muted">{data.rows.length}줄</span>
                <span className={`px-2.5 py-1 font-semibold ${SOFT_BADGE.green}`}>재고 충분 {counts.ok}종</span>
                {counts.short > 0 && <span className={`px-2.5 py-1 font-semibold ${SOFT_BADGE.red}`}>재고 부족 {counts.short}종</span>}
                {counts.blocked > 0 && <span className={`px-2.5 py-1 font-semibold ${SOFT_BADGE.orange}`}>자재 없음·선택 필요 {counts.blocked}줄</span>}
                {summary.skipped > 0 && <span className="rounded-full bg-bg px-2.5 py-1 text-text-muted">수량 0 제외 {summary.skipped}줄</span>}
                {maxUnits && (
                  <span className="ml-auto text-text-muted">
                    지금 재고로 최대 <b className="text-text tabular-nums">{fmt(maxUnits.units)}개</b> 생산 가능 <span className="hidden sm:inline">(먼저 떨어지는 자재: {maxUnits.material.name})</span>
                  </span>
                )}
              </div>
            )}
            {noMaterials && <p className="px-5 pb-3 text-xs text-text-muted">자재관리 목록을 불러오지 못해(권한 없음) 재고 비교와 출고는 할 수 없습니다.</p>}

            <div className="flex flex-wrap gap-1.5 border-t border-border px-5 py-2.5">
              {FILTERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  aria-pressed={filter === f.key}
                  onClick={() => setFilter(f.key)}
                  className={`rounded-lg border px-2.5 py-1 text-xs ${filter === f.key ? "border-primary bg-tile-blue font-bold text-primary" : "border-transparent text-text-muted hover:bg-bg"}`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="min-h-0 flex-1 overflow-auto border-t border-border">
              <table className="w-full min-w-[1100px] border-collapse text-xs">
                <thead className="sticky top-0 z-10 bg-bg">
                  <tr>
                    {data.columns.map((c, i) => (
                      <th key={i} className="whitespace-nowrap border-b border-r border-text-muted/25 px-2.5 py-2 text-left font-semibold text-text-muted">
                        {c}
                      </th>
                    ))}
                    <th className="whitespace-nowrap border-b border-r border-text-muted/25 bg-tile-blue px-2.5 py-2 text-right font-semibold text-primary">필요 (×{unitsValid ? fmt(unitsNum) : "?"})</th>
                    <th className="whitespace-nowrap border-b border-r border-text-muted/25 bg-tile-blue px-2.5 py-2 text-right font-semibold text-primary">보유</th>
                    <th className="whitespace-nowrap border-b border-r border-text-muted/25 bg-tile-blue px-2.5 py-2 text-right font-semibold text-primary">잔여 / 부족</th>
                    <th className="whitespace-nowrap border-b border-r border-text-muted/25 px-2.5 py-2 text-left font-semibold text-text-muted">자재 목록</th>
                    <th className="whitespace-nowrap border-b border-r border-text-muted/25 px-2.5 py-2 text-left font-semibold text-text-muted">처리</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r, ri) => {
                    const p = plan?.[ri];
                    if (p && !visible(p)) return null;
                    const rowTone = !p ? "" : p.state === "short" ? "bg-tile-red/40" : p.state === "unmatched" || p.state === "choose" ? "bg-tile-orange/40" : p.state === "skip" ? "text-text-muted opacity-60" : "";
                    return (
                      <tr key={ri} className={`border-b border-border last:border-0 ${rowTone || "even:bg-primary/[0.06]"}`}>
                        {data.columns.map((_, ci) => (
                          <td key={ci} className="whitespace-nowrap border-r border-text-muted/25 px-2.5 py-1.5">
                            {r[ci]}
                          </td>
                        ))}
                        <td className="whitespace-nowrap border-r border-text-muted/25 px-2.5 py-1.5 text-right font-bold tabular-nums">{p && p.state !== "skip" && !noMaterials ? fmt(p.need) : "-"}</td>
                        <td className="whitespace-nowrap border-r border-text-muted/25 px-2.5 py-1.5 text-right tabular-nums">{p?.stock == null || noMaterials ? "-" : fmt(p.stock)}</td>
                        <td className={`whitespace-nowrap border-r border-text-muted/25 px-2.5 py-1.5 text-right font-bold tabular-nums ${p?.state === "short" ? "text-danger" : "text-success"}`}>
                          {p && p.remain !== null && !noMaterials ? (p.state === "short" ? `− ${fmt(p.short)} 부족` : `+ ${fmt(p.remain)}`) : "-"}
                        </td>
                        <td className="whitespace-nowrap border-r border-text-muted/25 px-2.5 py-1.5">{p ? linkCell(p) : "-"}</td>
                        <td className="whitespace-nowrap border-r border-text-muted/25 px-2.5 py-1.5">{p && !noMaterials ? actionCell(p) : "-"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center gap-3 border-t border-border px-5 py-3">
              {summary && (
                <span className="text-sm">
                  제품 <b className="tabular-nums">{unitsValid ? fmt(unitsNum) : "?"}개</b> · 이번에 출고 <b className="tabular-nums">{summary.release}종</b> ({fmt(summary.releaseQty)}개) / 보류 <b className="tabular-nums">{summary.hold}종</b>
                  {summary.blocked > 0 && <span className="text-tile-orange-fg"> · 출고 불가 {summary.blocked}줄</span>}
                </span>
              )}
              <button
                type="button"
                onClick={() => void handleRelease()}
                disabled={busy || !unitsValid || !summary || summary.release === 0 || noMaterials}
                className="ml-auto rounded-lg bg-primary px-5 py-2 text-sm font-bold text-white hover:bg-primary-hover disabled:opacity-50"
              >
                {busy ? "출고 중..." : summary && summary.hold > 0 ? `충분한 ${summary.release}종 출고, ${summary.hold}종 보류` : "출고 진행"}
              </button>
            </div>
            {releaseError && (
              <p role="alert" className="mx-5 mb-3 flex items-start gap-2 rounded-lg border border-danger/40 bg-tile-red px-3 py-2 text-sm font-medium text-danger">
                <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden />
                {releaseError}
              </p>
            )}
          </>
        )}
      </div>
      {registerFor && <BomRegisterModal initialName={registerFor.name} initialSpec={rowSpecs[registerFor.idx]} onClose={() => setRegisterFor(null)} onRegistered={(m) => void handleRegistered(m)} />}
    </div>
  );
}
