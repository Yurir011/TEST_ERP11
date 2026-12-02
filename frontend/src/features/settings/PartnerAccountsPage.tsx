import { ArrowLeft } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { MainLayout } from "../../components/layout/MainLayout";
import { useDialog } from "../../components/ui/dialog/useDialog";
import { ApiError, apiDelete, apiGet, apiPost, apiPut } from "../../lib/api";
import { todayISO } from "../../lib/date";
import { logDebug, logError } from "../../lib/logger";
import type { PartnerAccount } from "../partner/types";

const inputCls = "w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-primary";

interface FormState {
  company_name: string;
  contact_name: string;
  login_id: string;
  password: string;
  access_start: string;
  access_end: string;
  is_active: boolean;
}

function plusMonths(iso: string, months: number): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setMonth(d.getMonth() + months);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const emptyForm = (): FormState => ({ company_name: "", contact_name: "", login_id: "", password: "", access_start: todayISO(), access_end: plusMonths(todayISO(), 6), is_active: true });

/**
 * 설정 › 협력업체 계정: 외부 업체 직원이 로그인할 아이디를 만든다.
 * 비밀번호는 관리자가 정하고(업체는 바꿀 수 없다), 사용 기간이 지나면 자동으로 로그인이 막힌다.
 * 업체명은 프로젝트 [공유] 에서 공유 대상으로 고르는 이름이다 (거래처 목록에서 골라도 되고 직접 적어도 된다).
 */
export function PartnerAccountsPage() {
  const { confirm } = useDialog();
  const [rows, setRows] = useState<PartnerAccount[] | null>(null);
  const [clientNames, setClientNames] = useState<string[]>([]);
  const [editId, setEditId] = useState<number | null>(null); // null = 새 계정
  const [form, setForm] = useState<FormState>(emptyForm);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function load() {
    logDebug("PartnerAccounts", "협력업체 계정 목록 조회 시작");
    apiGet<PartnerAccount[]>("/api/partner-accounts")
      .then((r) => {
        logDebug("PartnerAccounts", `목록 조회 성공: ${r.length}건`);
        setRows(r);
      })
      .catch((err) => {
        logError("PartnerAccounts", "목록 조회 실패", err);
        setError("목록을 불러오지 못했습니다.");
      });
  }

  useEffect(() => {
    load();
    apiGet<{ name: string }[]>("/api/clients")
      .then((cs) => setClientNames(cs.map((c) => c.name)))
      .catch((err) => logError("PartnerAccounts", "거래처 목록 조회 실패(업체명 추천만 안 됨)", err));
  }, []);

  function startEdit(a: PartnerAccount) {
    setEditId(a.id);
    setForm({ company_name: a.company_name, contact_name: a.contact_name ?? "", login_id: a.login_id, password: "", access_start: a.access_start, access_end: a.access_end, is_active: a.is_active });
    setError(null);
    setMsg(null);
  }

  function resetForm() {
    setEditId(null);
    setForm(emptyForm());
    setError(null);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      if (editId === null) {
        logDebug("PartnerAccounts", `계정 생성 시도: login_id=${form.login_id}`);
        const { is_active: _unused, ...body } = form;
        void _unused;
        await apiPost<PartnerAccount>("/api/partner-accounts", { ...body, contact_name: body.contact_name || null });
        setMsg(`${form.company_name} · ${form.login_id} 계정을 만들었습니다. 아이디와 비밀번호를 업체에 전달해 주세요.`);
      } else {
        logDebug("PartnerAccounts", `계정 수정 시도: id=${editId}`);
        await apiPut<PartnerAccount>(`/api/partner-accounts/${editId}`, {
          company_name: form.company_name,
          contact_name: form.contact_name || null,
          password: form.password || null,
          access_start: form.access_start,
          access_end: form.access_end,
          is_active: form.is_active,
        });
        setMsg(form.password ? "저장했습니다. 새 비밀번호를 업체에 전달해 주세요." : "저장했습니다.");
      }
      resetForm();
      load();
    } catch (err) {
      logError("PartnerAccounts", "계정 저장 실패", err);
      setError(err instanceof ApiError ? err.message : "저장하지 못했습니다.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(a: PartnerAccount) {
    if (!(await confirm(`${a.company_name} · ${a.login_id} 계정을 삭제할까요? 이 업체에 공유한 설정은 남지만 이 아이디로는 더 이상 로그인할 수 없습니다.`, { okLabel: "삭제", danger: true }))) return;
    logDebug("PartnerAccounts", `계정 삭제 시도: id=${a.id}`);
    try {
      await apiDelete(`/api/partner-accounts/${a.id}`);
      if (editId === a.id) resetForm();
      load();
    } catch (err) {
      logError("PartnerAccounts", "계정 삭제 실패", err);
      setError(err instanceof ApiError ? err.message : "삭제하지 못했습니다.");
    }
  }

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <MainLayout title="설정 · 협력업체 계정" description="협력업체가 공유받은 프로젝트를 볼 수 있는 외부 계정을 관리합니다.">
      <Link to="/settings" className="mb-4 inline-flex items-center gap-1 text-sm text-text-muted hover:text-text">
        <ArrowLeft size={16} />
        직원 계정 관리
      </Link>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="overflow-hidden rounded-2xl border border-border bg-surface">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-xs text-text-muted">
                <tr className="border-b border-border">
                  <th className="px-4 py-2.5 text-left font-medium">업체명</th>
                  <th className="px-4 py-2.5 text-left font-medium">담당자</th>
                  <th className="px-4 py-2.5 text-left font-medium">아이디</th>
                  <th className="px-4 py-2.5 text-left font-medium">사용 기간</th>
                  <th className="px-4 py-2.5 text-left font-medium">상태</th>
                  <th className="px-4 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {rows?.map((a) => (
                  <tr key={a.id} className={`border-b border-border last:border-0 ${editId === a.id ? "bg-tile-blue" : ""}`}>
                    <td className="px-4 py-2.5 font-semibold">{a.company_name}</td>
                    <td className="px-4 py-2.5">{a.contact_name ?? "-"}</td>
                    <td className="px-4 py-2.5">{a.login_id}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 tabular-nums">
                      {a.access_start} ~ {a.access_end}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${a.usable ? "bg-tile-green text-tile-green-fg" : "bg-bg text-text-muted"}`}>
                        {a.usable ? "사용 중" : !a.is_active ? "중지" : a.access_end < todayISO() ? "만료" : "시작 전"}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right">
                      <button type="button" onClick={() => startEdit(a)} className="rounded-md border border-border px-2 py-1 text-xs hover:border-primary">
                        수정
                      </button>
                      <button type="button" onClick={() => void remove(a)} className="ml-1 rounded-md border border-border px-2 py-1 text-xs text-danger hover:border-danger">
                        삭제
                      </button>
                    </td>
                  </tr>
                ))}
                {rows !== null && rows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-sm text-text-muted">
                      협력업체 계정이 없습니다. 오른쪽에서 만들어 주세요.
                    </td>
                  </tr>
                )}
                {rows === null && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-sm text-text-muted">
                      불러오는 중...
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <form onSubmit={submit} className="grid gap-3 rounded-2xl border border-border bg-surface p-5">
          <b>{editId === null ? "협력업체 계정 추가" : "협력업체 계정 수정"}</b>
          <div>
            <label htmlFor="pa-company" className="mb-1 block text-xs text-text-muted">
              업체명 *
            </label>
            <input id="pa-company" list="pa-clients" required maxLength={100} value={form.company_name} onChange={(e) => set("company_name", e.target.value)} placeholder="거래처에서 고르거나 직접 입력" className={inputCls} />
            <datalist id="pa-clients">
              {clientNames.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
          </div>
          <div>
            <label htmlFor="pa-contact" className="mb-1 block text-xs text-text-muted">
              담당자 이름
            </label>
            <input id="pa-contact" maxLength={100} value={form.contact_name} onChange={(e) => set("contact_name", e.target.value)} className={inputCls} />
          </div>
          <div>
            <label htmlFor="pa-login" className="mb-1 block text-xs text-text-muted">
              아이디 * <span className="text-text-muted">(영문·숫자·. _ -, 3자 이상)</span>
            </label>
            <input
              id="pa-login"
              required
              disabled={editId !== null}
              pattern="[A-Za-z0-9._\-]{3,50}"
              value={form.login_id}
              onChange={(e) => set("login_id", e.target.value.trim())}
              placeholder="예: hanil-kim"
              className={`${inputCls} disabled:opacity-60`}
            />
          </div>
          <div>
            <label htmlFor="pa-password" className="mb-1 block text-xs text-text-muted">
              비밀번호 {editId === null ? "*" : "(바꿀 때만 입력)"}
            </label>
            <input
              id="pa-password"
              type="text"
              autoComplete="off"
              required={editId === null}
              minLength={4}
              value={form.password}
              onChange={(e) => set("password", e.target.value)}
              placeholder="관리자가 지정 · 업체는 변경 불가"
              className={inputCls}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="pa-start" className="mb-1 block text-xs text-text-muted">
                시작일
              </label>
              <input id="pa-start" type="date" required value={form.access_start} onChange={(e) => set("access_start", e.target.value)} className={inputCls} />
            </div>
            <div>
              <label htmlFor="pa-end" className="mb-1 block text-xs text-text-muted">
                종료일
              </label>
              <input id="pa-end" type="date" required min={form.access_start} value={form.access_end} onChange={(e) => set("access_end", e.target.value)} className={inputCls} />
            </div>
          </div>
          {editId !== null && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.is_active} onChange={(e) => set("is_active", e.target.checked)} className="h-4 w-4 accent-primary" />
              사용 (끄면 기간 안이어도 바로 로그인이 막힘)
            </label>
          )}
          {error && <p className="text-xs text-danger">{error}</p>}
          {msg && <p className="text-xs text-primary">{msg}</p>}
          <div className="flex justify-end gap-2">
            {editId !== null && (
              <button type="button" onClick={resetForm} className="rounded-lg border border-border px-3 py-2 text-sm hover:border-primary">
                취소
              </button>
            )}
            <button type="submit" disabled={busy} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary-hover disabled:opacity-50">
              {busy ? "저장 중..." : editId === null ? "계정 만들기" : "저장"}
            </button>
          </div>
          <p className="text-xs text-text-muted">비밀번호를 잊으면 [수정]에서 새로 지정합니다.</p>
        </form>
      </div>
    </MainLayout>
  );
}
