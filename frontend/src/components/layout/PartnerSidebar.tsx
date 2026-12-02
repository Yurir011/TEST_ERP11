import { FileText } from "lucide-react";
import { NavLink } from "react-router-dom";
import { Logo } from "../ui/Logo";

/** 협력업체 화면의 사이드바: 직원 사이드바와 같은 모양, 메뉴는 프로젝트관리 하나 */
export function PartnerSidebar() {
  return (
    <aside className="w-64 shrink-0 bg-sidebar border-r border-border h-screen sticky top-0 flex flex-col overflow-x-hidden">
      <div className="pt-3" />
      <div className="pl-[17px] pr-3 pb-5 flex flex-col items-start">
        <Logo company="bench" />
        <p className="text-xs text-text-muted leading-tight mt-1 whitespace-nowrap">협력업체</p>
      </div>
      <nav className="px-3 space-y-1 shrink-0">
        <NavLink
          to="/projects"
          className={({ isActive }) =>
            `relative flex items-center gap-2.5 py-2 px-3 rounded-lg text-sm transition-colors ${isActive ? "text-text bg-surface font-medium shadow-sm" : "text-text-muted hover:bg-surface/60"}`
          }
        >
          <FileText size={17} />
          프로젝트관리
        </NavLink>
      </nav>
    </aside>
  );
}
