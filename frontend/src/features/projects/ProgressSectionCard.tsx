import { ChevronDown, ChevronUp, ListChecks, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { DateTextInput } from "../../components/ui/DateTextInput";
import { useIsPartner } from "../../context/useAuth";
import { apiDelete, apiGet, apiPost, apiPut } from "../../lib/api";
import { logDebug, logError } from "../../lib/logger";
import { PercentPickerPopover } from "./PercentPickerPopover";
import { DeliveryDialog, deliveryLabel, deliveryState, isDeliveryStage } from "./DeliveryDialog";
import { PROGRESS_ROW_STYLES, stageColorIndex } from "./progressRowStyles";
import { MAX_PROGRESS_STAGES, type DeliveryList, type Project, type ProgressStage } from "./types";
import { diffDays, formatMonthDay, labelLayout, parseDate, stageDayRange, todayFraction } from "./timeline";

// 항목 이름 칸 + 간격 뒤부터 연필·삭제 버튼 앞까지가 날짜 그래프가 그려지는 영역이다 (주 눈금·오늘 선·바가 같은 영역을 기준으로 맞춘다).
const TRACK_RIGHT = "60px";
// 바가 이 비율보다 좁으면 진행율 글자를 오른쪽 정렬 대신 가운데에 둔다
const MIN_INSIDE_LABEL_WIDTH = 0.09;
import { useDialog } from "../../components/ui/dialog/useDialog";

// "진행상황" — 주차 그리드에 정렬된 구간 바(무채색 트랙 + 진행율만큼 컬러 채움). 클릭으로 진행율 기록, 연필로 기간 수정.
export function ProgressSectionCard({
  project,
  onStagesChange,
}: {
  project: Project;
  onStagesChange: (stages: ProgressStage[]) => void;
}) {
  const { confirm } = useDialog();
  const readOnly = useIsPartner(); // 협력업체: 바·기간을 보기만 한다 (진행율 기록·기간 수정·이동·삭제·추가 없음)
  const [stages, setStagesState] = useState<ProgressStage[] | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [openPickerId, setOpenPickerId] = useState<number | null>(null);
  // "납품" 항목: 진행률 대신 완료/미완료로 보이고, 제목·막대를 누르면 납품 팝업이 열린다
  const [deliveryStageId, setDeliveryStageId] = useState<number | null>(null);
  const [deliveries, setDeliveries] = useState<DeliveryList | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);

  function loadStages() {
    apiGet<ProgressStage[]>(`/api/projects/${project.id}/progress-stages`)
      .then((data) => {
        setStagesState(data);
        onStagesChange(data);
      })
      .catch((err) => logError("ProjectProgress", "진행 상황 목록 조회 실패", err));
  }

  useEffect(() => {
    loadStages();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);

  const hasDeliveryStage = (stages ?? []).some(isDeliveryStage);
  function loadDeliveries() {
    apiGet<DeliveryList>(`/api/projects/${project.id}/deliveries`)
      .then(setDeliveries)
      .catch((err) => logError("ProjectProgress", "납품 내역 조회 실패", err));
  }
  useEffect(() => {
    if (hasDeliveryStage) loadDeliveries();
    else setDeliveries(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, hasDeliveryStage]);

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!name.trim()) return;
    logDebug("ProjectProgress", `진행 상황 단계 추가 시도: ${name}`);
    try {
      await apiPost(`/api/projects/${project.id}/progress-stages`, { name: name.trim() });
      setName("");
      loadStages();
    } catch (err) {
      logError("ProjectProgress", "진행 상황 단계 추가 실패", err);
      setError(err instanceof Error ? err.message : "추가 중 오류가 발생했습니다.");
    }
  }

  async function handleSetProgress(stage: ProgressStage, value: number) {
    logDebug("ProjectProgress", `진행 상황 단계 진행율 변경 시도: id=${stage.id}, value=${value}`);
    try {
      await apiPut(`/api/projects/${project.id}/progress-stages/${stage.id}/progress`, { progress_percent: value });
      loadStages();
    } catch (err) {
      logError("ProjectProgress", "진행 상황 단계 진행율 변경 실패", err);
    }
  }

  /** 항목 이름 바꾸기 (연필 패널의 이름 칸). 비었거나 그대로면 저장하지 않는다. */
  async function handleRename(stage: ProgressStage, value: string) {
    const next = value.trim();
    if (!next || next === stage.name) return;
    logDebug("ProjectProgress", `진행 상황 단계 이름 변경 시도: id=${stage.id}, name=${next}`);
    try {
      await apiPut(`/api/projects/${project.id}/progress-stages/${stage.id}/name`, { name: next });
      setError(null);
      loadStages();
    } catch (err) {
      logError("ProjectProgress", "진행 상황 단계 이름 변경 실패", err);
      setError(err instanceof Error ? err.message : "이름 변경 중 오류가 발생했습니다.");
    }
  }

  async function handleSetSchedule(stage: ProgressStage, field: "start_date" | "end_date", value: string) {
    const nextValue = value || null;
    logDebug(
      "ProjectProgress",
      `진행 상황 단계 일정 변경 시도: id=${stage.id}, field=${field}, value=${nextValue}`
    );
    try {
      await apiPut(`/api/projects/${project.id}/progress-stages/${stage.id}/schedule`, {
        start_date: field === "start_date" ? nextValue : stage.start_date,
        end_date: field === "end_date" ? nextValue : stage.end_date,
      });
      loadStages();
    } catch (err) {
      logError("ProjectProgress", "진행 상황 단계 일정 변경 실패", err);
      setError(err instanceof Error ? err.message : "일정 변경 중 오류가 발생했습니다.");
    }
  }

  /** 항목을 위(-1)나 아래(+1)로 한 칸 옮긴다. 화면은 바로 바꾸고, 저장에 실패하면 서버 순서로 되돌린다 */
  async function handleMove(index: number, step: -1 | 1) {
    if (!stages) return;
    const target = index + step;
    if (target < 0 || target >= stages.length) return;
    const next = [...stages];
    [next[index], next[target]] = [next[target], next[index]];
    logDebug("ProjectProgress", `진행 상황 항목 순서 변경 시도: id=${stages[index].id}, ${step < 0 ? "위로" : "아래로"}`);
    setStagesState(next);
    try {
      const saved = await apiPut<ProgressStage[]>(`/api/projects/${project.id}/progress-stages/reorder`, { ids: next.map((s) => s.id) });
      setStagesState(saved);
      onStagesChange(saved);
    } catch (err) {
      logError("ProjectProgress", "진행 상황 항목 순서 변경 실패", err);
      setError(err instanceof Error ? err.message : "순서를 바꾸지 못했습니다.");
      loadStages();
    }
  }

  async function handleDelete(stage: ProgressStage) {
    if (!(await confirm(`"${stage.name}" 항목을 삭제하시겠습니까?`, { okLabel: "삭제", danger: true }))) return;
    logDebug("ProjectProgress", `진행 상황 단계 삭제 시도: id=${stage.id}`);
    try {
      await apiDelete(`/api/projects/${project.id}/progress-stages/${stage.id}`);
      loadStages();
    } catch (err) {
      logError("ProjectProgress", "진행 상황 단계 삭제 실패", err);
    }
  }

  const count = stages?.length ?? 0;
  const atMax = count >= MAX_PROGRESS_STAGES;
  const hasSchedule = !!project.start_date && !!project.end_date;
  const totalWeeks = hasSchedule
    ? Math.max(1, Math.ceil((diffDays(parseDate(project.start_date!), parseDate(project.end_date!)) + 1) / 7))
    : 0;
  const weeks = hasSchedule ? Array.from({ length: totalWeeks }, (_, i) => i + 1) : [];
  const fraction = hasSchedule ? todayFraction(project.start_date!, totalWeeks) : null;
  const gridStyle = { gridTemplateColumns: `repeat(${totalWeeks}, minmax(0, 1fr))` };
  const label = labelLayout((stages ?? []).map((s) => s.name));
  const TRACK_LEFT = `calc(${label.widthPx}px + 0.5rem)`;
  const editingStage = stages?.find((s) => s.id === editingId) ?? null;
  // 색은 항목마다 정해져 있어 위아래로 옮겨도 항목을 따라간다 (만든 순서대로 색을 돌려 쓴다)
  const colorIndexOf = (id: number) => stageColorIndex(stages ?? [], id);

  return (
    <div className="bg-surface border border-border rounded-2xl p-6 mb-6">
      <h2 className="text-sm font-semibold mb-1">진행상황</h2>
      <p className={readOnly ? "hidden" : "text-xs text-text-muted mb-4"}>
        항목을 등록하고 기간을 정하면 실제 날짜 위치에 맞춰 바가 표시됩니다. 바를 클릭해 진행율을 기록하고, 연필 아이콘으로
        항목 이름과 기간을 바꿀 수 있습니다. (최대 {MAX_PROGRESS_STAGES}개)
      </p>

      {!hasSchedule && !readOnly && (
        <p className="text-xs text-text-muted mb-4">
          먼저 아래 '일정 · 진행율'에서 프로젝트 시작일·종료일을 등록하면 주차별 타임라인이 표시됩니다.
        </p>
      )}

      {stages === null && <p className="text-sm text-text-muted">불러오는 중...</p>}

      {stages !== null && stages.length === 0 && (
        <div className="bg-bg border border-dashed border-border rounded-xl p-6 text-center mb-4">
          <ListChecks className="mx-auto mb-2 text-text-muted" size={20} />
          <p className="text-xs text-text-muted">등록된 진행 단계가 없습니다.</p>
        </div>
      )}

      {stages !== null && stages.length > 0 && (
        <div className="relative mb-4">
          {hasSchedule && (
            <div className="absolute top-0 bottom-0 pointer-events-none" style={{ left: TRACK_LEFT, right: TRACK_RIGHT }}>
              {Array.from({ length: totalWeeks + 1 }, (_, i) => (
                <i key={i} className="absolute top-0 bottom-0 w-px bg-border/70" style={{ left: `${(i / totalWeeks) * 100}%` }} />
              ))}
              {fraction !== null && (
                <div className="absolute top-0 bottom-0 w-px bg-danger z-20" style={{ left: `${fraction * 100}%` }}>
                  <span className="absolute -top-4 -translate-x-1/2 text-[9px] text-danger font-medium whitespace-nowrap">
                    오늘
                  </span>
                </div>
              )}
            </div>
          )}

          {hasSchedule && (
            <div className="flex mb-1.5">
              <div style={{ width: TRACK_LEFT }} className="shrink-0" />
              <div className="flex-1 grid text-[10px] text-text-muted" style={gridStyle}>
                {weeks.map((w) => (
                  <div key={w} className="text-center">
                    {w}주
                  </div>
                ))}
              </div>
              <div style={{ width: TRACK_RIGHT }} className="shrink-0" />
            </div>
          )}

          <div className="space-y-2.5">
            {stages.map((stage, i) => {
              const style = PROGRESS_ROW_STYLES[colorIndexOf(stage.id)];
              const range = hasSchedule ? stageDayRange(stage, project.start_date!, totalWeeks) : null;
              const delivery = isDeliveryStage(stage);
              const dState = delivery ? deliveryState(stage, deliveries) : "none";
              const dLabel = delivery ? deliveryLabel(dState, deliveries) : null;
              // 납품 항목의 바: 진행률 대신 미완료(점선) / 납품 중(주황) / 완료(초록) 세 가지로만 칠한다
              const dBarClass =
                dState === "done"
                  ? "bg-success text-white border-success"
                  : dState === "partial"
                    ? "bg-tile-orange text-tile-orange-fg border-tile-orange-fg/40"
                    : "bg-transparent text-text-muted border-dashed border-text-muted/60";
              const dBarText = dState === "done" ? "완료" : dState === "partial" ? "납품 중" : "미완료";
              return (
                <div key={stage.id} className="flex items-center gap-2 group/stage">
                  <div
                    onClick={() => !readOnly && (delivery ? setDeliveryStageId(stage.id) : setEditingId(editingId === stage.id ? null : stage.id))}
                    title={delivery ? "클릭하여 납품 입력" : "클릭하여 기간 수정"}
                    style={{ width: label.widthPx, fontSize: label.fontPx }}
                    className={`shrink-0 pr-2 font-medium ${readOnly ? "" : "cursor-pointer hover:text-primary"} ${label.wrap ? "break-all leading-tight" : "whitespace-nowrap"}`}
                  >
                    {stage.name}
                  </div>

                  {hasSchedule ? (
                    <div className="flex-1 relative h-8">
                      {range && delivery ? (
                        <>
                          <div className="absolute inset-y-0" style={{ left: `${range.left * 100}%`, width: `${range.width * 100}%`, minWidth: 48 }}>
                            <button
                              type="button"
                              onClick={() => !readOnly && setDeliveryStageId(stage.id)}
                              title="클릭하여 납품 입력"
                              className={`absolute inset-0 rounded-full border text-[10px] font-semibold whitespace-nowrap ${dBarClass}`}
                            >
                              {dBarText}
                            </button>
                          </div>
                          <span
                            className="absolute top-1/2 -translate-y-1/2 text-[11px] text-text-muted whitespace-nowrap tabular-nums pointer-events-none"
                            style={
                              range.left + range.width > 0.62
                                ? { right: `${(1 - range.left) * 100}%`, marginRight: 6 }
                                : { left: `${(range.left + range.width) * 100}%`, marginLeft: 6 }
                            }
                          >
                            {dLabel ? <b className="text-text">{dLabel}</b> : `${formatMonthDay(stage.start_date!)} ~ ${formatMonthDay(stage.end_date!)} (${range.days}일)`}
                          </span>
                        </>
                      ) : range ? (
                        <>
                          <div
                            className="absolute inset-y-0"
                            style={{ left: `${range.left * 100}%`, width: `${range.width * 100}%`, minWidth: 14 }}
                          >
                            <div
                              onClick={() => !readOnly && setOpenPickerId(stage.id)}
                              className={`absolute inset-0 rounded-full bg-bg border border-border overflow-hidden ${readOnly ? "" : "cursor-pointer"}`}
                              title="클릭하여 진행율 기록"
                            >
                              <div
                                className={`absolute inset-y-0 left-0 rounded-full transition-all ${style.bar}`}
                                style={{ width: `${stage.progress_percent}%` }}
                              />
                            </div>
                            {/* 진행율은 바 안쪽에만 적는다. 바가 좁으면 가운데에 두어 글자가 바 밖으로 조금 넘쳐도 읽히게 한다 */}
                            <span
                              className={`absolute inset-0 flex items-center text-[10px] font-semibold text-text whitespace-nowrap pointer-events-none ${
                                range.width > MIN_INSIDE_LABEL_WIDTH ? "justify-end pr-2" : "justify-center"
                              }`}
                            >
                              {stage.progress_percent}%
                            </span>
                            {openPickerId === stage.id && (
                              <PercentPickerPopover
                                value={stage.progress_percent}
                                onSelect={(v) => handleSetProgress(stage, v)}
                                onClose={() => setOpenPickerId(null)}
                              />
                            )}
                          </div>
                          {/* 정확한 날짜를 바로 읽을 수 있게 기간과 일수를 바 옆에 적는다 (오른쪽 끝에 가까우면 왼쪽에) */}
                          <span
                            className="absolute top-1/2 -translate-y-1/2 text-[11px] text-text-muted whitespace-nowrap tabular-nums pointer-events-none"
                            style={
                              range.left + range.width > 0.62
                                ? { right: `${(1 - range.left) * 100}%`, marginRight: 6 }
                                : { left: `${(range.left + range.width) * 100}%`, marginLeft: 6 }
                            }
                          >
                            {formatMonthDay(stage.start_date!)} ~ {formatMonthDay(stage.end_date!)} ({range.days}일)
                          </span>
                        </>
                      ) : (
                        <div
                          onClick={() => !readOnly && setEditingId(editingId === stage.id ? null : stage.id)}
                          title="클릭하여 기간 수정"
                          className={`absolute inset-0 flex items-center ${readOnly ? "" : "cursor-pointer"}`}
                        >
                          <span className="text-[11px] text-text-muted hover:text-primary">기간을 설정해주세요</span>
                        </div>
                      )}
                    </div>
                  ) : delivery ? (
                    <div className="flex-1 relative h-6 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => !readOnly && setDeliveryStageId(stage.id)}
                        title="클릭하여 납품 입력"
                        className={`h-6 min-w-[5rem] flex-1 rounded-lg border text-[10px] font-semibold ${dBarClass}`}
                      >
                        {dBarText}
                      </button>
                      {dLabel && <span className="shrink-0 text-[11px] font-bold tabular-nums">{dLabel}</span>}
                    </div>
                  ) : (
                    <div className="flex-1 relative h-6">
                      <div
                        onClick={() => !readOnly && setOpenPickerId(stage.id)}
                        className={`absolute inset-0 rounded-lg bg-bg border border-border overflow-hidden ${readOnly ? "" : "cursor-pointer"}`}
                        title="클릭하여 진행율 기록"
                      >
                        <div
                          className={`absolute inset-y-0 left-0 rounded-lg transition-all ${style.bar}`}
                          style={{ width: `${stage.progress_percent}%` }}
                        />
                        <span className="relative z-10 h-full flex items-center justify-end pr-2 text-[10px] font-semibold text-text">
                          {stage.progress_percent}%
                        </span>
                      </div>
                      {openPickerId === stage.id && (
                        <PercentPickerPopover
                          value={stage.progress_percent}
                          onSelect={(v) => handleSetProgress(stage, v)}
                          onClose={() => setOpenPickerId(null)}
                        />
                      )}
                    </div>
                  )}

                  {!readOnly && (<>
                  <div className="shrink-0 flex flex-col -my-1">
                    <button
                      type="button"
                      onClick={() => void handleMove(i, -1)}
                      disabled={i === 0}
                      aria-label={`${stage.name} 위로 이동`}
                      title="위로"
                      className="text-text-muted hover:text-primary disabled:opacity-25 disabled:hover:text-text-muted"
                    >
                      <ChevronUp size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleMove(i, 1)}
                      disabled={i === stages.length - 1}
                      aria-label={`${stage.name} 아래로 이동`}
                      title="아래로"
                      className="text-text-muted hover:text-primary disabled:opacity-25 disabled:hover:text-text-muted"
                    >
                      <ChevronDown size={12} />
                    </button>
                  </div>
                  <button
                    onClick={() => setEditingId(editingId === stage.id ? null : stage.id)}
                    className="shrink-0 text-text-muted hover:text-primary"
                    title="기간 수정"
                  >
                    <Pencil size={12} />
                  </button>
                  <button
                    onClick={() => handleDelete(stage)}
                    className="shrink-0 text-text-muted hover:text-danger opacity-0 group-hover/stage:opacity-100"
                    title="삭제"
                  >
                    <Trash2 size={12} />
                  </button>
                  </>)}
                </div>
              );
            })}
          </div>

          {editingStage && (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs bg-bg border border-border rounded-lg px-3 py-2">
              <span className="text-text-muted shrink-0">이름</span>
              <input
                key={`${editingStage.id}-${editingStage.name}`}
                aria-label={`${editingStage.name} 이름`}
                defaultValue={editingStage.name}
                maxLength={50}
                onBlur={(e) => void handleRename(editingStage, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                className="w-32 rounded-lg border border-border bg-surface px-2 py-1 text-xs outline-none focus:border-primary"
              />
              <span className="text-text-muted shrink-0 ml-2">기간</span>
              <DateTextInput
                aria-label={`${editingStage.name} 시작일`}
                value={editingStage.start_date ?? ""}
                onCommit={(v) => void handleSetSchedule(editingStage, "start_date", v)}
              />
              <span className="text-text-muted">~</span>
              <DateTextInput
                aria-label={`${editingStage.name} 종료일`}
                value={editingStage.end_date ?? ""}
                onCommit={(v) => void handleSetSchedule(editingStage, "end_date", v)}
              />
              <button onClick={() => setEditingId(null)} className="ml-auto text-text-muted hover:text-text">
                닫기
              </button>
            </div>
          )}
        </div>
      )}

      {readOnly ? null : showAddForm ? (
        <form onSubmit={handleAdd} className="flex items-center gap-2">
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={atMax}
            maxLength={50}
            placeholder={atMax ? `최대 ${MAX_PROGRESS_STAGES}개까지 추가할 수 있습니다` : "진행 단계 이름 입력"}
            className="flex-1 rounded-lg border border-border px-3 py-2 text-sm outline-none focus:border-primary bg-bg disabled:opacity-50 disabled:cursor-not-allowed"
          />
          <button
            type="submit"
            disabled={atMax || !name.trim()}
            className="flex items-center gap-1 text-xs border border-border rounded-lg px-3 py-2 hover:bg-bg disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
          >
            <Plus size={14} />
            추가 ({count}/{MAX_PROGRESS_STAGES})
          </button>
          <button
            type="button"
            onClick={() => setShowAddForm(false)}
            className="text-xs text-text-muted hover:text-text shrink-0 px-1"
            title="닫기"
          >
            취소
          </button>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => setShowAddForm(true)}
          disabled={atMax}
          className="flex items-center gap-1 text-xs border border-dashed border-border rounded-lg px-3 py-2 text-text-muted hover:bg-bg hover:text-text disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <Plus size={14} />
          항목 추가 ({count}/{MAX_PROGRESS_STAGES})
        </button>
      )}

      {error && <p className="text-xs text-danger mt-2">{error}</p>}

      {deliveryStageId !== null && (stages ?? []).some((s) => s.id === deliveryStageId) && (
        <DeliveryDialog
          projectId={project.id}
          stage={(stages ?? []).find((s) => s.id === deliveryStageId)!}
          onClose={() => setDeliveryStageId(null)}
          onChanged={() => {
            loadStages();
            loadDeliveries();
          }}
        />
      )}
    </div>
  );
}
