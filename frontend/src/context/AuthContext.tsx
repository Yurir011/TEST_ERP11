import { useEffect, useState, type ReactNode } from "react";
import { unregisterPush } from "../lib/push";
import { apiGet, apiPost } from "../lib/api";
import { clearToken, getToken, isPartnerLoginId, isPartnerSession, markPartnerSession, setToken, type CurrentUser, type PartnerMe } from "../lib/auth";
import { resetClockInPrompt } from "../features/attendance/clockInPromptState";
import { logDebug, logError } from "../lib/logger";
import { AuthContext } from "./useAuth";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [partner, setPartner] = useState<PartnerMe | null>(null);
  // 저장된 토큰이 없으면 확인할 것이 없으므로 처음부터 로딩 상태가 아니다.
  const [isLoading, setIsLoading] = useState(() => Boolean(getToken()));

  useEffect(() => {
    if (!getToken()) return;
    if (isPartnerSession()) {
      logDebug("Auth", "저장된 토큰으로 협력업체 정보 조회 시도");
      apiGet<PartnerMe>("/api/partner/me")
        .then((me) => setPartner(me))
        .catch(() => {
          logError("Auth", "협력업체 토큰 검증 실패(기간 만료 등), 로그아웃 처리");
          clearToken();
        })
        .finally(() => setIsLoading(false));
      return;
    }
    logDebug("Auth", "저장된 토큰으로 사용자 정보 조회 시도");
    apiGet<CurrentUser>("/api/auth/me")
      .then((me) => setUser(me))
      .catch(() => {
        logError("Auth", "토큰 검증 실패, 로그아웃 처리");
        clearToken();
      })
      .finally(() => setIsLoading(false));
  }, []);

  async function login(email: string, password: string) {
    if (isPartnerLoginId(email.trim())) {
      logDebug("Auth", `협력업체 로그인 시도: login_id=${email.trim()}`);
      const { access_token } = await apiPost<{ access_token: string }>("/api/partner/login", { login_id: email.trim(), password });
      setToken(access_token);
      markPartnerSession();
      try {
        const me = await apiGet<PartnerMe>("/api/partner/me");
        setUser(null);
        setPartner(me);
        logDebug("Auth", `협력업체 로그인 성공: company=${me.company_name}`);
      } catch (err) {
        clearToken();
        throw err;
      }
      return;
    }
    logDebug("Auth", `로그인 시도: email=${email}`);
    const { access_token } = await apiPost<{ access_token: string }>("/api/auth/login", { email, password });
    setToken(access_token);
    const me = await apiGet<CurrentUser>("/api/auth/me");
    setUser(me);
    logDebug("Auth", `로그인 성공: role=${me.role}`);
  }

  async function loginWithToken(token: string) {
    logDebug("Auth", "카드 로그인 토큰으로 사용자 정보 조회");
    setToken(token);
    try {
      const me = await apiGet<CurrentUser>("/api/auth/me");
      setUser(me);
      logDebug("Auth", `카드 로그인 성공: role=${me.role}`);
    } catch (err) {
      clearToken(); // 확인되지 않은 토큰을 남겨 두지 않는다
      throw err;
    }
  }

  function logout() {
    logDebug("Auth", "로그아웃");
    if (!partner) unregisterPush(); // (협력업체는 푸시를 쓰지 않는다) 이 폰이 이전 계정의 알림을 받지 않도록 서버의 푸시 토큰을 먼저 지운다 (로그인 토큰을 지우기 전에 요청을 시작해야 한다)
    clearToken();
    resetClockInPrompt();
    setUser(null);
    setPartner(null);
  }

  return <AuthContext.Provider value={{ user, partner, isLoading, login, loginWithToken, logout }}>{children}</AuthContext.Provider>;
}
