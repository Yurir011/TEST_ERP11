import { useAuth } from "../../context/useAuth";

/**
 * 회사 분리: 화면 위 회사 전환 [벤치소프트 | 에픽바이오]. 고를 수 있는 회사가 하나뿐이면 이름만 보인다.
 * 바꾸면 화면을 새로 불러와 그 회사의 자료만 보인다 (메일·메신저·연락처·거래처는 두 회사가 함께 쓴다).
 */
export function CompanySwitcher() {
  const { companies = [], company, switchCompany } = useAuth();
  if (!company) return null;
  if (companies.length < 2) {
    return <span className="text-xs font-semibold text-text-muted whitespace-nowrap">{company.name}</span>;
  }
  return (
    <div className="inline-flex overflow-hidden rounded-lg border border-border text-xs" role="group" aria-label="회사 전환">
      {companies.map((c) => (
        <button
          key={c.id}
          type="button"
          aria-pressed={c.id === company.id}
          onClick={() => switchCompany?.(c.id)}
          className={`px-2.5 py-1 whitespace-nowrap ${c.id === company.id ? "bg-primary font-semibold text-white" : "bg-surface text-text-muted hover:bg-bg hover:text-text"}`}
        >
          {c.name}
        </button>
      ))}
    </div>
  );
}
