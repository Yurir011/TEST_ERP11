import { Share2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useDialog } from "../../components/ui/dialog/useDialog";
import { DateField } from "../../components/ui/DateField";
import { useIsPartner } from "../../context/useAuth";
import { ApiError, apiDelete, apiGet, apiPost, apiPut, apiUploadForm, downloadFile } from "../../lib/api";
import { todayISO } from "../../lib/date";
import { logDebug, logError } from "../../lib/logger";
import { formatBytes } from "../gerber/types";
import { BomSheetPanel } from "./BomSheetPanel";
import { PartnerBomSheetPanel } from "./PartnerBomSheetPanel";
import type { ShareControl } from "./partnerShare";

export type ReleaseCategory = "bom" | "gerber" | "pnp" | "kicad" | "step" | "firmware" | "gui";
export const RELEASE_CATEGORIES: { key: ReleaseCategory; label: string; grouped: boolean }[] = [
  { key: "bom", label: "BOM", grouped: false },
  { key: "gerber", label: "Gerber", grouped: false },
  { key: "pnp", label: "Pick Place", grouped: false },
  { key: "kicad", label: "KiCad", grouped: false },
  { key: "step", label: "STEP", grouped: false },
  { key: "firmware", label: "Firmware", grouped: true },
  { key: "gui", label: "GUI", grouped: true },
];

export interface ReleaseFile {
  id: number;
  category: ReleaseCategory;
  group: "bin" | "src" | null;
  filename: string;
  file_size: number;
  created_at: string;
}
export interface Release {
  id: number;
  project_id: number;
  version: string;
  release_date: string; // YYYY-MM-DD
  files: ReleaseFile[];
  /** 협력업체에 공유한 항목 (협력업체 화면에서는 이 항목만 보인다) */
  partner_categories?: ReleaseCategory[];
}

const fmtDate = (iso: string) => iso.replace(/-/g, "/");
const iconBtn = "h-7 min-w-8 rounded-md border border-border bg-surface px-1.5 text-sm hover:border-primary disabled:opacity-50";

/**
 * 프로젝트 파일 관리: 왼쪽 히스토리(파일 버전, 최신순) → 가운데 7개 항목(BOM·Gerber·Pick Place·KiCad·STEP·Firmware·GUI) → 오른쪽 파일.
 * [파일 등록](윗줄 버튼)으로 새 버전 이름을 적으면 히스토리에 올라가고, 항목마다 파일을 올린다. Firmware·GUI 는 bin / src 로 나뉜다.
 * 히스토리 아래 ➕ ➖ ✏️ 는 버전 추가·삭제·이름 고치기, 파일 목록 아래 ➕ ✏️ 🗑️ 는 파일 올리기·이름 바꾸기·지우기다.
 */
export function ProjectReleasePanel({
  projectId,
  formOpen,
  setFormOpen,
  onOpenBom,
  onOpenGerberViewer,
  share,
}: {
  projectId: number;
  formOpen: boolean;
  setFormOpen: (open: boolean) => void;
  onOpenBom: () => void;
  onOpenGerberViewer: () => void;
  /** 협력업체 공유: mode 일 때만 항목에 체크박스, 평소엔 공유한 항목에 초록 아이콘 */
  share?: ShareControl;
}) {
  const dialog = useDialog();
  const readOnly = useIsPartner(); // 협력업체: 공유 항목만 보고, 받기는 [받기]로 확인 후, BOM 엑셀은 화면으로 열어 수량만 고친다
  const base = `/api/projects/${projectId}/releases`;
  const [rows, setRows] = useState<Release[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [curId, setCurId] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false); // 화면을 열면 히스토리만 보이고, 버전을 누르면 항목·파일이 펼쳐진다
  const [cat, setCat] = useState<ReleaseCategory>("bom");
  const [group, setGroup] = useState<"bin" | "src">("bin"); // Firmware·GUI 에 올릴 때 고른 묶음
  const [delMode, setDelMode] = useState(false); // ➖ 를 누르면 파일마다 체크박스가 생겨 한꺼번에 지운다
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [version, setVersion] = useState("");
  const [date, setDate] = useState(todayISO());
  const [busy, setBusy] = useState(false);
  const [sheetFile, setSheetFile] = useState<ReleaseFile | null>(null); // 화면으로 보고 있는 BOM 엑셀
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    logDebug("ProjectRelease", `파일 버전 조회 시작: project_id=${projectId}`);
    return apiGet<Release[]>(`/api/projects/${projectId}/releases`)
      .then((r) => {
        logDebug("ProjectRelease", `파일 버전 조회 성공: ${r.length}건`);
        setRows(r);
        setError(null);
      })
      .catch((err) => {
        logError("ProjectRelease", "파일 버전 조회 실패", err);
        setError(err instanceof ApiError ? err.message : "파일 버전을 불러오지 못했습니다.");
      });
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setChecked(new Set());
  }, [curId, cat, delMode]);

  // [공유]를 누르면 체크할 수 있게 항목 칸을 펼친다
  const shareMode = share?.mode ?? false;
  useEffect(() => {
    if (shareMode) setExpanded(true);
  }, [shareMode]);

  const cur = rows?.find((r) => r.id === curId) ?? rows?.[0] ?? null;
  const visibleCats = readOnly ? RELEASE_CATEGORIES.filter((c) => cur?.partner_categories?.includes(c.key)) : RELEASE_CATEGORIES;
  // 협력업체 화면: 고른 항목이 이 버전에 공유되지 않았으면 공유된 첫 항목으로
  useEffect(() => {
    if (readOnly && visibleCats.length > 0 && !visibleCats.some((c) => c.key === cat)) setCat(visibleCats[0].key);
  }, [readOnly, visibleCats, cat]);
  const catInfo = RELEASE_CATEGORIES.find((c) => c.key === cat)!;
  const catFiles = (cur?.files ?? []).filter((f) => f.category === cat);

  function replaceRelease(updated: Release) {
    setRows((rs) => (rs ?? []).map((r) => (r.id === updated.id ? updated : r)));
  }

  function fail(label: string, err: unknown, fallback: string) {
    logError("ProjectRelease", label, err);
    dialog.notifyError(err instanceof ApiError ? err.message : fallback);
  }

  async function register() {
    const v = version.trim();
    if (!v) return;
    setBusy(true);
    try {
      logDebug("ProjectRelease", `파일 버전 등록 시도: ${v}`);
      const created = await apiPost<Release>(base, { version: v, release_date: date });
      await load();
      setCurId(created.id);
      setExpanded(true);
      setVersion("");
      setFormOpen(false);
    } catch (err) {
      fail("파일 버전 등록 실패", err, "파일 버전을 등록하지 못했습니다.");
    } finally {
      setBusy(false);
    }
  }

  async function removeRelease() {
    if (!cur) return;
    if (!(await dialog.confirm(`${cur.version} 과 올려 둔 파일 ${cur.files.length}개를 모두 삭제할까요? 되돌릴 수 없습니다.`, { okLabel: "삭제", danger: true }))) return;
    try {
      logDebug("ProjectRelease", `파일 버전 삭제 시도: id=${cur.id}`);
      await apiDelete(`${base}/${cur.id}`);
      setCurId(null);
      setExpanded(false);
      await load();
    } catch (err) {
      fail("파일 버전 삭제 실패", err, "삭제하지 못했습니다.");
    }
  }

  async function editRelease() {
    if (!cur) return;
    const v = await dialog.prompt(`'${cur.version}' 의 새 버전 이름을 입력해 주세요.`, { okLabel: "저장", placeholder: cur.version });
    if (!v || !v.trim() || v.trim() === cur.version) return;
    try {
      replaceRelease(await apiPut<Release>(`${base}/${cur.id}`, { version: v.trim(), release_date: cur.release_date }));
    } catch (err) {
      fail("파일 버전 수정 실패", err, "수정하지 못했습니다.");
    }
  }

  async function upload(files: File[]) {
    if (!cur || files.length === 0) return;
    setBusy(true);
    try {
      logDebug("ProjectRelease", `파일 올리기 시도: release=${cur.id}, category=${cat}, files=${files.length}`);
      const form = new FormData();
      form.append("category", cat);
      if (catInfo.grouped) form.append("group", group);
      files.forEach((f) => form.append("files", f));
      replaceRelease(await apiUploadForm<Release>(`${base}/${cur.id}/files`, form));
    } catch (err) {
      fail("파일 올리기 실패", err, "파일을 올리지 못했습니다.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  async function renameFile(f: ReleaseFile) {
    if (!cur) return;
    const name = await dialog.prompt("새 파일 이름을 입력해 주세요.", { okLabel: "저장", placeholder: f.filename });
    if (!name || !name.trim() || name.trim() === f.filename) return;
    try {
      replaceRelease(await apiPut<Release>(`${base}/${cur.id}/files/${f.id}`, { filename: name.trim() }));
    } catch (err) {
      fail("파일 이름 변경 실패", err, "이름을 바꾸지 못했습니다.");
    }
  }

  async function removeChecked() {
    if (!cur || checked.size === 0) return;
    const ids = [...checked];
    if (!(await dialog.confirm(`선택한 파일 ${ids.length}개를 삭제할까요? 되돌릴 수 없습니다.`, { okLabel: "삭제", danger: true }))) return;
    setBusy(true);
    try {
      logDebug("ProjectRelease", `파일 일괄 삭제 시도: release=${cur.id}, files=${ids.length}`);
      let last: Release | null = null;
      for (const id of ids) last = await apiDelete<Release>(`${base}/${cur.id}/files/${id}`);
      if (last) replaceRelease(last);
      setChecked(new Set());
      setDelMode(false);
    } catch (err) {
      fail("파일 삭제 실패", err, "삭제하지 못했습니다.");
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function download(f: ReleaseFile) {
    if (!cur) return;
    if (f.category === "bom" && /\.xls[xm]$/i.test(f.filename)) {
      logDebug("ProjectRelease", `BOM 엑셀 화면으로 보기: id=${f.id}`);
      setSheetFile(f);
      return;
    }
    try {
      await downloadFile(`${base}/${cur.id}/files/${f.id}/file`, f.filename);
    } catch (err) {
      fail("파일 받기 실패", err, "파일을 받지 못했습니다.");
    }
  }

  /** 협력업체 화면의 [받기]: 받을지 한 번 묻고 받는다 */
  async function confirmDownload(f: ReleaseFile) {
    if (!cur) return;
    if (!(await dialog.confirm(`"${f.filename}" 파일을 받을까요?`, { okLabel: "받기" }))) return;
    logDebug("ProjectRelease", `파일 받기(확인 후): id=${f.id}`);
    try {
      await downloadFile(`${base}/${cur.id}/files/${f.id}/file`, f.filename);
    } catch (err) {
      fail("파일 받기 실패", err, "파일을 받지 못했습니다.");
    }
  }

  function fileRow(f: ReleaseFile) {
    const isBomXlsx = f.category === "bom" && /\.xls[xm]$/i.test(f.filename);
    if (readOnly) {
      return (
        <div key={f.id} className="flex min-w-0 items-center gap-2 rounded-xl border border-border bg-bg px-3 py-[9px] text-[13px]">
          <span aria-hidden>📄</span>
          {isBomXlsx ? (
            <button type="button" onClick={() => setSheetFile(f)} title="눌러서 화면으로 보기" className="min-w-0 break-all text-left hover:text-primary hover:underline">
              {f.filename}
            </button>
          ) : (
            <span className="min-w-0 break-all">{f.filename}</span>
          )}
          <span className="ml-auto shrink-0 text-xs text-text-muted">{formatBytes(f.file_size)}</span>
          <button type="button" onClick={() => void confirmDownload(f)} aria-label={`${f.filename} 받기`} className="shrink-0 rounded-md border border-border bg-surface px-2 py-0.5 text-xs hover:border-primary">
            받기
          </button>
        </div>
      );
    }
    return (
      <div key={f.id} className="flex min-w-0 items-center gap-2 rounded-xl border border-border bg-bg px-3 py-[9px] text-[13px]">
        {delMode ? (
          <input
            type="checkbox"
            aria-label={`${f.filename} 선택`}
            checked={checked.has(f.id)}
            onChange={(e) =>
              setChecked((c) => {
                const n = new Set(c);
                if (e.target.checked) n.add(f.id);
                else n.delete(f.id);
                return n;
              })
            }
            className="h-4 w-4 shrink-0 accent-primary"
          />
        ) : (
          <span aria-hidden>📄</span>
        )}
        <button type="button" onClick={() => void download(f)} title={f.category === "bom" && /\.xls[xm]$/i.test(f.filename) ? "눌러서 화면으로 보기" : "눌러서 받기"} className="min-w-0 break-all text-left hover:text-primary hover:underline">
          {f.filename}
        </button>
        <button type="button" onClick={() => void renameFile(f)} title="파일 이름 바꾸기" aria-label={`${f.filename} 이름 바꾸기`} className="shrink-0 rounded px-1 text-xs hover:bg-surface">
          ✏️
        </button>
        <span className="ml-auto shrink-0 text-xs text-text-muted">{formatBytes(f.file_size)}</span>
      </div>
    );
  }

  return (
    <div className={`${readOnly ? "" : "border-t border-border"} px-4 py-4 ${shareMode ? "bg-tile-blue/40 ring-2 ring-inset ring-primary/40" : ""}`} aria-label="프로젝트 파일 관리">
      {formOpen && (
        <form
          className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-border p-3"
          onSubmit={(e) => {
            e.preventDefault();
            void register();
          }}
        >
          <label htmlFor="release-version" className="text-sm text-text-muted">
            파일 버전
          </label>
          <input
            id="release-version"
            autoFocus
            value={version}
            onChange={(e) => setVersion(e.target.value)}
            placeholder="예: V.1.20.000"
            maxLength={30}
            className="w-72 max-w-full min-w-0 rounded-lg border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-primary"
          />
          <DateField aria-label="버전 날짜" value={date} max="2999-12-31" onChange={(v) => v && setDate(v)} className="rounded-lg border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-primary" />
          <button type="submit" disabled={busy || !version.trim()} className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-white hover:bg-primary-hover disabled:opacity-50">
            등록
          </button>
          <button type="button" onClick={() => setFormOpen(false)} className="rounded-lg border border-border px-3 py-2 text-sm hover:bg-bg">
            취소
          </button>
        </form>
      )}
      {error && <p className="mb-2 text-sm text-danger">{error}</p>}
      {rows === null && !error && <p className="py-4 text-center text-sm text-text-muted">불러오는 중...</p>}

      {rows !== null && (
        <div className={rows.length === 0 ? "flex flex-wrap items-center gap-3.5" : expanded ? "grid gap-4 md:min-h-[380px] md:grid-cols-[200px_180px_minmax(0,1fr)]" : "grid gap-4 md:grid-cols-[200px]"}>
          {/* 히스토리 (파일이 없으면 한 줄로 축소) */}
          <div className={rows.length === 0 ? "flex min-w-0 flex-1 flex-wrap items-center gap-3.5" : `flex min-w-0 flex-col md:border-r md:pr-4 ${expanded ? "md:border-border" : "md:border-transparent"}`}>
            <b className={rows.length === 0 ? "text-sm" : "mb-2 block text-sm"}>히스토리</b>
            {rows.length === 0 && <p className="min-w-40 flex-1 text-sm text-text-muted">{readOnly ? "공유받은 파일이 없습니다." : "등록된 파일이 없습니다. [파일 등록]으로 첫 버전을 만들어 주세요."}</p>}
            {rows.map((r) => (
              <div key={r.id} className="mb-2">
                <button
                  type="button"
                  aria-pressed={cur?.id === r.id}
                  aria-expanded={expanded && cur?.id === r.id}
                  title={expanded && cur?.id === r.id ? "눌러서 접기" : "눌러서 파일 보기"}
                  onClick={() => {
                    // 열려 있는 버전을 다시 누르면 접고, 다른 버전이나 접힌 상태에서 누르면 그 버전을 연다
                    if (expanded && cur?.id === r.id) setExpanded(false);
                    else {
                      setCurId(r.id);
                      setExpanded(true);
                    }
                  }}
                  className={`flex w-full items-center gap-2 rounded-xl border px-3 py-[9px] text-left text-[13px] ${cur?.id === r.id ? "border-primary bg-tile-blue font-bold" : "border-border bg-bg hover:border-primary"}`}
                >
                  <span className="h-3 w-3 shrink-0 rounded-full border-2 border-text-muted" aria-hidden />
                  <b className="min-w-0 flex-1 truncate">{r.version}</b>
                  <span className="shrink-0 text-[11px] font-normal text-text-muted tabular-nums">{fmtDate(r.release_date)}</span>
                </button>
              </div>
            ))}
            <div className={readOnly ? "hidden" : rows.length === 0 ? "flex flex-wrap gap-1.5" : "mt-8 flex flex-wrap gap-1.5"}>
              <button type="button" title="버전 추가" aria-label="버전 추가" onClick={() => setFormOpen(true)} className={iconBtn}>
                ➕
              </button>
              <button type="button" title="선택한 버전 삭제" aria-label="선택한 버전 삭제" onClick={() => void removeRelease()} disabled={!cur} className={iconBtn}>
                ➖
              </button>
              <button type="button" title="선택한 버전 이름 고치기" aria-label="선택한 버전 이름 고치기" onClick={() => void editRelease()} disabled={!cur} className={iconBtn}>
                ✏️ <small>Edit</small>
              </button>
            </div>
          </div>

          {/* 7개 항목 */}
          {expanded && cur && (
            <div className="min-w-0 md:border-r md:border-border md:pr-4">
              <div className="mb-2 flex items-center gap-2">
                <b className="min-w-0 truncate text-sm">{cur.version}</b>
                {shareMode && <span className="ml-auto shrink-0 text-xs text-primary">공유할 항목 체크</span>}
              </div>
              <div className="grid gap-2">
                {visibleCats.map((c) => {
                  const shared = share?.isShared(cur.id, c.key) ?? false;
                  return (
                    <div
                      key={c.key}
                      className={`flex items-center gap-2 rounded-xl border text-[13px] ${cat === c.key ? "border-primary bg-tile-blue font-bold" : "border-border bg-bg hover:border-primary"} ${shareMode ? "pl-3" : ""}`}
                    >
                      {shareMode && (
                        <input
                          type="checkbox"
                          checked={shared}
                          onChange={() => share?.toggle(cur.id, c.key)}
                          aria-label={`${cur.version} ${c.label} 공유`}
                          className="h-4 w-4 shrink-0 accent-primary"
                        />
                      )}
                      <button
                        type="button"
                        aria-pressed={cat === c.key}
                        onClick={() => setCat(c.key)}
                        className={`flex min-w-0 flex-1 items-center gap-2 py-[9px] pr-3 text-left ${shareMode ? "" : "pl-3"}`}
                      >
                        <span className="min-w-0 flex-1 truncate">{c.label}</span>
                        {!shareMode && shared && share?.active && <Share2 size={13} className="shrink-0 text-success" aria-label="협력업체에 공유 중" />}
                        <span className="text-xs font-normal text-text-muted">{cur.files.filter((f) => f.category === c.key).length || ""}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 파일 */}
          {expanded && cur && (
            <div className="min-w-0">
              <div className="flex min-h-5 flex-wrap items-center gap-2">
                <b className="text-sm">{catInfo.label}</b>
                <span className="text-xs text-text-muted">· {cur.version}</span>
                {cat === "bom" && (!readOnly || catFiles.some((f) => /\.xls[xm]$/i.test(f.filename))) && (
                  <button
                    type="button"
                    onClick={() => {
                      // 올려 둔 BOM 엑셀이 있으면 그 표를 화면으로 열고(가장 나중에 올린 것), 없으면 프로젝트 BOM 줄 목록을 연다
                      const xlsx = [...catFiles].reverse().find((f) => /\.xls[xm]$/i.test(f.filename));
                      logDebug("ProjectRelease", `BOM 표 열기: ${xlsx ? `엑셀 id=${xlsx.id}` : "BOM 줄 목록"}`);
                      if (xlsx) setSheetFile(xlsx);
                      else onOpenBom();
                    }}
                    className="-my-1 ml-auto rounded-lg border border-border bg-bg px-2.5 py-1 text-xs font-medium hover:border-primary"
                  >
                    BOM 표 열기
                  </button>
                )}
                {cat === "gerber" && !readOnly && (
                  <button type="button" onClick={onOpenGerberViewer} className="-my-1 ml-auto rounded-lg border border-border bg-bg px-2.5 py-1 text-xs font-medium hover:border-primary">
                    Gerber Viewer
                  </button>
                )}
              </div>
              <div className="mt-2 grid gap-2">
                {catInfo.grouped ? (
                  (["bin", "src"] as const).map((g) => (
                    <div key={g}>
                      <p className="mb-1 mt-1 text-xs font-semibold text-text-muted">{g}</p>
                      <div className="grid gap-2">
                        {catFiles.filter((f) => f.group === g).map(fileRow)}
                        {catFiles.filter((f) => f.group === g).length === 0 && <p className="text-xs text-text-muted">파일 없음</p>}
                      </div>
                    </div>
                  ))
                ) : (
                  <>
                    {catFiles.map(fileRow)}
                    {catFiles.length === 0 && <p className="text-xs text-text-muted">{readOnly ? "올린 파일이 없습니다." : "올린 파일이 없습니다. 아래 ➕ 로 올려 주세요."}</p>}
                  </>
                )}
              </div>
              <div className={readOnly ? "hidden" : "mt-3 flex flex-wrap items-center gap-2"}>
                {catInfo.grouped && (
                  <div className="inline-flex overflow-hidden rounded-lg border border-border text-xs" role="group" aria-label="올릴 묶음">
                    {(["bin", "src"] as const).map((g) => (
                      <button key={g} type="button" aria-pressed={group === g} onClick={() => setGroup(g)} className={`px-2.5 py-2 ${group === g ? "bg-tile-blue font-bold" : "bg-surface"}`}>
                        {g}
                      </button>
                    ))}
                  </div>
                )}
                <button type="button" title="파일 올리기" aria-label="파일 올리기" onClick={() => input.current?.click()} disabled={busy} className={iconBtn}>
                  ➕
                </button>
                <button type="button" title="삭제할 파일 고르기" aria-label="삭제할 파일 고르기" aria-pressed={delMode} onClick={() => setDelMode(!delMode)} className={`${iconBtn} ${delMode ? "border-primary bg-tile-blue" : ""}`}>
                  ➖
                </button>
                {delMode && (
                  <>
                    <label className="flex items-center gap-1.5 text-xs">
                      <input
                        type="checkbox"
                        aria-label="모두 선택"
                        checked={catFiles.length > 0 && checked.size === catFiles.length}
                        onChange={(e) => setChecked(e.target.checked ? new Set(catFiles.map((f) => f.id)) : new Set())}
                        className="h-4 w-4 accent-primary"
                      />
                      모두 선택
                    </label>
                    <button type="button" onClick={() => void removeChecked()} disabled={busy || checked.size === 0} className="rounded-md border border-border px-2 py-1 text-xs font-semibold text-danger hover:border-danger disabled:opacity-50">
                      선택 삭제 ({checked.size})
                    </button>
                  </>
                )}
                {busy && <span className="text-xs text-text-muted">올리는 중...</span>}
              </div>
              <input
                ref={input}
                type="file"
                multiple
                className="hidden"
                aria-label="파일 선택"
                onChange={(e) => {
                  const files = [...(e.target.files ?? [])];
                  e.target.value = "";
                  void upload(files);
                }}
              />
            </div>
          )}
        </div>
      )}
      {sheetFile && cur && readOnly && <PartnerBomSheetPanel base={`${base}/${cur.id}`} fileId={sheetFile.id} filename={sheetFile.filename} onClose={() => setSheetFile(null)} />}
      {sheetFile && cur && !readOnly && <BomSheetPanel projectId={projectId} base={`${base}/${cur.id}`} fileId={sheetFile.id} filename={sheetFile.filename} onClose={() => setSheetFile(null)} />}
    </div>
  );
}
