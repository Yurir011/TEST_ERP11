import { BarChart3, FolderKanban, Plus, Search, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { MainLayout } from "../../components/layout/MainLayout";
import { DateField } from "../../components/ui/DateField";
import { useDialog } from "../../components/ui/dialog/useDialog";
import { useAuth, useIsPartner } from "../../context/useAuth";
import { ApiError, apiDelete, apiGet } from "../../lib/api";
import { isAdminRole } from "../../lib/auth";
import { logDebug, logError } from "../../lib/logger";
import { ProjectProgressSets, type ProgressOverviewItem } from "./ProjectProgressSets";
import { PROJECT_STATUS_LABELS, PROJECT_STATUS_STYLES, type Project, type ProjectStatus } from "./types";
import { todayISO } from "../../lib/date";
import { mergeRounds } from "./rounds";

function isOverdue(p: Project, today: string): boolean {
  return p.status === "in_progress" && !!p.end_date && p.end_date < today;
}

// 행 배경에 깔리는 진행 막대의 색 (상태별, 지연이면 빨강)
const FILL_COLOR: Record<ProjectStatus, string> = {
  estimate: "var(--color-tile-orange-fg)",
  in_progress: "var(--color-tile-blue-fg)",
  completed: "var(--color-tile-green-fg)",
  discarded: "var(--color-text-muted)",
};

const TABS: { key: ProjectStatus | "all"; label: string }[] = [
  { key: "all", label: "전체" },
  { key: "estimate", label: "견적" },
  { key: "in_progress", label: "진행" },
  { key: "completed", label: "완료" },
  { key: "discarded", label: "폐기" },
];

export function ProjectsPage() {
  const navigate = useNavigate();
  const dialog = useDialog();
  const { user } = useAuth();
  const canDelete = isAdminRole(user?.role); // 서버도 관리자만 삭제할 수 있다
  const isPartner = useIsPartner(); // 협력업체: 공유받은 프로젝트만, 납품 통계·새 프로젝트 없음
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [overview, setOverview] = useState<ProgressOverviewItem[] | null>(null);
  const [tab, setTab] = useState<ProjectStatus | "all">("all");
  const [query, setQuery] = useState("");
  // 기간 검색: 프로젝트 일정(시작일~종료일)과 하루라도 겹치는 프로젝트만 보여준다.
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [error, setError] = useState<string | null>(null);

  function loadProjects(status: ProjectStatus | "all", q: string) {
    logDebug("Projects", `목록 조회: status=${status}, q=${q}, 기간=${dateFrom || "-"}~${dateTo || "-"}`);
    const params = new URLSearchParams();
    if (status !== "all") params.set("status", status);
    if (q) params.set("q", q);
    if (dateFrom) params.set("date_from", dateFrom);
    if (dateTo) params.set("date_to", dateTo);
    const path = params.toString() ? `/api/projects?${params.toString()}` : "/api/projects";
    apiGet<Project[]>(path)
      // "전체" 탭에서는 폐기를 숨기고, 검색·기간 조건이 없으면 위에 이미 보이는 진행 중·견적 프로젝트도 숨긴다.
      .then((list) =>
        setProjects(
          status === "all" ? list.filter((p) => p.status !== "discarded" && (q || dateFrom || dateTo || (p.status !== "in_progress" && p.status !== "estimate"))) : list,
        ),
      )
      .catch((err) => {
        logError("Projects", "목록 조회 실패", err);
        setError("프로젝트 목록을 불러오지 못했습니다.");
      });
  }

  async function deleteProject(p: Project) {
    if (!(await dialog.confirm(`폐기한 프로젝트 "${p.name}"을(를) 완전히 삭제할까요?
올려 둔 거버·BOM 등 파일도 함께 지워지며 되돌릴 수 없습니다.`, { okLabel: "삭제", danger: true }))) return;
    try {
      logDebug("Projects", `폐기 프로젝트 삭제 시도: id=${p.id}`);
      await apiDelete(`/api/projects/${p.id}`);
      logDebug("Projects", `폐기 프로젝트 삭제 성공: id=${p.id}`);
      setProjects((list) => list?.filter((x) => x.id !== p.id) ?? null);
      dialog.notify("프로젝트를 삭제했습니다.");
    } catch (err) {
      logError("Projects", "폐기 프로젝트 삭제 실패", err);
      dialog.notifyError(err instanceof ApiError ? err.message : "삭제하지 못했습니다.");
    }
  }

  useEffect(() => {
    const timer = setTimeout(() => loadProjects(tab, query), 250);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, query, dateFrom, dateTo]);

  useEffect(() => {
    logDebug("Projects", "진행 중 프로젝트 현황(원그래프+단계 막대) 조회 시작");
    apiGet<ProgressOverviewItem[]>("/api/projects/progress-overview")
      .then((list) => {
        logDebug("Projects", `진행 중 프로젝트 현황 조회 성공: ${list.length}건`);
        setOverview(list);
      })
      .catch((err) => logError("Projects", "진행 중 프로젝트 현황 조회 실패", err));
  }, []);

  const today = todayISO();

  return (
    <MainLayout
      title="프로젝트관리"
      description={isPartner ? "공유받은 프로젝트를 봅니다." : "프로젝트를 관리하고 견적서·거래명세서를 작성합니다."}
      actions={
        isPartner ? undefined : <div className="flex items-center gap-2">
          <Link
            to="/projects/delivery-stats"
            className="flex items-center gap-1.5 bg-surface border border-border hover:bg-bg text-sm font-medium px-4 py-2 rounded-lg transition-colors"
          >
            <BarChart3 size={16} />
            납품 통계
          </Link>
          <Link
            to="/projects/new"
            className="flex items-center gap-1.5 bg-primary hover:bg-primary-hover text-white text-sm font-medium px-4 py-2 rounded-lg transition-colors"
          >
            <Plus size={16} />
            새 프로젝트
          </Link>
        </div>
      }
    >
      <section className="mb-8">
        <h2 className="text-sm font-medium text-text-muted mb-3">
          진행 중·견적 {overview?.length ?? 0}건 <span className="font-normal">· 마감 임박순</span>
        </h2>
        {overview === null ? <p className="text-sm text-text-muted">불러오는 중...</p> : <ProjectProgressSets items={overview} />}
      </section>

      <div className="flex items-center justify-between gap-4 mb-5">
        <div className="flex gap-1 bg-surface border border-border rounded-lg p-1 w-fit shrink-0">
          {TABS.map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`px-4 py-1.5 rounded-md text-sm whitespace-nowrap transition-colors ${
                tab === t.key ? "bg-bg font-medium text-text shadow-sm" : "text-text-muted hover:text-text"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center justify-end gap-2 min-w-0">
          <div className="relative w-64 min-w-[140px] shrink">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="프로젝트명/거래처/메모로 검색"
              className="w-full rounded-lg border border-border pl-9 pr-3 py-2 text-sm outline-none focus:border-primary bg-surface"
            />
          </div>
          <label className="text-xs text-text-muted whitespace-nowrap shrink-0" title="프로젝트 일정과 하루라도 겹치는 프로젝트를 찾습니다">
            기간
          </label>
          <DateField
            aria-label="기간 시작일"
            value={dateFrom}
            max={dateTo || undefined}
            onChange={setDateFrom}
            className="text-sm border border-border rounded-lg px-2 py-1.5 outline-none focus:border-primary bg-surface shrink-0"
          />
          <span className="text-text-muted text-sm shrink-0">~</span>
          <DateField
            aria-label="기간 종료일"
            value={dateTo}
            min={dateFrom || undefined}
            onChange={setDateTo}
            className="text-sm border border-border rounded-lg px-2 py-1.5 outline-none focus:border-primary bg-surface shrink-0"
          />
          {(query || dateFrom || dateTo) && (
            <button
              onClick={() => {
                setQuery("");
                setDateFrom("");
                setDateTo("");
              }}
              title="검색 초기화"
              aria-label="검색 초기화"
              className="p-1.5 rounded-lg text-text-muted hover:text-text hover:bg-surface shrink-0"
            >
              <X size={15} />
            </button>
          )}
        </div>
      </div>
      {(dateFrom || dateTo) && (
        <p className="text-xs text-text-muted mb-4 -mt-3 text-right">
          일정(시작일~종료일)이 등록된 프로젝트 중 입력한 기간과 하루라도 겹치는 프로젝트만 표시됩니다.
        </p>
      )}

      {error && <p className="text-sm text-danger mb-4">{error}</p>}
      {projects === null && !error && <p className="text-sm text-text-muted">불러오는 중...</p>}

      {projects !== null && projects.length === 0 && (
        <div className="bg-surface border border-dashed border-border rounded-2xl p-10 text-center">
          <FolderKanban className="mx-auto mb-2 text-text-muted" size={24} />
          <p className="text-sm text-text-muted">{query || dateFrom || dateTo ? "검색 결과가 없습니다." : "해당하는 프로젝트가 없습니다."}</p>
        </div>
      )}

      {projects !== null && projects.length > 0 && (
        <div className="bg-surface border border-border rounded-2xl overflow-hidden">
          {mergeRounds(projects).map(({ project: p, rounds }) => {
            const overdue = isOverdue(p, today);
            const color = overdue ? "var(--color-danger)" : FILL_COLOR[p.status];
            return (
              <div
                key={p.id}
                onClick={() => navigate(`/projects/${p.id}`)}
                className="border-b border-border last:border-0 cursor-pointer hover:bg-bg/60"
              >
                <div className="flex items-center gap-4 px-[18px] py-3">
                  <div className={`min-w-0 flex-1 truncate text-sm font-semibold ${overdue ? "text-danger" : "text-text"}`} title={p.name}>
                    {p.name}
                    {rounds.length > 1 && (
                      <span className="ml-2 inline-flex items-center gap-1 align-middle" title={`${rounds.length}회차`}>
                        {rounds.map((r) => (
                          <span
                            key={r.id}
                            className={`inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] font-semibold ${
                              r.id === p.id ? "bg-primary text-white" : "bg-bg border border-border text-text-muted"
                            }`}
                          >
                            {r.round_no}
                          </span>
                        ))}
                      </span>
                    )}
                    {overdue && <span className="text-[11px] font-normal ml-1.5">· 지연</span>}
                  </div>
                  <span className="w-[140px] shrink-0 truncate text-[13px] text-text-muted" title={p.client_name}>
                    {p.client_name}
                  </span>
                  <b className="w-12 shrink-0 text-right text-sm tabular-nums" style={{ color }}>
                    {p.progress_percent}%
                  </b>
                  <span className={`shrink-0 text-xs px-2.5 py-1 font-medium ${PROJECT_STATUS_STYLES[p.status]}`}>
                    {PROJECT_STATUS_LABELS[p.status]}
                  </span>
                  {tab === "discarded" && p.status === "discarded" && canDelete && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void deleteProject(p);
                      }}
                      aria-label={`${p.name} 삭제`}
                      title="삭제"
                      className="shrink-0 rounded-lg border border-border p-2 text-text-muted hover:bg-bg hover:text-danger"
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </MainLayout>
  );
}
