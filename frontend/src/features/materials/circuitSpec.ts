/**
 * 회로부품 표준 칸 (BOM 엑셀 표와 같은 틀): Item · 파트명 · 유형 · 전압 · Value · 패키지 · Tolerance · 제조사.
 * 서버(backend/app/services/material_spec.py)와 같은 규칙으로 값·허용오차를 읽어, 엑셀의 값과 자재의 값을 같은 값끼리 맞춘다.
 */
export interface MaterialSpec {
  item: string | null;
  part_name: string | null;
  cap_type: string | null;
  voltage: string | null;
  value: string | null;
  package: string | null;
  tolerance: string | null;
  maker: string | null;
}
export type SpecField = Exclude<keyof MaterialSpec, "item">;

export const EMPTY_SPEC: MaterialSpec = { item: null, part_name: null, cap_type: null, voltage: null, value: null, package: null, tolerance: null, maker: null };

/** 엑셀에 나온 Item 순서. 목록에 없는 새 Item 은 직접 적을 수 있다. */
export const SPEC_ITEMS = ["IC", "TR", "FET", "Diode", "LED", "Connector", "Pogo Pin", "IND", "CAP", "resistor"];

export const SPEC_LABELS: Record<SpecField, string> = {
  part_name: "파트명",
  cap_type: "유형",
  voltage: "전압",
  value: "Value",
  package: "패키지",
  tolerance: "Tolerance",
  maker: "제조사",
};
export const SPEC_PLACEHOLDERS: Record<SpecField, string> = {
  part_name: "예: MC96F8216SUBN(T)",
  cap_type: "예: X5R, X7R",
  voltage: "예: 10V",
  value: "예: 100nF, 4.7KΩ",
  package: "예: 0603",
  tolerance: "예: 5%",
  maker: "예: MURATA",
};

const FIELDS_BY_ITEM: Record<string, SpecField[]> = {
  CAP: ["value", "package", "cap_type", "voltage", "tolerance", "maker", "part_name"],
  resistor: ["value", "package", "tolerance", "maker", "part_name"],
  IND: ["part_name", "value", "package", "tolerance", "maker"],
};
const DEFAULT_FIELDS: SpecField[] = ["part_name", "package", "maker"];
/** 입력칸: 고른 Item 에 필요한 칸만 이 순서로 보인다. */
export const specFields = (item: string | null): SpecField[] => FIELDS_BY_ITEM[canonicalItem(item)] ?? DEFAULT_FIELDS;
/** 표(목록·BOM)에 늘 보이는 열 순서: 엑셀과 같다. */
export const SPEC_COLUMNS: SpecField[] = ["part_name", "cap_type", "voltage", "value", "package", "tolerance", "maker"];

const ALIASES: Record<string, string> = {
  ic: "IC", tr: "TR", transistor: "TR", 트랜지스터: "TR", fet: "FET", mosfet: "FET",
  diode: "Diode", 다이오드: "Diode", zener: "Diode", led: "LED",
  connector: "Connector", conn: "Connector", 커넥터: "Connector",
  "pogo pin": "Pogo Pin", pogopin: "Pogo Pin", pogo: "Pogo Pin", 포고핀: "Pogo Pin",
  ind: "IND", inductor: "IND", 인덕터: "IND",
  cap: "CAP", capacitor: "CAP", 콘덴서: "CAP", 캐패시터: "CAP", mlcc: "CAP", tantal: "CAP", tantalum: "CAP",
  resistor: "resistor", resister: "resistor", res: "resistor", 저항: "resistor",
};
export function canonicalItem(raw: string | null | undefined): string {
  const s = (raw ?? "").trim();
  return ALIASES[s.toLowerCase()] ?? s;
}

// ───────── 값(저항 Ω · 커패시터 F · 인덕터 H) 읽기 ─────────
export interface ParsedValue {
  kind: "R" | "C" | "L";
  v: number;
}
const NUM = "(\\d+(?:\\.\\d+)?)";
const RES_PLAIN = new RegExp(`^${NUM}([KM]?)(?:Ω|옴|ohms?)?$`, "i");
const RES_CODE = /^(\d*)([RKM])(\d*)$/i; // 4K7, 1K00, 2R2, 100R, 1M0
const CAP = new RegExp(`^${NUM}([pnuµμm])F$`, "i");
const IND = new RegExp(`^${NUM}([nuµμm])H$`, "i");
const PREFIX: Record<string, number> = { p: 1e-12, n: 1e-9, u: 1e-6, µ: 1e-6, μ: 1e-6, m: 1e-3 };
const MULT: Record<string, number> = { "": 1, K: 1e3, M: 1e6, R: 1 };

export function parseValue(raw: string | null | undefined): ParsedValue | null {
  const s = (raw ?? "").replace(/\s+/g, "").replace(/Ω/g, "Ω");
  if (!s) return null;
  let m = CAP.exec(s);
  if (m) return { kind: "C", v: Number(m[1]) * PREFIX[m[2].toLowerCase()] };
  m = IND.exec(s);
  if (m) return { kind: "L", v: Number(m[1]) * PREFIX[m[2].toLowerCase()] };
  m = RES_PLAIN.exec(s);
  if (m) return { kind: "R", v: Number(m[1]) * MULT[m[2].toUpperCase()] };
  m = RES_CODE.exec(s.replace(/(Ω|옴|ohms?)$/i, ""));
  if (m && (m[1] || m[3])) return { kind: "R", v: Number(m[3] ? `${m[1] || "0"}.${m[3]}` : m[1] || "0") * MULT[m[2].toUpperCase()] };
  return null;
}

/** 같은 값이면 true (4K7 = 4.7KΩ = 4700, 100nF = 0.1uF). 읽을 수 없는 값은 글자가 같을 때만. */
export function sameValue(a: string | null | undefined, b: string | null | undefined): boolean {
  const pa = parseValue(a);
  const pb = parseValue(b);
  if (pa && pb) return pa.kind === pb.kind && Math.abs(pa.v - pb.v) <= 1e-9 * Math.max(Math.abs(pa.v), Math.abs(pb.v), 1e-15);
  return (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase() && !!(a ?? "").trim();
}

/** 0.05 · 5 · 5% → "5%" (엑셀의 0.05 는 5%). 숫자가 아니면 그대로. */
export function normTolerance(raw: string | null | undefined): string {
  const s = (raw ?? "").replace(/\s+/g, "");
  if (!s) return "";
  if (!/^\d+(?:\.\d+)?%?$/.test(s)) return s;
  let n = Number(s.replace("%", ""));
  if (!s.includes("%") && n < 1) n *= 100;
  return `${Math.round(n * 100) / 100}%`;
}

/** 전압 글자에서 숫자 (10V → 10). 없으면 null. */
export const voltageNum = (raw: string | null | undefined): number | null => {
  const m = /^(\d+(?:\.\d+)?)\s*V?$/i.exec((raw ?? "").trim());
  return m ? Number(m[1]) : null;
};

// 칩 크기: 인치 코드 ↔ 미리 코드 (0603 = 1608). 엑셀은 어느 쪽으로도 적는다.
const SIZE_PAIRS: [string, string][] = [["0201", "0603"], ["0402", "1005"], ["0603", "1608"], ["0805", "2012"], ["1206", "3216"], ["1210", "3225"], ["1812", "4532"], ["2010", "5025"], ["2512", "6432"]];
const SIZE_ID = new Map<string, string>(SIZE_PAIRS.flatMap(([inch, mm]) => [[inch, inch] as const, [mm, inch] as const]));
// 0603 은 인치 코드이면서 (0201 의) 미리 코드이기도 해서, 쓰인 숫자 그대로도 함께 비교한다.
export function packageKeys(raw: string | null | undefined): Set<string> {
  const keys = new Set<string>();
  for (const tok of (raw ?? "").toUpperCase().split(/[\s/,]+/).filter(Boolean)) {
    keys.add(tok);
    const id = SIZE_ID.get(tok);
    if (id) keys.add(id);
  }
  return keys;
}
export const samePackage = (a: string | null | undefined, b: string | null | undefined): boolean => {
  const ka = packageKeys(a);
  return [...packageKeys(b)].some((k) => ka.has(k));
};

// ───────── BOM 엑셀 한 줄 → 표준 칸 ─────────
const COLUMN_NAMES: Record<keyof MaterialSpec, string[]> = {
  item: ["item"],
  part_name: ["파트명", "part", "part number"],
  cap_type: ["유형", "type"],
  voltage: ["전압", "voltage"],
  value: ["value", "값"],
  package: ["패키지", "package"],
  tolerance: ["tolerance", "허용오차"],
  maker: ["제조사", "maker", "manufacturer"],
};

/** 엑셀의 줄마다 표준 칸을 만든다. Item 은 첫 줄에만 적는 양식이라 비어 있으면 위의 Item 을 이어받는다 (IC 아래 U3 도 IC). */
export function sheetSpecs(columns: string[], rows: string[][]): MaterialSpec[] {
  const idx = (k: keyof MaterialSpec) => columns.findIndex((c) => COLUMN_NAMES[k].includes(c.trim().toLowerCase()));
  const cols = Object.fromEntries((Object.keys(COLUMN_NAMES) as (keyof MaterialSpec)[]).map((k) => [k, idx(k)])) as Record<keyof MaterialSpec, number>;
  let lastItem = "";
  return rows.map((row) => {
    const get = (k: keyof MaterialSpec) => (cols[k] < 0 ? "" : (row[cols[k]] ?? "").trim());
    const own = canonicalItem(get("item"));
    if (own) lastItem = own;
    const clean = (s: string) => (s && s !== "-" ? s : null);
    return {
      item: lastItem || null,
      part_name: clean(get("part_name")),
      cap_type: clean(get("cap_type")),
      voltage: clean(get("voltage")),
      value: clean(get("value")),
      package: clean(get("package")),
      tolerance: clean(normTolerance(get("tolerance"))),
      maker: clean(get("maker")),
    };
  });
}
