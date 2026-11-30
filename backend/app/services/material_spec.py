"""회로부품 자재의 표준 구분 (BOM 엑셀 표와 같은 틀).

BOM 엑셀의 열 = Item · 파트명 · 유형 · 전압 · Value · 패키지 · Tolerance · 제조사.
자재는 이 칸들(spec)로 적고, 품명(name)과 분류(sub_levels)는 이 칸들에서 자동으로 만든다 (검색·목록·BOM 연결이 그대로 동작하도록).
"""
import re
from decimal import Decimal, InvalidOperation

# 엑셀에 나온 Item. 목록에 없는 새 Item 은 그대로 적을 수 있다 (자주 쓰면 여기에 추가).
ITEMS = ["IC", "TR", "FET", "Diode", "LED", "Connector", "Pogo Pin", "IND", "CAP", "resistor"]

_ALIASES = {
    "ic": "IC",
    "tr": "TR", "transistor": "TR", "트랜지스터": "TR",
    "fet": "FET", "mosfet": "FET",
    "diode": "Diode", "다이오드": "Diode", "zener": "Diode",
    "led": "LED",
    "connector": "Connector", "conn": "Connector", "커넥터": "Connector",
    "pogo pin": "Pogo Pin", "pogopin": "Pogo Pin", "pogo": "Pogo Pin", "포고핀": "Pogo Pin",
    "ind": "IND", "inductor": "IND", "인덕터": "IND",
    "cap": "CAP", "capacitor": "CAP", "콘덴서": "CAP", "캐패시터": "CAP", "mlcc": "CAP", "tantal": "CAP", "tantalum": "CAP",
    "resistor": "resistor", "resister": "resistor", "res": "resistor", "저항": "resistor",
}

# Item 별로 입력하는 칸 (화면에 보이는 순서). 여기에 없는 Item 은 DEFAULT_FIELDS.
FIELDS_BY_ITEM: dict[str, list[str]] = {
    "CAP": ["value", "package", "cap_type", "voltage", "tolerance", "maker", "part_name"],
    "resistor": ["value", "package", "tolerance", "maker", "part_name"],
    "IND": ["part_name", "value", "package", "tolerance", "maker"],
}
DEFAULT_FIELDS = ["part_name", "package", "maker"]
VALUE_ITEMS = {"CAP", "resistor"}  # 이 Item 은 Value 가 필수 (나머지는 파트명이 필수, IND 는 둘 중 하나)


def canonical_item(raw: str | None) -> str:
    s = (raw or "").strip()
    return _ALIASES.get(s.lower(), s)


# ───────── Value (저항 Ω · 커패시터 F · 인덕터 H) 읽기·쓰기 ─────────
# 저항: 4K7 · 1K00 · 100R · 2R2 · 750옴 · 4.7KΩ · 0Ω · 4700   커패시터: 100nF · 0.1uF · 2.4pF   인덕터: 2.2uH
_NUM = r"(\d+(?:\.\d+)?)"
_RES_CODE = re.compile(r"^(\d*)([RKM])(\d*)$", re.I)  # 4K7, 1K00, 2R2, 100R, 1M0
_RES_PLAIN = re.compile(rf"^{_NUM}\s*([KM]?)\s*(?:Ω|옴|ohms?)?$", re.I)
_UNIT_MULT = {"p": Decimal("1e-12"), "n": Decimal("1e-9"), "u": Decimal("1e-6"), "µ": Decimal("1e-6"), "μ": Decimal("1e-6"), "m": Decimal("1e-3")}
_CAP = re.compile(rf"^{_NUM}\s*([pnuµμm])\s*F$", re.I)
_IND = re.compile(rf"^{_NUM}\s*([nuµμm])\s*H$", re.I)


def parse_value(raw: str | None) -> tuple[str, Decimal] | None:
    """값 글자를 (종류, 숫자)로. 종류는 "R"(옴) / "C"(패럿) / "L"(헨리). 알 수 없으면 None."""
    s = (raw or "").strip().replace(" ", "").replace("Ω", "Ω")
    if not s:
        return None
    try:
        m = _CAP.match(s)
        if m:
            return "C", Decimal(m.group(1)) * _UNIT_MULT[m.group(2).lower()]
        m = _IND.match(s)
        if m:
            return "L", Decimal(m.group(1)) * _UNIT_MULT[m.group(2).lower()]
        m = _RES_PLAIN.match(s)
        if m:
            return "R", Decimal(m.group(1)) * {"": 1, "K": 1000, "M": 1000000}[m.group(2).upper()]
        body = re.sub(r"(Ω|옴|ohms?)$", "", s, flags=re.I)
        m = _RES_CODE.match(body)
        if m and (m.group(1) or m.group(3)):  # 4K7, 1K00, 100R, R47 (숫자가 하나는 있어야 한다)
            head, letter, tail = m.group(1) or "0", m.group(2).upper(), m.group(3)
            mult = {"R": 1, "K": 1000, "M": 1000000}[letter]
            return "R", Decimal(f"{head}.{tail}" if tail else head) * mult
    except InvalidOperation:
        return None
    return None


def _fmt(x: Decimal) -> str:
    s = format(x.normalize(), "f")
    return s.rstrip("0").rstrip(".") if "." in s else s


def format_value(kind: str, v: Decimal) -> str:
    """엑셀 표기로: 4.7KΩ · 750Ω · 100nF · 2.2uF · 2.2uH."""
    if kind == "R":
        if v >= 1_000_000:
            return f"{_fmt(v / 1_000_000)}MΩ"
        if v >= 1000:
            return f"{_fmt(v / 1000)}KΩ"
        return f"{_fmt(v)}Ω"
    steps = [(Decimal("1e-6"), "u"), (Decimal("1e-9"), "n"), (Decimal("1e-12"), "p")] if kind == "C" else [(Decimal("1e-3"), "m"), (Decimal("1e-6"), "u"), (Decimal("1e-9"), "n")]
    unit = "F" if kind == "C" else "H"
    for base, prefix in steps:
        if v >= base:
            return f"{_fmt(v / base)}{prefix}{unit}"
    base, prefix = steps[-1]
    return f"{_fmt(v / base)}{prefix}{unit}"


def normalize_value(raw: str | None) -> str | None:
    """값을 엑셀 표기로 통일한다. 읽을 수 없으면 적은 그대로(앞뒤 공백만 정리)."""
    s = (raw or "").strip()
    if not s:
        return None
    parsed = parse_value(s)
    return format_value(*parsed) if parsed else s


def normalize_tolerance(raw: str | None) -> str | None:
    """0.05 · 5 · 5% → 5%. 글자가 섞이면 그대로."""
    s = (raw or "").strip().replace(" ", "")
    if not s:
        return None
    m = re.match(r"^\d+(?:\.\d+)?%?$", s)
    if not m:
        return s
    num = Decimal(s.rstrip("%"))
    if "%" not in s and num < 1:  # 엑셀의 0.05 → 5% (1 이상은 이미 퍼센트 숫자)
        num = num * 100
    return f"{_fmt(num)}%"


def normalize_voltage(raw: str | None) -> str | None:
    s = (raw or "").strip().replace(" ", "")
    if not s:
        return None
    m = re.match(r"^(\d+(?:\.\d+)?)V?$", s, re.I)
    return f"{m.group(1)}V" if m else s


_SPEC_KEYS = ("item", "part_name", "cap_type", "voltage", "value", "package", "tolerance", "maker")


def clean_spec(spec: dict) -> dict:
    """칸마다 앞뒤 공백을 정리하고 Item·값·허용오차·전압을 표준 표기로 통일한다."""
    out = {k: ((spec.get(k) or "").strip() or None) for k in _SPEC_KEYS}
    out["item"] = canonical_item(out["item"]) or None
    out["value"] = normalize_value(out["value"])
    out["tolerance"] = normalize_tolerance(out["tolerance"])
    out["voltage"] = normalize_voltage(out["voltage"])
    return out


def spec_problem(spec: dict) -> str | None:
    """빠진 필수 칸이 있으면 화면에 보일 안내 글을, 괜찮으면 None."""
    item = spec.get("item")
    if not item:
        return "Item 을 골라 주세요."
    if item in VALUE_ITEMS:
        return None if spec.get("value") else "Value(값)를 입력해 주세요."
    if item == "IND":
        return None if (spec.get("part_name") or spec.get("value")) else "파트명이나 Value 를 입력해 주세요."
    return None if spec.get("part_name") else "파트명을 입력해 주세요."


def derive_name_levels(spec: dict) -> tuple[str, list[str]]:
    """품명 = 파트명(없으면 Value). 분류 = Item › 패키지 › Tolerance › 유형 › 전압 › 제조사 (빈 칸은 건너뜀)."""
    name = spec.get("part_name") or spec.get("value") or ""
    levels = [spec["item"]] + [spec[k] for k in ("package", "tolerance", "cap_type", "voltage", "maker") if spec.get(k)]
    return name, levels


# ───────── 기존 자재(대분류/중분류/소분류/허용오차/제조사)를 표준 칸으로 옮기는 규칙 ─────────
def item_from_legacy(sub_levels: list[str], name: str) -> str | None:
    """중분류(CAPACITOR-콘덴서 / RESISTER-저항)를 먼저 보고, 없으면 대분류·품명을 본다 (저항이 'MLCC' 대분류 아래 있어도 저항으로 읽는다)."""
    for scope in ([sub_levels[1]] if len(sub_levels) > 1 else [], [*sub_levels[:1], name]):
        found = _item_in(" ".join(scope).lower())
        if found:
            return found
    return None


def _item_in(text: str) -> str | None:
    for needle, item in (
        ("capacitor", "CAP"), ("콘덴서", "CAP"), ("mlcc", "CAP"), ("tantal", "CAP"),
        ("resist", "resistor"), ("저항", "resistor"),
        ("inductor", "IND"), ("인덕터", "IND"),
        ("pogo", "Pogo Pin"), ("포고", "Pogo Pin"),
        ("connector", "Connector"), ("커넥터", "Connector"),
        ("diode", "Diode"), ("다이오드", "Diode"),
        ("mosfet", "FET"), ("fet", "FET"),
        ("transistor", "TR"), ("트랜지스터", "TR"),
    ):
        if needle in text:
            return item
    return None


def spec_from_legacy(name: str, sub_levels: list[str]) -> tuple[dict, list[str]]:
    """(표준 칸, 사람이 확인해야 할 점들). 대분류(MLCC/TANTAL)·중분류(CAPACITOR-콘덴서)·소분류(패키지)·4단계(허용오차)·5단계(제조사)·품명(값)을 쓴 기존 방식 기준."""
    notes: list[str] = []
    item = item_from_legacy(sub_levels, name)
    levels = list(sub_levels)
    spec: dict = {k: None for k in _SPEC_KEYS}
    spec["item"] = item
    if item is None:
        notes.append("Item 을 정하지 못했습니다")
        spec["item"] = canonical_item(levels[0]) if levels else None
    top = levels[0].strip().upper() if levels else ""
    rest = levels[2:] if len(levels) >= 2 else []  # 대분류·중분류 다음부터: 패키지, 허용오차, 제조사
    if rest:
        spec["package"] = rest[0]
    if len(rest) >= 2:
        spec["tolerance"] = rest[1]
    if len(rest) >= 3:
        spec["maker"] = rest[2]
    if len(rest) > 3:
        notes.append(f"남는 분류 {rest[3:]} 는 메모로 옮기지 않았습니다")
    if item in VALUE_ITEMS or item == "IND":
        spec["value"] = name
        if parse_value(name) is None:
            notes.append(f"값 '{name}' 을 읽지 못해 그대로 둡니다")
        elif item == "resistor" and re.fullmatch(r"\d{4,}", name.strip()):
            notes.append(f"값 '{name}' 은 단위가 없어 {name}Ω 으로 읽었습니다 (확인)")
    else:
        spec["part_name"] = name
    if item == "CAP" and top == "TANTAL":
        spec["cap_type"] = "TANTAL"
    return clean_spec(spec), notes
