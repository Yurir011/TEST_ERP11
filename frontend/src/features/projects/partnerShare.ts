import { useCallback, useEffect, useState } from "react";
import { ApiError, apiGet, apiPut } from "../../lib/api";
import { logDebug, logError } from "../../lib/logger";
import type { ReleaseCategory } from "./ProjectReleasePanel";

/** 프로젝트 협력업체 공유 설정 (서버 /api/projects/{id}/partner-share 와 같은 모양) */
export interface ProjectShare {
  companies: string[];
  bom_qty_write: boolean;
  releases: { release_id: number; categories: ReleaseCategory[] }[];
}

/** 파일 관리(ProjectReleasePanel)에 넘기는 공유 상태: mode 일 때만 체크박스를 보이고, 평소엔 공유 항목에 아이콘만 */
export interface ShareControl {
  mode: boolean;
  /** 공유한 업체가 있을 때만 아이콘을 보인다 (업체 없이 체크만 한 항목은 아직 아무에게도 안 보임) */
  active: boolean;
  isShared: (releaseId: number, cat: ReleaseCategory) => boolean;
  toggle: (releaseId: number, cat: ReleaseCategory) => void;
}

export function toggleReleaseCategory(share: ProjectShare, releaseId: number, cat: ReleaseCategory): ProjectShare {
  const found = share.releases.find((r) => r.release_id === releaseId);
  const cats = found?.categories ?? [];
  const next = cats.includes(cat) ? cats.filter((c) => c !== cat) : [...cats, cat];
  const others = share.releases.filter((r) => r.release_id !== releaseId);
  return { ...share, releases: next.length ? [...others, { release_id: releaseId, categories: next }] : others };
}

export function isCategoryShared(share: ProjectShare | null, releaseId: number, cat: ReleaseCategory): boolean {
  return !!share?.releases.find((r) => r.release_id === releaseId)?.categories.includes(cat);
}

/** 프로젝트 상세의 [공유] 상태. [공유]를 누르면 draft 를 만들어 고치고, [완료]에 한 번에 저장한다. */
export function useProjectShare(projectId: number, enabled = true) {
  const [saved, setSaved] = useState<ProjectShare | null>(null);
  const [draft, setDraft] = useState<ProjectShare | null>(null);
  const [companies, setCompanies] = useState<string[]>([]); // 공유할 수 있는 업체명 (사용 중인 협력업체 계정의 업체)
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSaved(null);
    setDraft(null);
    setError(null);
    if (!enabled) return;
    logDebug("PartnerShare", `공유 설정 조회 시작: project_id=${projectId}`);
    apiGet<ProjectShare>(`/api/projects/${projectId}/partner-share`)
      .then((s) => {
        logDebug("PartnerShare", `공유 설정 조회 성공: 업체 ${s.companies.length}곳`);
        setSaved(s);
      })
      .catch((err) => logError("PartnerShare", "공유 설정 조회 실패", err));
  }, [projectId, enabled]);

  const open = useCallback(() => {
    setDraft(saved ? structuredClone(saved) : { companies: [], bom_qty_write: false, releases: [] });
    setError(null);
    logDebug("PartnerShare", "공유 설정 열기 → 업체명 목록 조회");
    apiGet<string[]>("/api/partner-accounts/companies")
      .then(setCompanies)
      .catch((err) => logError("PartnerShare", "업체명 목록 조회 실패", err));
  }, [saved]);

  const cancel = useCallback(() => {
    logDebug("PartnerShare", "공유 설정 취소");
    setDraft(null);
    setError(null);
  }, []);

  const save = useCallback(async () => {
    if (!draft) return;
    setBusy(true);
    setError(null);
    logDebug("PartnerShare", `공유 설정 저장 시도: project_id=${projectId}, 업체=${draft.companies.join(",")}`);
    try {
      const result = await apiPut<ProjectShare>(`/api/projects/${projectId}/partner-share`, draft);
      setSaved(result);
      setDraft(null);
      logDebug("PartnerShare", "공유 설정 저장 성공");
    } catch (err) {
      logError("PartnerShare", "공유 설정 저장 실패", err);
      setError(err instanceof ApiError ? err.message : "공유 설정을 저장하지 못했습니다.");
    } finally {
      setBusy(false);
    }
  }, [draft, projectId]);

  const cur = draft ?? saved;
  const control: ShareControl = {
    mode: draft !== null,
    active: (cur?.companies.length ?? 0) > 0,
    isShared: (rid, cat) => isCategoryShared(cur, rid, cat),
    toggle: (rid, cat) => setDraft((d) => (d ? toggleReleaseCategory(d, rid, cat) : d)),
  };

  return { saved, draft, setDraft, companies, busy, error, open, cancel, save, control };
}

export type ProjectShareState = ReturnType<typeof useProjectShare>;
