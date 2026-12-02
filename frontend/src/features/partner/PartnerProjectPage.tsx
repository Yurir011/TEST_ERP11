import { ArrowLeft, Download } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ApiError, apiGet, apiPut, downloadFile } from "../../lib/api";
import { logDebug, logError } from "../../lib/logger";
import { formatBytes } from "../gerber/types";
import { RELEASE_CATEGORIES, type ReleaseCategory } from "../projects/ProjectReleasePanel";
import { PROJECT_STATUS_LABELS, PROJECT_STATUS_STYLES } from "../projects/types";
import { PartnerLayout } from "./PartnerLayout";
import type { PartnerBomLine, PartnerProjectDetail } from "./types";

const card = "rounded-2xl border border-border bg-surface p-5";
const item = (on: boolean) => `flex w-full items-center gap-2 rounded-xl border px-3 py-[9px] text-left text-[13px] ${on ? "border-primary bg-tile-blue font-bold" : "border-border bg-bg hover:border-primary"}`;

function Bar({ value }: { value: number }) {
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-bg" aria-label={`진행률 ${value}%`}>
      <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

/** 협력업체: 공유받은 프로젝트 상세. 모든 내용은 읽기 전용, 파일은 공유한 항목만, BOM 은 허용된 경우 수량만 고칠 수 있다. */
export function PartnerProjectPage() {
  const { id } = useParams<{ id: string }>();
  const [p, setP] = useState<PartnerProjectDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [relId, setRelId] = useState<number | null>(null);
  const [cat, setCat] = useState<ReleaseCategory | null>(null);
  const [bom, setBom] = useState<PartnerBomLine[] | null>(null);
  const [bomMsg, setBomMsg] = useState<string | null>(null);

  useEffect(() => {
    logDebug("PartnerProject", `상세 조회 시작: project_id=${id}`);
    apiGet<PartnerProjectDetail>(`/api/partner/projects/${id}`)
      .then((d) => {
        logDebug("PartnerProject", `상세 조회 성공: 버전 ${d.releases.length}개`);
        setP(d);
        setRelId(d.releases[0]?.id ?? null);
        setCat(d.releases[0]?.categories[0] ?? null);
        if (d.bom_shared) {
          apiGet<PartnerBomLine[]>(`/api/partner/projects/${id}/bom`)
            .then(setBom)
            .catch((err) => logError("PartnerProject", "BOM 조회 실패", err));
        }
      })
      .catch((err) => {
        logError("PartnerProject", "상세 조회 실패", err);
        setError("프로젝트를 찾을 수 없습니다.");
      });
  }, [id]);

  const rel = p?.releases.find((r) => r.id === relId) ?? null;
  const files = rel && cat ? rel.files.filter((f) => f.category === cat) : [];

  async function download(fileId: number, filename: string) {
    if (!rel) return;
    logDebug("PartnerProject", `파일 받기 시작: file_id=${fileId}`);
    try {
      await downloadFile(`/api/partner/projects/${id}/releases/${rel.id}/files/${fileId}/file`, filename);
    } catch (err) {
      logError("PartnerProject", "파일 받기 실패", err);
    }
  }

  async function saveQty(line: PartnerBomLine, raw: string) {
    const q = Number(raw);
    if (!Number.isInteger(q) || q <= 0) {
      setBomMsg("수량은 1 이상의 정수로 입력해 주세요.");
      return;
    }
    if (q === line.quantity) return;
    logDebug("PartnerProject", `BOM 수량 수정 시도: line_id=${line.id}, ${line.quantity} -> ${q}`);
    try {
      const updated = await apiPut<PartnerBomLine>(`/api/partner/projects/${id}/bom/${line.id}/quantity`, { quantity: q });
      setBom((rows) => (rows ?? []).map((r) => (r.id === updated.id ? updated : r)));
      setBomMsg(`${updated.item_name} 수량을 ${updated.quantity}(으)로 저장했습니다.`);
    } catch (err) {
      logError("PartnerProject", "BOM 수량 수정 실패", err);
      setBomMsg(err instanceof ApiError ? err.message : "수량을 저장하지 못했습니다.");
    }
  }

  const replies = (pid: number) => p?.notes.filter((n) => n.parent_id === pid) ?? [];

  return (
    <PartnerLayout title="프로젝트관리">
      <Link to="/partner" className="mb-4 inline-flex items-center gap-1 text-sm text-text-muted hover:text-text">
        <ArrowLeft size={16} />
        목록으로
      </Link>
      {error && <p className="text-sm text-danger">{error}</p>}
      {!error && !p && <p className="text-sm text-text-muted">불러오는 중...</p>}
      {p && (
        <div className="grid gap-4">
          {/* 개요 */}
          <div className={card}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="break-words text-xl font-semibold">{p.name}</h2>
                <p className="mt-1 text-sm text-text-muted">거래처: {p.client_name}</p>
                {p.memo && <p className="mt-2 whitespace-pre-wrap text-sm text-text-muted">{p.memo}</p>}
              </div>
              <div className="flex gap-1.5">
                <span className="rounded-full border border-border bg-bg px-3 py-1 text-xs text-text-muted">읽기 전용</span>
                <span className={`rounded-full px-3 py-1 text-xs font-medium ${PROJECT_STATUS_STYLES[p.status]}`}>{PROJECT_STATUS_LABELS[p.status]}</span>
              </div>
            </div>
            <div className="mt-4 grid gap-1.5 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center sm:gap-3">
              <span className="text-sm tabular-nums text-text-muted">
                일정 {p.start_date ?? "-"} ~ {p.end_date ?? "-"}
              </span>
              <Bar value={p.progress_percent} />
              <b className="text-sm tabular-nums">{p.progress_percent}%</b>
            </div>
          </div>

          {/* 진행 단계 */}
          {p.stages.length > 0 && (
            <div className={card}>
              <h3 className="mb-3 text-sm font-bold">진행 단계</h3>
              <div className="grid gap-2.5">
                {p.stages.map((s) => (
                  <div key={s.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[160px_auto_minmax(0,1fr)_48px]">
                    <span className="truncate text-sm font-medium">{s.name}</span>
                    <span className="text-xs tabular-nums text-text-muted">
                      {s.start_date ?? "-"} ~ {s.end_date ?? "-"}
                    </span>
                    <div className="col-span-2 sm:col-span-1">
                      <Bar value={s.progress_percent} />
                    </div>
                    <span className="hidden text-right text-sm tabular-nums sm:block">{s.progress_percent}%</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 날짜별 메모 */}
          {p.notes.length > 0 && (
            <div className={card}>
              <h3 className="mb-3 text-sm font-bold">날짜별 메모</h3>
              <ul className="grid gap-3">
                {p.notes
                  .filter((n) => n.parent_id === null)
                  .map((n) => (
                    <li key={n.id} className="text-sm">
                      <p className="text-xs text-text-muted">
                        {n.note_date} · {n.author_name ?? "-"}
                      </p>
                      <p className="whitespace-pre-wrap">{n.content}</p>
                      {replies(n.id).map((r) => (
                        <div key={r.id} className="ml-4 mt-1.5 border-l-2 border-border pl-3">
                          <p className="text-xs text-text-muted">↳ {r.author_name ?? "-"}</p>
                          <p className="whitespace-pre-wrap">{r.content}</p>
                        </div>
                      ))}
                    </li>
                  ))}
              </ul>
            </div>
          )}

          {/* 파일 관리: 공유한 버전·항목만 */}
          <div className={card} aria-label="프로젝트 파일 관리">
            <h3 className="mb-3 text-sm font-bold">프로젝트 파일 관리</h3>
            {p.releases.length === 0 ? (
              <p className="text-sm text-text-muted">공유받은 파일이 없습니다.</p>
            ) : (
              <div className="grid gap-4 md:grid-cols-[170px_170px_minmax(0,1fr)]">
                <div className="min-w-0 md:border-r md:border-border md:pr-4">
                  <b className="mb-2 block text-sm">히스토리</b>
                  <div className="grid gap-2">
                    {p.releases.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        aria-pressed={r.id === rel?.id}
                        onClick={() => {
                          setRelId(r.id);
                          setCat(r.categories[0] ?? null);
                        }}
                        className={item(r.id === rel?.id)}
                      >
                        <span className="h-3 w-3 shrink-0 rounded-full border-2 border-text-muted" aria-hidden />
                        <b className="min-w-0 flex-1 truncate">{r.version}</b>
                        <span className="shrink-0 text-[11px] font-normal tabular-nums text-text-muted">{r.release_date.replace(/-/g, "/")}</span>
                      </button>
                    ))}
                  </div>
                </div>
                {rel && (
                  <div className="min-w-0 md:border-r md:border-border md:pr-4">
                    <b className="mb-2 block truncate text-sm">{rel.version}</b>
                    <div className="grid gap-2">
                      {RELEASE_CATEGORIES.filter((c) => rel.categories.includes(c.key)).map((c) => (
                        <button key={c.key} type="button" aria-pressed={cat === c.key} onClick={() => setCat(c.key)} className={`${item(cat === c.key)} justify-between`}>
                          {c.label}
                          <span className="text-xs font-normal text-text-muted">{rel.files.filter((f) => f.category === c.key).length || ""}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="min-w-0">
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <b className="text-sm">{RELEASE_CATEGORIES.find((c) => c.key === cat)?.label ?? ""}</b>
                    <span className="text-xs text-text-muted">· {rel?.version}</span>
                    <span className="ml-auto text-xs text-text-muted">
                      읽기·다운로드{cat === "bom" && p.bom_qty_write ? <b className="text-primary"> · 수량 수정</b> : ""}
                    </span>
                  </div>
                  <div className="grid gap-2">
                    {files.map((f) => (
                      <button key={f.id} type="button" onClick={() => void download(f.id, f.filename)} className="flex min-w-0 items-center gap-2 rounded-xl border border-border bg-bg px-3 py-[9px] text-left text-[13px] hover:border-primary">
                        <Download size={14} className="shrink-0 text-text-muted" aria-hidden />
                        {f.group && <span className="shrink-0 rounded bg-surface px-1.5 text-[11px] text-text-muted">{f.group}</span>}
                        <span className="min-w-0 break-all">{f.filename}</span>
                        <span className="ml-auto shrink-0 text-xs text-text-muted">{formatBytes(f.file_size)}</span>
                      </button>
                    ))}
                    {files.length === 0 && <p className="text-xs text-text-muted">올린 파일이 없습니다.</p>}
                  </div>

                  {cat === "bom" && bom !== null && (
                    <div className="mt-4">
                      <b className="mb-2 block text-sm">BOM 자재 목록</b>
                      <div className="overflow-x-auto rounded-xl border border-border">
                        <table className="w-full min-w-[420px] text-sm">
                          <thead className="text-xs text-text-muted">
                            <tr className="border-b border-border">
                              <th className="px-3 py-2 text-left font-medium">코드</th>
                              <th className="px-3 py-2 text-left font-medium">자재</th>
                              <th className="px-3 py-2 text-left font-medium">비고</th>
                              <th className="px-3 py-2 text-right font-medium">수량(1개당)</th>
                            </tr>
                          </thead>
                          <tbody>
                            {bom.map((l) => (
                              <tr key={l.id} className="border-b border-border last:border-0">
                                <td className="px-3 py-2 text-text-muted">{l.code ?? "-"}</td>
                                <td className="px-3 py-2">{l.item_name}</td>
                                <td className="px-3 py-2 text-text-muted">{l.note ?? ""}</td>
                                <td className="px-3 py-2 text-right tabular-nums">
                                  {p.bom_qty_write ? (
                                    <input
                                      key={`${l.id}-${l.quantity}`}
                                      type="number"
                                      min={1}
                                      defaultValue={l.quantity}
                                      aria-label={`${l.item_name} 수량`}
                                      onBlur={(e) => void saveQty(l, e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter") e.currentTarget.blur();
                                      }}
                                      className="w-24 rounded-md border border-primary bg-tile-blue px-2 py-1 text-right outline-none"
                                    />
                                  ) : (
                                    l.quantity
                                  )}
                                </td>
                              </tr>
                            ))}
                            {bom.length === 0 && (
                              <tr>
                                <td colSpan={4} className="px-3 py-3 text-center text-xs text-text-muted">
                                  등록된 자재가 없습니다.
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                      {p.bom_qty_write && <p className="mt-1.5 text-xs text-text-muted">파란 칸(수량)만 고칠 수 있습니다. 칸을 벗어나거나 Enter 를 누르면 저장됩니다.</p>}
                      {bomMsg && <p className="mt-1 text-xs text-primary">{bomMsg}</p>}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </PartnerLayout>
  );
}
