import { createContext, useContext } from "react";
import type { Company, CurrentUser, PartnerMe } from "../lib/auth";

// 로그인 상태 컨텍스트와 훅. Provider(AuthContext.tsx)와 파일을 나눠, 컴포넌트 파일이 컴포넌트만 내보내게 한다(빠른 새로고침).

export interface AuthContextValue {
  user: CurrentUser | null;
  /** 협력업체 계정으로 로그인했을 때만 값이 있다 (이때 user 는 null) */
  partner?: PartnerMe | null;
  /** 회사 분리: 고를 수 있는 회사(관리자는 전부, 직원은 소속)와 지금 회사 */
  companies?: Company[];
  company?: Company | null;
  /** 화면 위 회사 전환 (저장 후 화면을 새로 불러온다) */
  switchCompany?: (id: number) => void;
  isLoading: boolean;
  /** '@' 가 있으면 직원 이메일, 없으면 협력업체 아이디로 로그인한다. */
  login: (email: string, password: string) => Promise<void>;
  /** 이미 발급된 토큰(카드 로그인)으로 로그인 상태를 만든다. 토큰이 올바르지 않으면 오류를 던지고 저장하지 않는다. */
  loginWithToken: (token: string) => Promise<void>;
  logout: () => void;
}

export const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}

/**
 * 협력업체로 로그인해 직원 화면(프로젝트관리)을 읽기 전용으로 보고 있는지.
 * Provider 없이 그리는 테스트에서도 쓸 수 있게 useAuth 대신 컨텍스트를 직접 읽는다 (없으면 false).
 */
export function useIsPartner(): boolean {
  return !!useContext(AuthContext)?.partner;
}
