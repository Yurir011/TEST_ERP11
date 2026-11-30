import { useId } from "react";
import { SPEC_ITEMS, SPEC_LABELS, SPEC_PLACEHOLDERS, canonicalItem, specFields, type MaterialSpec, type SpecField } from "./circuitSpec";
import type { Material } from "./types";

const inputCls = "rounded-lg border border-border px-3 py-2.5 text-base sm:text-sm outline-none focus:border-primary bg-bg w-full";

/** 자재 목록에서 칸마다 이전에 쓴 값들(많이 쓴 순)을 모아, 입력칸 아래 제안으로 쓴다. */
export function specSuggestions(materials: Material[]): Partial<Record<SpecField, string[]>> {
  const out: Partial<Record<SpecField, string[]>> = {};
  for (const f of ["package", "tolerance", "cap_type", "voltage", "maker"] as SpecField[]) {
    const counts = new Map<string, number>();
    for (const m of materials) {
      const v = m.spec?.[f];
      if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    out[f] = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([v]) => v);
  }
  return out;
}

/** 이 칸들로 적었을 때의 품명·분류 (서버가 만드는 것과 같은 규칙, 미리보기용) */
export function previewNameLevels(spec: MaterialSpec): { name: string; levels: string[] } {
  const levels = [canonicalItem(spec.item), ...(["package", "tolerance", "cap_type", "voltage", "maker"] as SpecField[]).map((k) => (spec[k] ?? "").trim())].filter(Boolean);
  return { name: (spec.part_name ?? "").trim() || (spec.value ?? "").trim(), levels };
}

/**
 * 회로부품 입력칸 (BOM 엑셀 표와 같은 틀): Item 을 고르면 그 부품에 필요한 칸만 엑셀 순서로 나온다.
 * Item 은 엑셀의 목록에서 고르고, 목록에 없으면 직접 적는다. 값(Value)·허용오차·전압은 저장할 때 표준 표기로 통일된다 (0.1uF → 100nF, 4K7 → 4.7KΩ).
 */
export function CircuitSpecFields({ spec, onChange, suggest = {} }: { spec: MaterialSpec; onChange: (next: MaterialSpec) => void; suggest?: Partial<Record<SpecField, string[]>> }) {
  const uid = useId();
  const item = canonicalItem(spec.item);
  const custom = !!item && !SPEC_ITEMS.includes(item);
  const set = (k: keyof MaterialSpec, v: string) => onChange({ ...spec, [k]: v || null });

  return (
    <div className="space-y-4">
      <div>
        <p className="text-xs text-text-muted mb-2">Item</p>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Item">
          {SPEC_ITEMS.map((it) => (
            <button
              key={it}
              type="button"
              role="radio"
              aria-checked={item === it}
              onClick={() => onChange({ ...spec, item: it })}
              className={`rounded-full border px-3.5 py-1 text-sm ${item === it ? "bg-primary border-primary text-white font-semibold" : "border-border bg-bg text-text hover:bg-surface"}`}
            >
              {it}
            </button>
          ))}
          <input
            aria-label="다른 Item 직접 입력"
            placeholder="다른 Item 직접 입력"
            value={custom ? (spec.item ?? "") : ""}
            onChange={(e) => onChange({ ...spec, item: e.target.value || null })}
            maxLength={40}
            className="w-44 rounded-full border border-border bg-bg px-3.5 py-1 text-sm outline-none focus:border-primary"
          />
        </div>
      </div>

      {item && (
        <div className="grid gap-3 sm:grid-cols-2">
          {specFields(item).map((f) => (
            <div key={f}>
              <label htmlFor={`${uid}-${f}`} className="block text-xs text-text-muted mb-1.5">
                {SPEC_LABELS[f]}
              </label>
              <input
                id={`${uid}-${f}`}
                list={suggest[f]?.length ? `${uid}-${f}-list` : undefined}
                value={spec[f] ?? ""}
                onChange={(e) => set(f, e.target.value)}
                placeholder={SPEC_PLACEHOLDERS[f]}
                maxLength={f === "part_name" ? 200 : 80}
                autoComplete="off"
                className={inputCls}
              />
              {suggest[f]?.length ? (
                <datalist id={`${uid}-${f}-list`}>
                  {suggest[f]!.slice(0, 60).map((v) => (
                    <option key={v} value={v} />
                  ))}
                </datalist>
              ) : null}
            </div>
          ))}
        </div>
      )}
      {!item && <p className="text-xs text-text-muted">Item 을 고르면 그 부품에 필요한 칸이 나타납니다.</p>}
    </div>
  );
}
