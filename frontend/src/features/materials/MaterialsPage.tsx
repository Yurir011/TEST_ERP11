import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { MainLayout } from "../../components/layout/MainLayout";
import { useDialog } from "../../components/ui/dialog/useDialog";
import { useAuth } from "../../context/useAuth";
import { ApiError, apiGet, apiPost } from "../../lib/api";
import { isAdminRole } from "../../lib/auth";
import { logDebug, logError } from "../../lib/logger";
import { BulkLevelsModal } from "./BulkLevelsModal";
import { CodeText } from "./CodeText";
import { SPEC_COLUMNS, SPEC_ITEMS, SPEC_LABELS, canonicalItem, parseValue, specFields, type SpecField } from "./circuitSpec";
import { NewMaterialButton } from "./NewMaterialButton";
import { LIST_TABS, formatQtyPerReel, matchKeyword, matchTab, type ListTab, type Material } from "./types";

/** 열 폭(px): 모든 분류 표가 같은 열에 같은 폭을 써서 줄이 맞는다 */
const SPEC_COL_WIDTH: Record<SpecField, number> = { part_name: 260, cap_type: 90, voltage: 80, value: 120, package: 90, tolerance: 90, maker: 140 };
function tableMinWidth(specCols: SpecField[] | null, depth: number): number {
  const fixed = 48 + 144 + 120;
  return fixed + (specCols ? specCols.reduce((sum, c) => sum + SPEC_COL_WIDTH[c], 0) : depth * 120 + 240);
}

/** 자재관리 목록 (시안 B-2): 품목 코드 · 품명 · 분류(속성) · 개수 네 칸만 보여 준다. 위 탭으로 걸러 보고, 코드·품명·속성으로 찾는다. 행을 누르면 상세(입출고 기록)로 간다.
 *  앞의 체크박스로 여러 자재를 골라 분류를 한꺼번에 바꾸거나(직원 누구나), 한꺼번에 삭제할 수 있다(대표만). Shift+클릭으로 범위 선택. */
const collator = new Intl.Collator("ko", { numeric: true, sensitivity: "base" });

const LEVEL_HEADS = ["중분류", "소분류"];

/** 분류 경로를 단계별로 비교 (대분류 → 중분류 → ...). 단계가 없는 쪽이 앞에 온다. */
function compareLevels(a: string[], b: string[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] === undefined) return -1;
    if (b[i] === undefined) return 1;
    const c = collator.compare(a[i], b[i]);
    if (c) return c;
  }
  return 0;
}

/** 표준 칸으로 적힌 자재끼리: Item 순서(엑셀) → 값 크기(작은 것부터) → 패키지 → 허용오차 → 제조사. 한쪽이라도 예전 방식이면 null (예전 비교를 쓴다). */
function compareSpec(a: Material, b: Material): number | null {
  if (!a.spec || !b.spec) return null;
  const rank = (m: Material) => {
    const i = SPEC_ITEMS.indexOf(canonicalItem(m.spec!.item));
    return i < 0 ? SPEC_ITEMS.length : i;
  };
  const byItem = rank(a) - rank(b) || collator.compare(a.spec.item ?? "", b.spec.item ?? "");
  if (byItem) return byItem;
  const pa = parseValue(a.spec.value);
  const pb = parseValue(b.spec.value);
  if (pa && pb && pa.kind === pb.kind && pa.v !== pb.v) return pa.v - pb.v;
  return (
    collator.compare(a.spec.part_name ?? a.spec.value ?? "", b.spec.part_name ?? b.spec.value ?? "") ||
    collator.compare(a.spec.package ?? "", b.spec.package ?? "") ||
    collator.compare(a.spec.tolerance ?? "", b.spec.tolerance ?? "") ||
    collator.compare(a.spec.maker ?? "", b.spec.maker ?? "")
  );
}

export function MaterialsPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const dialog = useDialog();
  const isAdmin = !!user && isAdminRole(user.role);
  const [rows, setRows] = useState<Material[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<ListTab>("all");
  const [keyword, setKeyword] = useState("");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [lastClicked, setLastClicked] = useState<number | null>(null);
  const [levelsOpen, setLevelsOpen] = useState(false);

  const load = useCallback(() => {
    logDebug("Materials", "자재 목록 조회 시작");
    return apiGet<Material[]>("/api/materials")
      .then((r) => {
        logDebug("Materials", `자재 목록 조회 성공: ${r.length}건`);
        setRows(r);
        setSelected((prev) => new Set([...prev].filter((id) => r.some((m) => m.id === id)))); // 사라진 자재는 선택에서도 뺀다
      })
      .catch((err) => {
        logError("Materials", "자재 목록 조회 실패", err);
        setError(err instanceof ApiError ? err.message : "자재 목록을 불러오지 못했습니다.");
      });
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const counts = useMemo(() => Object.fromEntries(LIST_TABS.map((t) => [t.key, (rows ?? []).filter((m) => matchTab(m, t.key)).length])), [rows]);
  // 분류(대분류 → 중분류 → ...) 순으로 묶고, 같은 분류 안에서는 이름 사전식(가나다·ABC, 숫자는 크기순: "저항 2" 다음에 "저항 10") 정렬. 이름이 같으면 코드순
  const shown = useMemo(
    () =>
      (rows ?? [])
        .filter((m) => matchTab(m, tab) && matchKeyword(m, keyword))
        .sort((a, b) => (compareSpec(a, b) ?? (compareLevels(a.sub_levels, b.sub_levels) || collator.compare(a.name, b.name))) || a.code.localeCompare(b.code)),
    [rows, tab, keyword],
  );
  // 대분류마다 카드 하나. 카드 안에는 중분류·소분류(더 깊으면 그 아래 단계도)를 칸마다 그대로 적는다 (합치지 않는다)
  const groups = useMemo(() => {
    const out: { key: string; label: string; items: Material[]; depth: number }[] = [];
    for (const m of shown) {
      const key = m.spec?.item ? `item:${canonicalItem(m.spec.item)}` : (m.sub_levels[0] ?? "");
      const last = out[out.length - 1];
      if (last && last.key === key) last.items.push(m);
      else out.push({ key, label: key.startsWith("item:") ? key.slice(5) : key || "분류 없음", items: [m], depth: 2 });
    }
    for (const g of out) g.depth = Math.max(2, ...g.items.map((m) => m.sub_levels.length - 1));
    return out;
  }, [shown]);

  const shownIds = shown.map((m) => m.id);
  const selectedInView = shownIds.filter((id) => selected.has(id)).length;
  const allInView = shownIds.length > 0 && selectedInView === shownIds.length;
  const targets = (rows ?? []).filter((m) => selected.has(m.id));

  const toggleRow = (id: number, checked: boolean, shift: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      let ids = [id];
      if (shift && lastClicked !== null) {
        const a = shownIds.indexOf(lastClicked);
        const b = shownIds.indexOf(id);
        if (a >= 0 && b >= 0) ids = shownIds.slice(Math.min(a, b), Math.max(a, b) + 1);
      }
      ids.forEach((i) => (checked ? next.add(i) : next.delete(i)));
      return next;
    });
    setLastClicked(id);
  };

  const toggleAll = (checked: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      shownIds.forEach((i) => (checked ? next.add(i) : next.delete(i)));
      return next;
    });

  const deleteSelected = async () => {
    if (targets.length === 0) return;
    const withStock = targets.filter((m) => m.current_qty !== 0).length;
    const names = targets.slice(0, 5).map((m) => `· ${m.name} (${m.code})`).join("\n") + (targets.length > 5 ? `\n… 외 ${targets.length - 5}개` : "");
    const warn = withStock > 0 ? `\n\n재고가 남아 있는 자재가 ${withStock}개 포함되어 있습니다.` : "";
    const message = `자재 ${targets.length}개를 삭제할까요?\n\n${names}${warn}\n\n입출고 기록도 모두 함께 지워지고 되돌릴 수 없습니다.`;
    if (!(await dialog.confirm(message, { okLabel: `${targets.length}개 삭제`, danger: true }))) return;
    try {
      logDebug("Materials", `일괄 삭제 시도: ${targets.length}건`);
      await apiPost("/api/materials/bulk-delete", { ids: targets.map((m) => m.id) });
      logDebug("Materials", `일괄 삭제 성공: ${targets.length}건`);
      setSelected(new Set());
      setLastClicked(null);
      await load();
    } catch (err) {
      logError("Materials", "일괄 삭제 실패", err);
      dialog.notifyError(err instanceof ApiError ? err.message : "삭제하지 못했습니다.");
      await load(); // 이미 지워진 자재가 섞여 있었을 수 있으니 목록을 다시 맞춘다
    }
  };

  const btn = "rounded-lg border border-border bg-surface px-3 py-1.5 hover:bg-bg";

  // 열: 값이 하나라도 적힌 칸 + 그 Item 에 쓰는 칸. 모든 분류 표가 같은 열·같은 폭을 써서 표마다 줄이 맞는다.
  // CAP·resistor 의 파트명은 선택 칸이라 적은 자재가 있을 때만 보인다 (아무 데도 없는 열은 보이지 않는다)
  const unionSpecCols: SpecField[] = SPEC_COLUMNS.filter((c) =>
    groups.some((g) => g.items.every((m) => m.spec) && g.items.some((m) => !!m.spec![c] || (specFields(m.spec!.item).includes(c) && !(c === "part_name" && ["CAP", "resistor"].includes(canonicalItem(m.spec!.item)))))),
  );

  return (
    <MainLayout
      title="자재관리"
      description="회로부품·사출물·부자재·포장재·소모품의 현재 개수와 입고·출고를 관리합니다."
      actions={<NewMaterialButton />}
    >
      <div className="flex flex-wrap items-center gap-2 mb-3">
        {LIST_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            aria-pressed={tab === t.key}
            className={`rounded-full border px-4 py-1.5 text-sm ${tab === t.key ? "border-primary bg-tile-blue text-tile-blue-fg font-semibold" : "border-border text-text-muted hover:bg-bg"}`}
          >
            {t.label} <span className="text-xs opacity-70">{counts[t.key]}</span>
          </button>
        ))}
        <input
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          placeholder="코드·품명·속성 검색"
          aria-label="자재 검색"
          className="ml-auto w-64 rounded-lg border border-border px-3 py-2 text-sm outline-none focus:border-primary bg-surface"
        />
      </div>

      {error && <p className="text-sm text-danger mb-3">{error}</p>}

      {selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 mb-3 rounded-xl border border-primary bg-tile-blue px-4 py-2.5 text-sm">
          <span className="text-tile-blue-fg mr-1">
            <strong>{selected.size}</strong>개 선택됨
          </span>
          {!allInView && shownIds.length > 0 && (
            <button type="button" onClick={() => toggleAll(true)} className={btn}>
              현재 목록 모두 선택
            </button>
          )}
          <span className="flex-1" />
          <button type="button" onClick={() => setSelected(new Set())} className={btn}>
            선택 해제
          </button>
          <button type="button" onClick={() => setLevelsOpen(true)} className={btn}>
            분류 변경
          </button>
          {isAdmin && (
            <button type="button" onClick={() => void deleteSelected()} className="rounded-lg bg-danger px-3 py-1.5 font-semibold text-white hover:opacity-90">
              선택 삭제
            </button>
          )}
        </div>
      )}

      {rows === null && !error && <p className="py-10 text-center text-sm text-text-muted">불러오는 중...</p>}
      {rows !== null && shown.length === 0 && (
        <p className="py-10 text-center text-sm text-text-muted">
          {rows.length === 0 ? "등록된 자재가 없습니다. [자재 등록]으로 추가해 주세요." : "조건에 맞는 자재가 없습니다."}
        </p>
      )}

      {shown.length > 0 && (
        <label className="flex items-center gap-2 mb-2 px-1 text-sm text-text-muted w-fit cursor-pointer">
          <input
            type="checkbox"
            aria-label="현재 목록 전체 선택"
            checked={allInView}
            ref={(el) => {
              if (el) el.indeterminate = selectedInView > 0 && !allInView;
            }}
            onChange={(e) => toggleAll(e.target.checked)}
          />
          전체 선택 <span className="text-xs">({shown.length}개)</span>
        </label>
      )}

      <div className="flex flex-col gap-3">
        {groups.map((g) => {
          const ids = g.items.map((m) => m.id);
          const picked = ids.filter((id) => selected.has(id)).length;
          const total = g.items.reduce((sum, m) => sum + m.current_qty, 0);
          const specTable = g.items.every((m) => m.spec);
          const specCols: SpecField[] = specTable ? unionSpecCols : [];
          return (
            <section key={g.key || "(none)"} className="bg-surface border border-border rounded-2xl overflow-hidden">
              <header className="flex flex-wrap items-center gap-3 px-4 py-2.5 bg-bg border-b border-border">
                <input
                  type="checkbox"
                  aria-label={`${g.label} 분류 전체 선택`}
                  checked={picked === ids.length}
                  ref={(el) => {
                    if (el) el.indeterminate = picked > 0 && picked < ids.length;
                  }}
                  onChange={(e) => {
                    setSelected((prev) => {
                      const next = new Set(prev);
                      ids.forEach((id) => (e.target.checked ? next.add(id) : next.delete(id)));
                      return next;
                    });
                  }}
                />
                <h2 className="font-bold text-sm">{g.label}</h2>
                <span className="ml-auto text-xs text-text-muted tabular-nums">
                  {g.items.length}개 자재 · 합계 {total.toLocaleString("ko-KR")}개
                </span>
              </header>
              <div className="overflow-x-auto">
                <table className="w-full text-sm table-fixed" style={{ minWidth: tableMinWidth(specTable ? specCols : null, g.depth) }}>
                  <colgroup>
                    <col style={{ width: 48 }} />
                    <col style={{ width: 144 }} />
                    {specTable ? specCols.map((c) => <col key={c} style={{ width: SPEC_COL_WIDTH[c] }} />) : Array.from({ length: g.depth }, (_, d) => <col key={d} style={{ width: 120 }} />)}
                    {!specTable && <col style={{ width: 240 }} />}
                    <col style={{ width: 120 }} />
                  </colgroup>
                  <thead className="text-text-muted text-xs">
                    <tr className="border-b border-border">
                      <th className="py-2.5 pl-4 pr-0 w-12 min-w-12" />
                      <th className="py-2.5 px-3 font-medium whitespace-nowrap text-center w-36 min-w-36">품목 코드</th>
                      {specTable
                        ? specCols.map((c) => (
                            <th key={c} className="py-2.5 px-5 font-medium whitespace-nowrap text-center">
                              {SPEC_LABELS[c]}
                            </th>
                          ))
                        : Array.from({ length: g.depth }, (_, d) => (
                            <th key={d} className="py-2.5 px-5 font-medium whitespace-nowrap text-center">
                              {LEVEL_HEADS[d] ?? `${d + 2}단계 분류`}
                            </th>
                          ))}
                      {!specTable && <th className="py-2.5 px-5 font-medium text-left">품명</th>}
                      <th className="py-2.5 px-5 font-medium text-right whitespace-nowrap">개수</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.items.map((m) => (
                      <tr
                        key={m.id}
                        onClick={() => navigate(`/materials/${m.id}`)}
                        className={`border-b border-border last:border-0 cursor-pointer hover:bg-bg ${selected.has(m.id) ? "bg-tile-blue" : ""}`}
                      >
                        {/* 칸 전체(체크박스 둘레 포함)를 눌러도 체크된다 */}
                        <td
                          className="py-3 pl-4 pr-0 w-12 min-w-12 cursor-pointer"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleRow(m.id, !selected.has(m.id), e.shiftKey);
                          }}
                        >
                          <input
                            type="checkbox"
                            aria-label={`${m.name} 선택`}
                            checked={selected.has(m.id)}
                            onChange={() => undefined}
                          />
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap text-center w-36 min-w-36">
                          <CodeText code={m.code} />
                        </td>
                        {specTable ? (
                          specCols.map((c) => {
                            const main = c === (m.spec!.value ? "value" : "part_name"); // Value 가 있으면 Value 를, 없으면 파트명을 굵게
                            return (
                              <td key={c} className={`py-3 px-5 text-center [overflow-wrap:anywhere] ${main ? "font-semibold text-text" : "text-text-muted"}`}>
                                {m.spec![c] || <span className="opacity-60">-</span>}
                              </td>
                            );
                          })
                        ) : (
                          <>
                            {Array.from({ length: g.depth }, (_, d) => (
                              <td key={d} className="py-3 px-5 text-center text-text-muted [overflow-wrap:anywhere]">
                                {m.sub_levels[d + 1] || <span className="opacity-60">-</span>}
                              </td>
                            ))}
                            <td className="py-3 px-5 text-left font-semibold [overflow-wrap:anywhere]">{m.name}</td>
                          </>
                        )}
                        <td className="py-3 px-5 text-right font-bold tabular-nums whitespace-nowrap">{formatQtyPerReel(m.current_qty, m.current_reels)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          );
        })}
      </div>

      {levelsOpen && (
        <BulkLevelsModal
          targets={targets}
          onClose={() => setLevelsOpen(false)}
          onSaved={() => {
            setLevelsOpen(false);
            setSelected(new Set());
            setLastClicked(null);
            void load();
          }}
        />
      )}
    </MainLayout>
  );
}
