import { LogOut } from "lucide-react";
import type { ReactNode } from "react";
import { Logo } from "../../components/ui/Logo";
import { useAuth } from "../../context/useAuth";
import { logDebug } from "../../lib/logger";

/** 협력업체 화면 틀: 위쪽 줄(로고 · 업체·담당자 · 사용 기간 · 로그아웃)만 있고 사이드바·다른 메뉴는 없다. 비밀번호 변경 메뉴도 없다. */
export function PartnerLayout({ title, children }: { title: string; children: ReactNode }) {
  const { partner, logout } = useAuth();
  return (
    <div className="min-h-screen bg-bg">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3">
          <Logo iconSize={22} textSize={18} />
          <span className="rounded-full border border-border bg-bg px-2.5 py-0.5 text-xs text-text-muted">협력업체</span>
          {partner && (
            <span className="ml-auto text-sm text-text-muted">
              <b className="text-text">{partner.company_name}</b>
              {partner.contact_name ? ` · ${partner.contact_name}` : ""} · ~{partner.access_end}
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              logDebug("Partner", "로그아웃");
              logout();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm hover:border-primary"
          >
            <LogOut size={14} aria-hidden />
            로그아웃
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">
        <h1 className="mb-4 text-xl font-semibold">{title}</h1>
        {children}
      </main>
    </div>
  );
}
