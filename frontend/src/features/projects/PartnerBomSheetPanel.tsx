import { X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useDialog } from "../../components/ui/dialog/useDialog";
import { ApiError, apiGet, apiPut, downloadFile } from "../../lib/api";
import { logDebug, logError } from "../../lib/logger";
import type { BomSheet } from "./bomSheet";

/** 협력업체 화면의 BOM 엑셀 보기 응답: 직원 화면 표에 행 번호·수량 칸 위치·고칠 수 있는지가 더해진다 */
interface PartnerBomSheet extends BomSheet {
  row_numbers: number[];
  qty_col: number | null;
  can_edit: boolean;
}

/**
 * 협력업체 화면: 공유받은 BOM 엑셀을 직원 화면과 같은 표 모양으로 보여 준다 (재고·출고 칸은 사내 정보라 없다).
 * 수량 고치기를 허용받았으면 '수량' 칸만 입력칸이 되고, [저장]을 누르면 엑셀 파일의 그 칸이 바뀐다.
 */
export function PartnerBomSheetPanel({ base, fileId, filename, onClose }: { base: string; fileId: number; filename: string; onClose: () => void }) {
  const dialog = useDialog();
  const [sheetName, setSheetName] = useState<string | null>(null);
  const [data, setData] = useState<PartnerBomSheet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<number, string>>({}); // 줄 번호 → 입력한 수량
  const [busy, setBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    setData(null);
    setError(null);
    setEdits({});
    const q = sheetName ? `?sheet=${encodeURIComponent(sheetName)}` : "";
    logDebug("PartnerBomSheet", `BOM 엑셀 보기 시작: file_id=${fileId}, sheet=${sheetName ?? "(자동)"}`);
    apiGet<PartnerBomSheet>(`${base}/files/${fileId}/sheet${q}`)
      .then((r) => {
        if (!alive) return;
        logDebug("PartnerBomSheet", `BOM 엑셀 보기 성공: rows=${r.rows.length}, can_edit=${r.can_edit}`);
        setData(r);
      })
      .catch((err) => {
        if (!alive) return;
        logError("PartnerBomSheet", "BOM 엑셀 보기 실패", err);
        setError(err instanceof ApiError ? err.message : "엑셀을 불러오지 못했습니다.");
      });
    return () => {
      alive = false;
    };
  }, [base, fileId, sheetName, reloadKey]);

  const qc = data?.qty_col ?? null;
  const editable = !!data?.can_edit && qc !== null;
  const changes = useMemo(() => {
    if (!data || qc === null) return [];
    return Object.entries(edits)
      .map(([i, v]) => ({ i: Number(i), v: v.trim() }))
      .filter(({ i, v }) => v !== (data.rows[i][qc] ?? ""))
      .map(({ i, v }) => ({ i, row: data.row_numbers[i], quantity: Number(v), raw: v }));
  }, [edits, data, qc]);
  const invalid = changes.some((c) => c.raw === "" || !Number.isInteger(c.quantity) || c.quantity < 0);

  async function save() {
    if (!data || changes.length === 0) return;
    if (invalid) {
      dialog.notifyError("수량은 0 이상의 정수로 입력해 주세요.");
      return;
    }
    setBusy(true);
    logDebug("PartnerBomSheet", `수량 저장 시도: file_id=${fileId}, ${changes.length}칸`);
    try {
      const r = await apiPut<{ changed: number }>(`${base}/files/${fileId}/sheet/quantities`, {
        sheet: data.sheet,
        changes: changes.map((c) => ({ row: c.row, quantity: c.quantity })),
      });
      logDebug("PartnerBomSheet", `수량 저장 성공: ${r.changed}칸`);
      dialog.notify(`수량 ${r.changed}칸을 저장했습니다.`);
      setReloadKey((k) => k + 1);
    } catch (err) {
      logError("PartnerBomSheet", "수량 저장 실패", err);
      dialog.notifyError(err instanceof ApiError ? err.message : "저장하지 못했습니다.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmDownload() {
    if (!(await dialog.confirm(`"${filename}" 파일을 받을까요?`, { okLabel: "받기" }))) return;
    logDebug("PartnerBomSheet", `엑셀 받기(확인 후): file_id=${fileId}`);
    downloadFile(`${base}/files/${fileId}/file`, filename).catch((err) => logError("PartnerBomSheet", "파일 받기 실패", err));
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
          <button type="button" onClick={() => void confirmDownload()} className="ml-auto rounded-lg border border-border px-3 py-1.5 text-xs font-medium hover:bg-bg">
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
              <span className="rounded-full bg-bg px-2.5 py-1 text-xs font-medium text-text-muted">{data.rows.length}줄</span>
              <span className="text-xs text-text-muted">{editable ? "파란 칸(수량)만 고칠 수 있습니다. 고친 뒤 [저장]을 누르세요." : "읽기 전용"}</span>
            </div>

            <div className="min-h-0 flex-1 overflow-auto border-t border-border">
              <table className="w-full border-collapse text-xs">
                <thead className="sticky top-0 z-10 bg-bg">
                  <tr>
                    {data.columns.map((c, i) => (
                      <th
                        key={i}
                        className={`whitespace-nowrap border-b border-r border-text-muted/25 px-2.5 py-2 text-left font-semibold ${editable && i === qc ? "bg-tile-blue text-primary" : "text-text-muted"}`}
                      >
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r, ri) => (
                    <tr key={ri} className="border-b border-border last:border-0 even:bg-primary/[0.06]">
                      {data.columns.map((_, ci) => (
                        <td key={ci} className={`whitespace-nowrap border-r border-text-muted/25 ${editable && ci === qc ? "px-1 py-0.5" : "px-2.5 py-1.5"}`}>
                          {editable && ci === qc ? (
                            <input
                              type="number"
                              min={0}
                              aria-label={`${ri + 1}번째 줄 수량`}
                              value={edits[ri] ?? r[ci] ?? ""}
                              onChange={(e) => setEdits((x) => ({ ...x, [ri]: e.target.value }))}
                              className={`w-20 rounded-md border px-2 py-1 text-right tabular-nums outline-none focus:border-primary ${
                                edits[ri] !== undefined && edits[ri] !== (r[ci] ?? "") ? "border-primary bg-tile-blue font-bold" : "border-border bg-surface"
                              }`}
                            />
                          ) : (
                            r[ci]
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {editable && (
              <div className="flex flex-wrap items-center gap-3 border-t border-border px-5 py-3">
                <span className="text-sm">
                  고친 칸 <b className="tabular-nums">{changes.length}개</b>
                  {invalid && <span className="ml-2 text-danger">수량은 0 이상의 정수로 입력해 주세요.</span>}
                </span>
                <button type="button" onClick={() => setEdits({})} disabled={busy || changes.length === 0} className="ml-auto rounded-lg border border-border px-4 py-2 text-sm hover:bg-bg disabled:opacity-50">
                  되돌리기
                </button>
                <button type="button" onClick={() => void save()} disabled={busy || changes.length === 0 || invalid} className="rounded-lg bg-primary px-5 py-2 text-sm font-bold text-white hover:bg-primary-hover disabled:opacity-50">
                  {busy ? "저장 중..." : "저장"}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
