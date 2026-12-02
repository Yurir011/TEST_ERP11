const TOKEN_KEY = "erp_access_token";

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(ACCOUNT_TYPE_KEY);
}

// 로그인한 계정 종류: 직원(기본) 또는 협력업체. 새로고침 때 어떤 "내 정보" API 로 확인할지 고르는 데 쓴다.
const ACCOUNT_TYPE_KEY = "erp_account_type";

export function isPartnerSession(): boolean {
  return localStorage.getItem(ACCOUNT_TYPE_KEY) === "partner";
}

export function markPartnerSession() {
  localStorage.setItem(ACCOUNT_TYPE_KEY, "partner");
}

/** 직원 이메일에는 '@' 가 있고, 협력업체 아이디에는 없다 (서버도 '@' 를 아이디로 받지 않는다). */
export function isPartnerLoginId(id: string): boolean {
  return !id.includes("@");
}

/** 협력업체(외부) 계정 정보 (/api/partner/me) */
export interface PartnerMe {
  id: number;
  company_name: string;
  contact_name: string | null;
  login_id: string;
  access_start: string;
  access_end: string;
}

export type UserRole = "admin" | "employee" | "site_admin";

// 대표(admin)와 사이트 관리자(site_admin) 모두 관리자 권한이 필요한 화면(공지사항 작성/일정 전체 관리 등)에 접근할 수 있다.
export function isAdminRole(role: UserRole | undefined): boolean {
  return role === "admin" || role === "site_admin";
}
export type JobGrade = "staff" | "assistant_manager" | "manager" | "director" | "chief";
export type JobTitle = "ceo" | "team_lead" | "dept_head";

export const TITLE_LABELS: Record<JobTitle, string> = {
  ceo: "대표",
  team_lead: "팀장",
  dept_head: "부서장",
};

export const GRADE_LABELS: Record<JobGrade, string> = {
  staff: "사원",
  assistant_manager: "대리",
  manager: "과장",
  director: "이사",
  chief: "소장",
};

// 관리자가 직원별로 개별 열람 권한을 부여할 수 있는 메뉴 키. 대표(admin)/사이트 관리자는 이 값과 무관하게 항상 전체 접근 가능.
export type MenuPermissionKey = "projects" | "clients" | "transactions" | "payments" | "notices" | "tax_invoice";

// sensitive: 금액/회계 정보를 다루는 메뉴라 직원 등록 화면에서 빨간색으로 강조해 권한 부여를 신중히 하도록 한다.
export const MENU_PERMISSION_OPTIONS: { value: MenuPermissionKey; label: string; sensitive?: boolean }[] = [
  { value: "projects", label: "프로젝트관리" },
  { value: "clients", label: "거래처관리" },
  { value: "transactions", label: "매입매출관리", sensitive: true },
  { value: "payments", label: "입출금관리", sensitive: true },
  { value: "notices", label: "공지사항" },
  { value: "tax_invoice", label: "세금계산서" },
];

export interface CurrentUser {
  id: number;
  employee_no: string;
  email: string;
  name: string;
  role: UserRole;
  grade: JobGrade;
  title: JobTitle | null;
  hire_date: string;
  birth_date: string | null;
  address: string | null;
  is_active: boolean;
  menu_permissions: MenuPermissionKey[];
  ui_theme: string | null; // 직원이 고른 화면 색 테마 (null = 클래식 블루)
}

export function hasMenuPermission(user: CurrentUser | null | undefined, menu: MenuPermissionKey): boolean {
  if (!user) return false;
  if (isAdminRole(user.role)) return true;
  return user.menu_permissions?.includes(menu) ?? false;
}

// 거래처 삭제 등 책임이 필요한 작업: 해당 메뉴 권한이 있으면서 부서장 이상 직책(또는 대표)이어야 한다.
export function isDeptHeadOrAbove(user: CurrentUser | null | undefined): boolean {
  if (!user) return false;
  if (user.role === "admin") return true;
  return user.title === "dept_head" || user.title === "team_lead" || user.title === "ceo";
}

export function canDeleteClient(user: CurrentUser | null | undefined): boolean {
  return hasMenuPermission(user, "clients") && isDeptHeadOrAbove(user);
}

/**
 * 품의서 첨부의 서류 종류 변경·삭제: 올린 사람, 품의서 작성자, 관리자, 직급 소장, 직책 부서장 이상(부서장·대표)만 할 수 있다.
 * 파일·링크 올리기는 로그인한 직원 누구나 한다. 서버(routers/proposals/files.py)와 같은 규칙이다.
 */
export function canModifyProposalAttachment(user: CurrentUser | null | undefined, uploaderId: number, proposalCreatorId: number): boolean {
  if (!user) return false;
  if (user.id === uploaderId || user.id === proposalCreatorId) return true;
  return isAdminRole(user.role) || user.grade === "chief" || user.title === "dept_head" || user.title === "ceo";
}
