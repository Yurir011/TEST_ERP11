import { X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { SOFT_BADGE } from "../../components/ui/softBadge";
import { ApiError, apiGet, downloadFile } from "../../lib/api";
import { logDebug, logError } from "../../lib/logger";
import type { Material } from "../materials/types";
import { matchSheetRow, sheetMatchCounts, type BomSheet } from "./bomSheet";

/**
 * 올려 둔 BOM 엑셀(.xlsx)을 엑셀 모양 그대로 표로 보여 주는 창.
 * 맨 오른쪽 "자재 목록" 칸은 우리 자재관리의 자재와 맞춰 본 결과다 (등록됨 / 후보 여러 개 / 미등록).
 */
export function BomSheetModal({ base, fileId, filename, onClose }: { base: string; fileId: number; filename: string; onClose: () => void }) {
  const [sheetName, setSheetName] = useState<string | null>(null);
  const [data, setData] = useState<BomSheet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [materials, setMaterials] = useState<Material[] | null>(null);

  useEffect(() => {
    let alive = true;
    setData(null);
    setError(null);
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

  useEffect(() => {
    apiGet<Material[]>("/api/materials")
      .then(setMaterials)
      .catch((err) => {
        logError("BomSheet", "자재 목록 조회 실패 (자재관리 권한이 없으면 자재 목록 칸이 비어 있습니다)", err);
        setMaterials([]);
      });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const matches = useMemo(() => (data && materials ? data.rows.map((r) => matchSheetRow(data.columns, r, materials)) : null), [data, materials]);
  const counts = useMemo(() => (data && materials ? sheetMatchCounts(data.columns, data.rows, materials) : null), [data, materials]);
  const qtyCol = data ? data.columns.findIndex((c) => c.trim() === "수량") : -1;
  const noMaterials = materials !== null && materials.length === 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 sm:px-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="BOM 엑셀 보기" className="flex max-h-[92vh] w-full flex-col rounded-2xl bg-surface sm:max-w-[min(96vw,1200px)]" onClick={(e) => e.stopPropagation()}>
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
          <button
            type="button"
            onClick={() => void downloadFile(`${base}/files/${fileId}/file`, filename).catch((err) => logError("BomSheet", "파일 받기 실패", err))}
            className="ml-auto rounded-lg border border-border px-3 py-1.5 text-xs font-medium hover:bg-bg"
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
            <div className="flex flex-wrap items-center gap-2 px-5 py-3 text-xs">
              {data.title && <b className="mr-2 text-sm">{data.title}</b>}
              <span className="rounded-full bg-bg px-2.5 py-1 font-medium text-text-muted">{data.rows.length}줄</span>
              {counts && !noMaterials && (
                <>
                  <span className={`px-2.5 py-1 font-semibold ${SOFT_BADGE.green}`}>자재 목록과 일치 {counts.one}</span>
                  {counts.many > 0 && <span className={`px-2.5 py-1 font-semibold ${SOFT_BADGE.blue}`}>후보 여러 개 {counts.many}</span>}
                  {counts.none > 0 && <span className={`px-2.5 py-1 font-semibold ${SOFT_BADGE.orange}`}>자재 목록에 없음 {counts.none}</span>}
                </>
              )}
            </div>
            <div className="min-h-0 flex-1 overflow-auto border-t border-border">
              <table className="w-full min-w-[900px] border-collapse text-xs">
                <thead className="sticky top-0 bg-bg">
                  <tr>
                    {data.columns.map((c, i) => (
                      <th key={i} className="whitespace-nowrap border-b border-border px-2.5 py-2 text-left font-semibold text-text-muted">
                        {c}
                      </th>
                    ))}
                    <th className="whitespace-nowrap border-b border-l border-border px-2.5 py-2 text-left font-semibold text-text-muted">자재 목록</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r, ri) => {
                    const unused = qtyCol >= 0 && r[qtyCol] === "0"; // 수량 0 = 이번 BOM 에서 안 쓰는 줄
                    const m = matches?.[ri];
                    return (
                      <tr key={ri} className={`border-b border-border last:border-0 ${unused ? "text-text-muted opacity-60" : ""}`}>
                        {data.columns.map((_, ci) => (
                          <td key={ci} className="whitespace-nowrap px-2.5 py-1.5">
                            {r[ci]}
                          </td>
                        ))}
                        <td className="whitespace-nowrap border-l border-border px-2.5 py-1.5">
                          {!m || noMaterials ? (
                            "-"
                          ) : m.state === "one" ? (
                            <span title={m.materials[0].name} className={`px-2 py-0.5 font-semibold ${SOFT_BADGE.green}`}>
                              {m.materials[0].code}
                            </span>
                          ) : m.state === "many" ? (
                            <span title={m.materials.map((x) => `${x.code} ${x.name}`).join("\n")} className={`px-2 py-0.5 font-semibold ${SOFT_BADGE.orange}`}>
                              후보 {m.materials.length}개
                            </span>
                          ) : (
                            <span className={`px-2 py-0.5 font-semibold ${SOFT_BADGE.red}`}>없음</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
