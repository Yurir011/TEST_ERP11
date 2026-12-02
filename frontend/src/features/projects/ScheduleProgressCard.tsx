import { useEffect, useRef, useState } from "react";
import { DateField } from "../../components/ui/DateField";
import { useIsPartner } from "../../context/useAuth";
import { ApiError, apiPut } from "../../lib/api";
import { logDebug, logError } from "../../lib/logger";
import { PercentPickerPopover } from "./PercentPickerPopover";
import type { Project, ProgressStage } from "./types";
import { calcStageProgress, weekSummary } from "./timeline";

export function ScheduleProgressCard({
  project,
  stages,
  onUpdated,
}: {
  project: Project;
  stages: ProgressStage[];
  onUpdated: (p: Project) => void;
}) {
  const [startDate, setStartDate] = useState(project.start_date ?? "");
  const [endDate, setEndDate] = useState(project.end_date ?? "");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const lastSyncedStageProgress = useRef<number | null>(null);
  const readOnly = useIsPartner(); // 협력업체: 날짜·진행률을 보기만 한다

  async function handleSaveSchedule() {
    setError(null);
    if (startDate && endDate && startDate > endDate) {
      setError("종료일은 시작일보다 빠를 수 없습니다.");
      return;
    }
    setIsSaving(true);
    try {
      const updated = await apiPut<Project>(`/api/projects/${project.id}/schedule`, {
        start_date: startDate || null,
        end_date: endDate || null,
      });
      onUpdated(updated);
      logDebug("ProjectDetail", `일정 저장 완료: project_id=${project.id}`);
      setSavedNotice(true);
    } catch (err) {
      logError("ProjectDetail", "일정 저장 실패", err);
      setError(err instanceof ApiError ? err.message : "일정 저장 중 오류가 발생했습니다.");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleProgressChange(value: number) {
    logDebug("ProjectDetail", `진행율 변경 시도: project_id=${project.id}, value=${value}`);
    try {
      const updated = await apiPut<Project>(`/api/projects/${project.id}/progress`, { progress_percent: value });
      onUpdated(updated);
    } catch (err) {
      logError("ProjectDetail", "진행율 변경 실패", err);
    }
  }

  // "저장되었습니다" 팝업은 2초 뒤 저절로 사라진다.
  useEffect(() => {
    if (!savedNotice) return;
    const t = setTimeout(() => setSavedNotice(false), 2000);
    return () => clearTimeout(t);
  }, [savedNotice]);

  // 진행상황 항목 체크 결과가 바뀌면 종합 진행률을 자동으로 계산해 반영한다.
  useEffect(() => {
    if (readOnly) return;
    const stageProgress = calcStageProgress(stages);
    if (stageProgress === null) return;
    if (lastSyncedStageProgress.current === stageProgress) return;
    lastSyncedStageProgress.current = stageProgress;
    if (project.progress_percent !== stageProgress) {
      handleProgressChange(stageProgress);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stages]);

  return (
    <div className="bg-surface border border-border rounded-2xl p-6 mb-6">
      <h2 className="text-sm font-medium text-text-muted mb-3">일정 · 진행율</h2>
      <p className={readOnly ? "hidden" : "text-xs text-text-muted mb-3"}>
        시작일·종료일을 등록하면 대시보드의 '프로젝트 진행 현황' 차트에 표시됩니다.
      </p>
      {readOnly ? (
        <div className="grid grid-cols-2 gap-4 max-w-md text-sm">
          <div>
            <p className="text-xs text-text-muted mb-1.5">시작일</p>
            <p className="tabular-nums">{project.start_date ?? "-"}</p>
          </div>
          <div>
            <p className="text-xs text-text-muted mb-1.5">종료일</p>
            <p className="tabular-nums">{project.end_date ?? "-"}</p>
          </div>
        </div>
      ) : (
      <div className="grid grid-cols-2 gap-4 max-w-md">
        <div>
          <label className="block text-xs text-text-muted mb-1.5">시작일</label>
          <DateField
            block
            aria-label="시작일"
            value={startDate}
            onChange={setStartDate}
            className="rounded-lg border border-border px-3 py-2 text-sm outline-none focus:border-primary bg-bg"
          />
        </div>
        <div>
          <label className="block text-xs text-text-muted mb-1.5">종료일</label>
          <DateField
            block
            aria-label="종료일"
            value={endDate}
            onChange={setEndDate}
            className="rounded-lg border border-border px-3 py-2 text-sm outline-none focus:border-primary bg-bg"
          />
        </div>
      </div>
      )}
      {error && <p className="text-xs text-danger mt-2">{error}</p>}
      {!readOnly && (
      <button
        onClick={handleSaveSchedule}
        disabled={isSaving}
        className="mt-3 text-xs border border-border rounded-lg px-3 py-1.5 hover:bg-bg disabled:opacity-50"
      >
        {isSaving ? "저장 중..." : "일정 저장"}
      </button>
      )}
      {savedNotice && (
        <div
          role="status"
          className="fixed top-6 left-1/2 -translate-x-1/2 z-50 rounded-xl bg-text text-bg text-sm px-5 py-3 shadow-lg"
        >
          저장되었습니다.
        </div>
      )}

      <div className="mt-5">
        {/* 바가 너무 길면 시선이 흩어져서 이전 폭의 약 2/3로 줄였다 (제목·% 줄도 같은 폭) */}
        <div className="flex items-center justify-between mb-1.5 w-2/3 min-w-[240px]">
          <label className="text-xs text-text-muted">종합 진행률</label>
          <span className="text-xs tabular-nums">
            {weekSummary(project) && <span className="text-text-muted mr-2">{weekSummary(project)}</span>}
            <span className="font-bold text-progress-4-fg">{project.progress_percent}%</span>
          </span>
        </div>
        <div className="relative w-2/3 min-w-[240px]">
          <div
            onClick={() => !readOnly && setPickerOpen(true)}
            title={readOnly ? undefined : "클릭하여 진행율을 선택합니다 (진행상황 항목 비율로 자동 계산되기도 합니다)"}
            className={`h-6 rounded-lg bg-bg overflow-hidden ${readOnly ? "" : "cursor-pointer"}`}
          >
            <div
              className="h-full rounded-lg transition-all duration-300 bg-progress-4-fg"
              style={{ width: `${project.progress_percent}%` }}
            />
          </div>
          {pickerOpen && (
            <PercentPickerPopover
              value={project.progress_percent}
              onSelect={handleProgressChange}
              onClose={() => setPickerOpen(false)}
            />
          )}
        </div>
        <p className={readOnly ? "hidden" : "text-[11px] text-text-muted mt-1.5"}>
          진행상황 항목 체크 비율로 자동 계산되며, 바를 클릭해 직접 조정할 수도 있습니다.
        </p>
      </div>
    </div>
  );
}
