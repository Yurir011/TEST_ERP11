import { ArrowLeft } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { MainLayout } from "../../components/layout/MainLayout";
import { Logo } from "../../components/ui/Logo";
import { useDialog } from "../../components/ui/dialog/useDialog";
import { ApiError, apiGet, apiPut, apiUpload, fetchFileBytes } from "../../lib/api";
import type { Company } from "../../lib/auth";
import { logDebug, logError } from "../../lib/logger";

const FIELDS: { key: keyof Company; label: string; wide?: boolean }[] = [
  { key: "name", label: "회사명 (상호)" },
  { key: "ceo_name", label: "대표자" },
  { key: "reg_no", label: "사업자등록번호" },
  { key: "phone", label: "전화" },
  { key: "biz_type", label: "업태" },
  { key: "biz_class", label: "종목" },
  { key: "email", label: "이메일 (세금계산서 공급자)", wide: true },
  { key: "address", label: "주소", wide: true },
];

const inputCls = "w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-primary";

/** 회사 한 곳의 정보 카드: 증명서·견적서·거래명세서·품의서·세금계산서에 들어가는 값과 직인 */
function CompanyCard({ company, onSaved }: { company: Company; onSaved: (c: Company) => void }) {
  const dialog = useDialog();
  const [form, setForm] = useState(company);
  const [busy, setBusy] = useState(false);
  const [stampUrl, setStampUrl] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => setForm(company), [company]);

  // 직인 미리보기 (인증이 필요한 이미지라 받아서 보여 준다)
  useEffect(() => {
    if (!company.has_stamp) return;
    let url: string | null = null;
    fetchFileBytes(`/api/companies/${company.id}/stamp`)
      .then((bytes) => {
        url = URL.createObjectURL(new Blob([bytes]));
        setStampUrl(url);
      })
      .catch((err) => logError("Companies", "직인 미리보기 실패", err));
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [company.id, company.has_stamp]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    logDebug("Companies", `회사 정보 저장 시도: id=${company.id}`);
    try {
      const saved = await apiPut<Company>(`/api/companies/${company.id}`, {
        name: form.name,
        ceo_name: form.ceo_name,
        address: form.address,
        reg_no: form.reg_no,
        biz_type: form.biz_type,
        biz_class: form.biz_class,
        email: form.email,
        phone: form.phone,
      });
      onSaved(saved);
      dialog.notify(`${saved.name} 정보를 저장했습니다.`);
    } catch (err) {
      logError("Companies", "회사 정보 저장 실패", err);
      dialog.notifyError(err instanceof ApiError ? err.message : "저장하지 못했습니다.");
    } finally {
      setBusy(false);
    }
  }

  async function uploadStamp(file: File) {
    logDebug("Companies", `직인 올리기: id=${company.id}, ${file.name}`);
    try {
      onSaved(await apiUpload<Company>(`/api/companies/${company.id}/stamp`, file));
      dialog.notify("직인을 올렸습니다.");
    } catch (err) {
      logError("Companies", "직인 올리기 실패", err);
      dialog.notifyError(err instanceof ApiError ? err.message : "직인을 올리지 못했습니다.");
    }
  }

  return (
    <form onSubmit={save} className="bg-surface border border-border rounded-2xl p-5">
      <div className="mb-4 flex items-center gap-3">
        <Logo iconSize={20} company={company.code} />
        <span className="text-xs text-text-muted">문서번호 앞글자: {company.doc_prefix || "(없음)"}</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {FIELDS.map((f) => (
          <div key={f.key} className={f.wide ? "sm:col-span-2" : ""}>
            <label htmlFor={`co-${company.id}-${f.key}`} className="block text-xs text-text-muted mb-1.5">
              {f.label}
            </label>
            <input
              id={`co-${company.id}-${f.key}`}
              value={String(form[f.key] ?? "")}
              required={f.key === "name"}
              onChange={(e) => setForm((x) => ({ ...x, [f.key]: e.target.value }))}
              className={inputCls}
            />
          </div>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-border pt-4">
        <span className="text-xs text-text-muted">직인</span>
        {stampUrl ? <img src={stampUrl} alt="직인" className="h-14 w-14 object-contain" /> : <span className="text-xs text-text-muted">없음 (문서에 직인이 찍히지 않습니다)</span>}
        <button type="button" onClick={() => fileRef.current?.click()} className="rounded-lg border border-border px-3 py-1.5 text-xs hover:bg-bg">
          직인 올리기
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void uploadStamp(f);
          }}
        />
        <button type="submit" disabled={busy} className="ml-auto rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary-hover disabled:opacity-50">
          {busy ? "저장 중..." : "저장"}
        </button>
      </div>
    </form>
  );
}

/** 설정 › 회사 정보: 벤치소프트·에픽바이오 각각의 회사 정보와 직인 (관리자) */
export function CompaniesPage() {
  const [rows, setRows] = useState<Company[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    logDebug("Companies", "회사 정보 조회 시작");
    apiGet<Company[]>("/api/companies/all")
      .then(setRows)
      .catch((err) => {
        logError("Companies", "회사 정보 조회 실패", err);
        setError("회사 정보를 불러오지 못했습니다.");
      });
  }, []);

  return (
    <MainLayout title="설정 · 회사 정보" description="증명서·견적서·거래명세서·품의서·세금계산서에 들어가는 회사 정보와 직인입니다.">
      <Link to="/settings" className="mb-4 inline-flex items-center gap-1 text-sm text-text-muted hover:text-text">
        <ArrowLeft size={16} />
        직원 계정 관리
      </Link>
      {error && <p className="text-sm text-danger">{error}</p>}
      {rows === null && !error && <p className="text-sm text-text-muted">불러오는 중...</p>}
      <div className="grid gap-4 xl:grid-cols-2 max-w-6xl">
        {rows?.map((c) => (
          <CompanyCard key={c.id} company={c} onSaved={(saved) => setRows((rs) => (rs ?? []).map((r) => (r.id === saved.id ? saved : r)))} />
        ))}
      </div>
    </MainLayout>
  );
}
