import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiGet } from "../../lib/api";
import { logDebug, logError } from "../../lib/logger";
import { PROJECT_STATUS_LABELS, PROJECT_STATUS_STYLES } from "../projects/types";
import { PartnerLayout } from "./PartnerLayout";
import type { PartnerProject } from "./types";

/** 협력업체: 우리 회사가 이 업체에 공유한 프로젝트 목록 */
export function PartnerProjectsPage() {
  const [rows, setRows] = useState<PartnerProject[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    logDebug("PartnerProjects", "공유 프로젝트 목록 조회 시작");
    apiGet<PartnerProject[]>("/api/partner/projects")
      .then((r) => {
        logDebug("PartnerProjects", `공유 프로젝트 목록 조회 성공: ${r.length}건`);
        setRows(r);
      })
      .catch((err) => {
        logError("PartnerProjects", "공유 프로젝트 목록 조회 실패", err);
        setError("목록을 불러오지 못했습니다.");
      });
  }, []);

  return (
    <PartnerLayout title="프로젝트관리">
      {error && <p className="text-sm text-danger">{error}</p>}
      {rows === null && !error && <p className="text-sm text-text-muted">불러오는 중...</p>}
      {rows !== null && rows.length === 0 && (
        <div className="rounded-2xl border border-border bg-surface p-8 text-center text-sm text-text-muted">공유받은 프로젝트가 없습니다.</div>
      )}
      <div className="grid gap-3">
        {rows?.map((p) => (
          <Link key={p.id} to={`/partner/projects/${p.id}`} className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-surface p-5 hover:border-primary">
            <div className="min-w-0 flex-1">
              <p className="break-words font-semibold">{p.name}</p>
              <p className="mt-0.5 text-sm text-text-muted">거래처: {p.client_name}</p>
            </div>
            <span className="text-sm tabular-nums text-text-muted">
              {p.start_date ?? "-"} ~ {p.end_date ?? "-"}
            </span>
            <span className="w-14 text-right text-sm font-semibold tabular-nums">{p.progress_percent}%</span>
            <span className={`rounded-full px-3 py-1 text-xs font-medium ${PROJECT_STATUS_STYLES[p.status]}`}>{PROJECT_STATUS_LABELS[p.status]}</span>
          </Link>
        ))}
      </div>
    </PartnerLayout>
  );
}
