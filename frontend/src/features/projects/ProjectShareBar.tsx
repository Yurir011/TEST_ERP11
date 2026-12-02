import { Share2, X } from "lucide-react";
import { useState } from "react";
import type { ProjectShareState } from "./partnerShare";

/**
 * 프로젝트 상세 헤더의 [공유] 버튼 + 공유 중인 업체 칩.
 * [공유]를 누르면 이 자리에 파란 설정 칸이 펼쳐지고, 아래 파일 관리에 체크박스가 생긴다. [완료]를 눌러야 저장된다.
 */
export function ProjectShareBar({ share }: { share: ProjectShareState }) {
  const { saved, draft, setDraft, companies, busy, error, open, cancel, save } = share;
  const [pick, setPick] = useState("");

  if (!draft) {
    return (
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={open}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 text-sm font-medium hover:border-primary"
        >
          <Share2 size={15} aria-hidden />
          공유
        </button>
        {saved?.companies.map((c) => (
          <span key={c} className="rounded-full bg-tile-green px-2.5 py-0.5 text-xs font-medium text-tile-green-fg">
            {c}
          </span>
        ))}
      </div>
    );
  }

  const addable = companies.filter((c) => !draft.companies.includes(c));
  const selected = addable.includes(pick) ? pick : (addable[0] ?? "");
  const bomChecked = draft.releases.some((r) => r.categories.includes("bom"));

  return (
    <div className="mt-5 grid gap-2.5 rounded-xl border border-primary bg-tile-blue px-3.5 py-3" role="group" aria-label="협력업체 공유 설정">
      <div className="flex flex-wrap items-center gap-2">
        <b className="inline-flex items-center gap-1.5 text-sm">
          <Share2 size={15} aria-hidden />
          공유 설정 중
        </b>
        <span className="text-xs text-text-muted">아래 파일 관리에서 공유할 항목을 체크하세요</span>
        <div className="ml-auto flex gap-1.5">
          <button type="button" onClick={cancel} disabled={busy} className="rounded-lg border border-border bg-surface px-3 py-1.5 text-sm hover:border-primary disabled:opacity-50">
            취소
          </button>
          <button type="button" onClick={() => void save()} disabled={busy} className="rounded-lg bg-primary px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-hover disabled:opacity-50">
            {busy ? "저장 중..." : "완료"}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="share-company" className="text-xs text-text-muted">
          업체
        </label>
        <select
          id="share-company"
          value={selected}
          onChange={(e) => setPick(e.target.value)}
          disabled={addable.length === 0}
          className="rounded-lg border border-border bg-surface px-2 py-1 text-sm outline-none focus:border-primary"
        >
          {addable.length === 0 && <option value="">추가할 업체 없음</option>}
          {addable.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={!selected}
          onClick={() => setDraft({ ...draft, companies: [...draft.companies, selected] })}
          className="rounded-lg border border-border bg-surface px-2.5 py-1 text-sm hover:border-primary disabled:opacity-50"
        >
          추가
        </button>
        {draft.companies.map((c) => (
          <span key={c} className="inline-flex items-center gap-1 rounded-full bg-tile-green px-2.5 py-0.5 text-xs font-medium text-tile-green-fg">
            {c}
            <button type="button" aria-label={`${c} 공유 해제`} onClick={() => setDraft({ ...draft, companies: draft.companies.filter((x) => x !== c) })} className="hover:text-danger">
              <X size={12} />
            </button>
          </span>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
        <span>상세 내용은 읽기 전용 · 체크한 파일은 읽기·다운로드</span>
        {bomChecked && (
          <label className="ml-auto inline-flex items-center gap-1.5 text-text">
            <input type="checkbox" checked={draft.bom_qty_write} onChange={(e) => setDraft({ ...draft, bom_qty_write: e.target.checked })} className="h-4 w-4 accent-primary" />
            BOM <b className="text-primary">수량 수정</b> 허용
          </label>
        )}
      </div>
      {companies.length === 0 && <p className="text-xs text-text-muted">협력업체 계정이 없습니다. 설정 › 협력업체 계정에서 먼저 만들어 주세요.</p>}
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  );
}
