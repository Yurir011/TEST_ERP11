import { getToken, isPartnerSession } from "./auth";
import { filenameFromDisposition, showFilePreview } from "./filePreview";
import { logDebug, logError } from "./logger";

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * 협력업체로 로그인했으면 프로젝트관리 화면(직원 화면을 읽기 전용으로 그대로 씀)의 /api/projects/... 요청을
 * 협력업체 전용 /api/partner/projects/... 로 바꿔 보낸다 (서버가 공유된 것만 돌려준다).
 */
export function routeApiPath(path: string): string {
  if (path.startsWith("/api/projects") && isPartnerSession()) {
    const routed = `/api/partner${path.slice(4)}`;
    logDebug("Api", `협력업체 경로로 변경: ${path} → ${routed}`);
    return routed;
  }
  return path;
}

async function request<T>(method: string, rawPath: string, body?: unknown): Promise<T> {
  const path = routeApiPath(rawPath);
  logDebug("Api", `${method} ${path} 요청 시작`);
  const token = getToken();

  try {
    const res = await fetch(path, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    if (!res.ok) {
      const errBody = await res.json().catch(() => null);
      const message = errBody?.detail ?? `HTTP ${res.status}`;
      throw new ApiError(res.status, typeof message === "string" ? message : JSON.stringify(message));
    }

    if (res.status === 204) {
      logDebug("Api", `${method} ${path} 성공 (No Content)`);
      return undefined as T;
    }

    const data = (await res.json()) as T;
    logDebug("Api", `${method} ${path} 성공`, data);
    return data;
  } catch (err) {
    logError("Api", `${method} ${path} 실패`, err);
    throw err;
  }
}

export const apiGet = <T>(path: string) => request<T>("GET", path);
export const apiPost = <T>(path: string, body?: unknown) => request<T>("POST", path, body);
export const apiPut = <T>(path: string, body?: unknown) => request<T>("PUT", path, body);
export const apiDelete = <T = void>(path: string, body?: unknown) => request<T>("DELETE", path, body);

export async function downloadFile(rawPath: string, filename: string) {
  const path = routeApiPath(rawPath);
  logDebug("Api", `파일 다운로드 시작: ${path}`);
  const token = getToken();
  try {
    const res = await fetch(path, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      throw new ApiError(res.status, `HTTP ${res.status}`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    logDebug("Api", `파일 다운로드 성공: ${path}`);
  } catch (err) {
    logError("Api", `파일 다운로드 실패: ${path}`, err);
    throw err;
  }
}

/** 파일 내용을 바이트로 받는다 (메일에 PDF 를 첨부할 때처럼 저장하지 않고 다른 곳에 넘길 때) */
export async function fetchFileBytes(rawPath: string): Promise<ArrayBuffer> {
  const path = routeApiPath(rawPath);
  logDebug("Api", `파일 받기 시작: ${path}`);
  const token = getToken();
  try {
    const res = await fetch(path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!res.ok) throw new ApiError(res.status, `HTTP ${res.status}`);
    const bytes = await res.arrayBuffer();
    logDebug("Api", `파일 받기 성공: ${path} (${bytes.byteLength}바이트)`);
    return bytes;
  } catch (err) {
    logError("Api", `파일 받기 실패: ${path}`, err);
    throw err;
  }
}

export async function openFile(rawPath: string, filename?: string) {
  const path = routeApiPath(rawPath);
  logDebug("Api", `파일 열기 시작: ${path}`);
  const token = getToken();
  try {
    const res = await fetch(path, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      throw new ApiError(res.status, `HTTP ${res.status}`);
    }
    const blob = await res.blob();
    // 모바일 화면(/m)이 아니면 새 탭 대신 화면 위 팝업으로 바로 보여 준다 (팝업이 꺼져 있으면 예전처럼 새 창)
    const name = filename ?? filenameFromDisposition(res.headers.get("Content-Disposition")) ?? decodeURIComponent(path.split("?")[0].split("/").pop() ?? "파일");
    if (!window.location.pathname.startsWith("/m") && showFilePreview({ blob, filename: name, path })) {
      logDebug("Api", `파일 열기 성공(팝업): ${path}`);
      return;
    }
    const url = URL.createObjectURL(blob);
    window.open(url, "_blank");
    logDebug("Api", `파일 열기 성공: ${path}`);
  } catch (err) {
    logError("Api", `파일 열기 실패: ${path}`, err);
    throw err;
  }
}

export async function apiUpload<T>(rawPath: string, file: File): Promise<T> {
  const path = routeApiPath(rawPath);
  logDebug("Api", `파일 업로드 시작: ${path}`);
  const token = getToken();
  const formData = new FormData();
  formData.append("file", file);

  try {
    const res = await fetch(path, {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: formData,
    });

    if (!res.ok) {
      const errBody = await res.json().catch(() => null);
      const message = errBody?.detail ?? `HTTP ${res.status}`;
      throw new ApiError(res.status, typeof message === "string" ? message : JSON.stringify(message));
    }

    const data = (await res.json()) as T;
    logDebug("Api", `파일 업로드 성공: ${path}`, data);
    return data;
  } catch (err) {
    logError("Api", `파일 업로드 실패: ${path}`, err);
    throw err;
  }
}

/** 파일과 함께 다른 입력값도 보내는 업로드 (FormData 를 그대로 보낸다. Content-Type 은 브라우저가 경계값까지 붙여 준다). */
export async function apiUploadForm<T>(rawPath: string, form: FormData): Promise<T> {
  const path = routeApiPath(rawPath);
  logDebug("Api", `폼 업로드 시작: ${path}`);
  const token = getToken();
  try {
    const res = await fetch(path, { method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form });
    if (!res.ok) {
      const errBody = await res.json().catch(() => null);
      const message = errBody?.detail ?? `HTTP ${res.status}`;
      throw new ApiError(res.status, typeof message === "string" ? message : JSON.stringify(message));
    }
    const data = (await res.json()) as T;
    logDebug("Api", `폼 업로드 성공: ${path}`);
    return data;
  } catch (err) {
    logError("Api", `폼 업로드 실패: ${path}`, err);
    throw err;
  }
}

export { ApiError };
