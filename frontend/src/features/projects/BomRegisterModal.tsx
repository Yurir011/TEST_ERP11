import { X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError, apiGet, apiPost } from "../../lib/api";
import { useDialog } from "../../components/ui/dialog/useDialog";
import { todayISO } from "../../lib/date";
import { logDebug, logError } from "../../lib/logger";
import { CircuitSpecFields, previewNameLevels } from "../materials/CircuitSpecFields";
import { EMPTY_SPEC, canonicalItem, specFields, type MaterialSpec } from "../materials/circuitSpec";
import { QtyInput, emptyQty, qtyIncomplete, qtyPayload, type QtyState } from "../materials/QtyInput";
import { SubLevelEditor } from "../materials/SubLevelTree";
import { CATEGORY_CHIPS, type MaterialDetail } from "../materials/types";
import { useEscapeClose } from "../../lib/useEscapeClose";

/**
 * BOM 에 적은 자재가 재고 목록(자재관리)에 없을 때 새로 등록하는 창.
 * 품목·품명·속성만 적어 만들고(재고는 0개), 입고 개수는 자재관리에서 따로 기록한다. 등록이 끝나면 만든 자재를 돌려준다.
 */
export function BomRegisterModal({
  initialName,
  initialSpec,
  onClose,
  onRegistered,
}: {
  initialName: string;
  /** BOM 엑셀 줄에서 읽은 표준 칸 (Item·Value·패키지…). 있으면 회로부품 입력칸에 미리 채워진다 */
  initialSpec?: MaterialSpec;
  onClose: () => void;
  onRegistered: (m: MaterialDetail) => void;
}) {
  useEscapeClose(onClose);
  const [chipKey, setChipKey] = useState("ic-general");
  const [name, setName] = useState(initialName);
  const [spec, setSpec] = useState<MaterialSpec>(initialSpec ?? EMPTY_SPEC);
  const [levels, setLevels] = useState<string[]>(["", "", ""]);
  const [history, setHistory] = useState<string[][]>([]);
  const [busy, setBusy] = useState(false);
  const dialog = useDialog();
  const [inDate, setInDate] = useState(todayISO());
  const [inQty, setInQty] = useState<QtyState>(emptyQty());
  const [error, setError] = useState<string | null>(null);
  const [dupCode, setDupCode] = useState<string | null>(null); // 같은 자재가 이미 있을 때 그 자재 코드 (바로 연결할 수 있게)
  const chip = CATEGORY_CHIPS.find((c) => c.key === chipKey) ?? CATEGORY_CHIPS[0];
  const specMode = chip.category === "ic"; // 회로부품은 BOM 엑셀 표와 같은 칸으로 적는다

  useEffect(() => {
    apiGet<{ levels: string[][] }>("/api/materials/level-history")
      .then((r) => setHistory(r?.levels ?? []))
      .catch((err) => logError("BomRegister", "이전 속성 불러오기 실패 (입력은 계속 가능)", err));
  }, []);

  const formRef = useRef<HTMLFormElement>(null);

  // 창 안에서 포커스가 어디에도 없을 때(팝업이 막 뜬 직후 등) 엔터를 눌러도 [등록하고 BOM에 연결]이 눌리게 한다.
  // 입력칸(폼이 알아서 제출)·버튼·목록 상자에서 누른 엔터는 원래 동작을 그대로 둔다.
  useEffect(() => {
    // 팝업이 뜨자마자 창이 활성화되도록 포커스를 가져온다 (안 그러면 눌렀던 버튼에 포커스가 남아 엔터가 그 버튼으로 간다)
    // 품명 입력칸이 자동 포커스되는 경우(autoFocus)는 그대로 둔다.
    if (!formRef.current?.contains(document.activeElement)) formRef.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Enter" || e.isComposing || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && t !== document.body && t.closest("input,button,select,textarea,a,[role='option'],[role='listbox']")) return;
      logDebug("BomRegister", "엔터 키로 등록 시도");
      e.preventDefault();
      formRef.current?.requestSubmit();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const clean = name.trim();
    if (specMode) {
      if (!canonicalItem(spec.item)) return setError("Item 을 골라 주세요.");
      if (!previewNameLevels(spec).name) return setError(specFields(spec.item)[0] === "value" ? "Value(값)를 입력해 주세요." : "파트명을 입력해 주세요.");
    } else if (!clean) return setError("품명을 입력해 주세요.");
    if (qtyIncomplete(inQty)) return setError("릴 구성의 개수와 릴 수를 모두 입력해 주세요.");
    const qty = qtyPayload(inQty);
    setBusy(true);
    setError(null);
    setDupCode(null);
    try {
      logDebug("BomRegister", `자재관리에 등록 시도: category=${chip.category}, kind=${chip.kind}, name=${clean}, 입고=${qty ? "있음" : "없음"}`);
      const body = {
        category: chip.category,
        kind: chip.kind,
        name: specMode ? "" : clean,
        ...(specMode ? { spec } : {}),
        sub_levels: specMode ? [] : levels.map((v) => v.trim()).filter(Boolean),
        memo: null,
        ...(qty ? { initial_in: { movement_date: inDate, ...qty } } : {}),
      };
      let saved: MaterialDetail;
      try {
        // 입고 개수가 있으면 같은 자재가 있을 때 몰래 합치지 않고 먼저 알려 달라고 한다 (merge=ask)
        saved = await apiPost<MaterialDetail>(qty ? "/api/materials?merge=ask" : "/api/materials", body);
      } catch (err) {
        if (!(qty && err instanceof ApiError && err.status === 409)) throw err;
        const code = /\(([^)]+)\)/.exec(err.message)?.[1] ?? "";
        const ok = await dialog.confirm(`같은 자재가 이미 있습니다${code ? ` (${code})` : ""}.
적은 개수를 기존 자재에 추가 입고하고 이 BOM 줄에 연결할까요?`, { okLabel: "추가 입고" });
        if (!ok) {
          setDupCode(code || null);
          setError("등록하지 않았습니다.");
          setBusy(false);
          return;
        }
        logDebug("BomRegister", `기존 자재에 추가 입고 확인: code=${code}`);
        saved = await apiPost<MaterialDetail>("/api/materials", body); // 확인했으므로 기존 자재에 입고로 기록된다
      }
      logDebug("BomRegister", `자재관리에 등록 성공: id=${saved.id}, code=${saved.code}`);
      onRegistered(saved);
    } catch (err) {
      logError("BomRegister", "자재관리에 등록 실패", err);
      if (err instanceof ApiError && err.status === 409) {
        const code = /\(([^)]+)\)/.exec(err.message)?.[1] ?? null;
        setDupCode(code);
        setError(code ? `같은 이름·속성의 자재가 이미 있습니다 (${code}). 아래 버튼으로 그 자재에 바로 연결할 수 있습니다.` : err.message);
      } else setError(err instanceof ApiError ? err.message : "등록하지 못했습니다.");
      setBusy(false);
    }
  }

  /** 이미 있는 같은 자재를 새로 만들지 않고 이 BOM 줄에 연결한다 */
  async function linkExisting() {
    if (!dupCode || busy) return;
    setBusy(true);
    try {
      const list = await apiGet<MaterialDetail[]>("/api/materials");
      const found = list.find((m) => m.code === dupCode);
      if (!found) throw new Error(`자재 ${dupCode} 를 찾지 못했습니다.`);
      logDebug("BomRegister", `기존 자재에 연결: code=${dupCode}, id=${found.id}`);
      onRegistered(found);
    } catch (err) {
      logError("BomRegister", "기존 자재 연결 실패", err);
      setError("기존 자재를 불러오지 못했습니다. 다시 시도해 주세요.");
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-end sm:items-center justify-center z-50 sm:px-4" onClick={onClose}>
      <form
        ref={formRef}
        tabIndex={-1}
        onSubmit={submit}
        role="dialog"
        aria-modal="true"
        aria-label="자재관리에 등록"
        className="bg-surface rounded-t-2xl sm:rounded-2xl p-5 sm:p-6 pb-[calc(1.25rem+env(safe-area-inset-bottom))] w-full sm:max-w-md max-h-[90vh] overflow-y-auto outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between mb-1">
          <h3 className="text-base font-semibold">자재관리에 등록</h3>
          <button type="button" onClick={onClose} aria-label="닫기" className="text-text-muted hover:text-text">
            <X size={18} />
          </button>
        </div>
        <p className="text-xs text-text-muted mb-4">재고 목록에 새 자재를 만들고 이 BOM 줄에 연결합니다. 입고 개수는 자재관리에서 기록해 주세요.</p>

        <p className="text-xs text-text-muted mb-2">품목</p>
        <div className="flex flex-wrap gap-1.5 mb-4" role="radiogroup" aria-label="품목">
          {CATEGORY_CHIPS.map((c) => (
            <button
              key={c.key}
              type="button"
              role="radio"
              aria-checked={chipKey === c.key}
              onClick={() => setChipKey(c.key)}
              className={`rounded-full border px-3.5 py-1.5 text-sm ${chipKey === c.key ? "bg-primary border-primary text-white font-semibold" : "border-border bg-bg text-text hover:bg-surface"}`}
            >
              {c.label}
            </button>
          ))}
        </div>

        {specMode ? (
          <div className="mb-4">
            <CircuitSpecFields spec={spec} onChange={setSpec} />
          </div>
        ) : (
          <>
        <label htmlFor="bom-reg-name" className="block text-xs text-text-muted mb-1.5">
            품명
          </label>
          <input
            id="bom-reg-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
            className="w-full rounded-lg border border-border px-3 py-2.5 text-base sm:text-sm outline-none focus:border-primary bg-bg mb-4"
          />
  
          <p className="text-xs text-text-muted mb-2">
            속성 <span className="opacity-70">· 비워도 됩니다</span>
          </p>
          <div className="mb-4">
            <SubLevelEditor levels={levels} onChange={setLevels} history={history} />
          </div>
          </>
        )}

        <div className="mb-4">
          <p className="text-xs text-text-muted mb-2">
            처음 입고 <span className="opacity-70">· 개수를 비워 두면 기록하지 않습니다</span>
          </p>
          <div className="flex flex-wrap items-start gap-2">
            <input type="date" aria-label="입고 날짜" value={inDate} onChange={(e) => setInDate(e.target.value)} className="w-40 rounded-lg border border-border px-3 py-2 text-sm outline-none focus:border-primary bg-bg" />
            <QtyInput label="입고" id="bom-reg-in-qty" value={inQty} onChange={setInQty} className="min-w-0 flex-1" />
          </div>
        </div>

        {error && <p className="text-sm text-danger mb-3">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-border px-4 py-2 text-sm hover:bg-bg">
            취소
          </button>
          {dupCode && (
            <button type="button" onClick={() => void linkExisting()} disabled={busy} className="rounded-lg border border-primary px-4 py-2 text-sm font-semibold text-primary hover:bg-tile-blue disabled:opacity-60">
              기존 자재 {dupCode}에 연결
            </button>
          )}
          <button type="submit" disabled={busy} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">
            {busy ? "등록 중..." : "등록하고 BOM에 연결"}
          </button>
        </div>
      </form>
    </div>
  );
}
