import { LogOut } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { isMessengerWindow } from "../../lib/windowKind";
import { useTabShell } from "./tabs/TabShellContext";
import { useAuth } from "../../context/useAuth";
import { AttendanceToggle } from "../../features/attendance/AttendanceToggle";
import { DesktopUpdateNotice } from "../../features/desktop/DesktopUpdateNotice";
import { TITLE_LABELS } from "../../lib/auth";
import { BackButton } from "../ui/BackButton";
import { CompanySwitcher } from "./CompanySwitcher";
import { PartnerSidebar } from "./PartnerSidebar";
import { Sidebar } from "./Sidebar";
import { SiteAdminSidebar } from "./SiteAdminSidebar";

interface MainLayoutProps {
  title: string;
  description?: string;
  actions?: ReactNode;
  /** 제목 왼쪽 위에 화살표 [뒤로가기]를 둔다 (작성 화면용) */
  showBack?: boolean;
  /** 화면에는 제목을 숨기고(탭 이름은 그대로) 설명만 크게 보여 준다 */
  hideTitle?: boolean;
  children: ReactNode;
}

export function MainLayout({ title, description, actions, showBack = false, hideTitle = false, children }: MainLayoutProps) {
  const { user, partner, logout } = useAuth();
  const tabShell = useTabShell();
  const loc = useLocation();
  const setTabTitle = tabShell?.setTitle;

  // 탭 막대에 이 화면의 제목을 보여 준다
  useEffect(() => {
    setTabTitle?.(title);
  }, [setTabTitle, title]);

  // 탭 안에서는 사이드바와 사용자 줄을 탭 틀(TabShell)이 한 번만 그리므로 제목과 내용만 그린다.
  if (tabShell) {
    return (
      <main className="px-10 py-8">
        {showBack && <BackButton className="mb-3" />}
        <div className="flex items-start justify-between mb-8">
          <div>
            <h1 className={hideTitle ? "sr-only" : "text-2xl font-semibold text-text"}>{title}</h1>
            {description && <p className={hideTitle ? "text-xl text-text-muted" : "text-sm text-text-muted mt-1"}>{description}</p>}
          </div>
          {actions && <div className="flex items-center gap-3">{actions}</div>}
        </div>
        {children}
      </main>
    );
  }

  // 데스크톱 앱의 메신저 창: 사이드바와 사용자 줄 없이 제목 한 줄 + 내용만 그린다
  if (isMessengerWindow(loc.pathname, loc.search)) {
    console.debug("[Layout] 메신저 창: 사이드바 없이 표시");
    return (
      <main className="px-4 py-3">
        <div className="flex items-center justify-between mb-3">
          <h1 className="text-base font-semibold text-text">{title}</h1>
          {actions && <div className="flex items-center gap-3">{actions}</div>}
        </div>
        {children}
      </main>
    );
  }

  // 협력업체: 같은 틀에 프로젝트관리 메뉴 하나짜리 사이드바와 업체 이름 줄 (출퇴근·알림 등 직원 기능 없음)
  if (partner) {
    return (
      <div className="flex min-h-screen">
        <PartnerSidebar />
        <main className="flex-1 px-10 py-8">
          <div className="flex items-center justify-end gap-3 mb-4">
            <span className="text-sm text-text">
              {partner.company_name} <span className="text-text-muted">{partner.contact_name ?? partner.login_id} · ~{partner.access_end}</span>
            </span>
            <span className="w-px h-4 bg-border" />
            <button onClick={logout} className="flex items-center gap-1 text-xs text-text-muted hover:text-danger transition-colors">
              <LogOut size={13} />
              로그아웃
            </button>
          </div>
          {showBack && <BackButton className="mb-3" />}
          <div className="flex items-start justify-between mb-8">
            <div>
              <h1 className={hideTitle ? "sr-only" : "text-2xl font-semibold text-text"}>{title}</h1>
              {description && <p className={hideTitle ? "text-xl text-text-muted" : "text-sm text-text-muted mt-1"}>{description}</p>}
            </div>
            {actions && <div className="flex items-center gap-3">{actions}</div>}
          </div>
          {children}
        </main>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen">
      {user?.role === "site_admin" ? <SiteAdminSidebar /> : <Sidebar />}
      <main className="flex-1 px-10 py-8">
        <DesktopUpdateNotice />
        {user && (
          <div className="flex items-center justify-end gap-3 mb-4">
            <CompanySwitcher />
            <span className="text-sm text-text">
              {user.name} <span className="text-text-muted">{user.title ? TITLE_LABELS[user.title] : "사원"}</span>
            </span>
            <AttendanceToggle />
            <span className="w-px h-4 bg-border" />
            <button
              onClick={logout}
              className="flex items-center gap-1 text-xs text-text-muted hover:text-danger transition-colors"
            >
              <LogOut size={13} />
              로그아웃
            </button>
          </div>
        )}
        {showBack && <BackButton className="mb-3" />}
        <div className="flex items-start justify-between mb-8">
          <div>
            <h1 className={hideTitle ? "sr-only" : "text-2xl font-semibold text-text"}>{title}</h1>
            {description && <p className={hideTitle ? "text-xl text-text-muted" : "text-sm text-text-muted mt-1"}>{description}</p>}
          </div>
          {actions && <div className="flex items-center gap-3">{actions}</div>}
        </div>
        {children}
      </main>
    </div>
  );
}
