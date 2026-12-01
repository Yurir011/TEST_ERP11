"""회로부품 표준 칸(BOM 엑셀 표와 같은 틀): 값 표기 통일, 허용오차, 분류 만들기, 기존 자재 옮기기 규칙."""
import pytest

from app.services.material_spec import (
    canonical_item,
    clean_spec,
    derive_name_levels,
    normalize_tolerance,
    normalize_value,
    spec_from_legacy,
    spec_problem,
)


@pytest.mark.parametrize(
    "raw,want",
    [
        ("4K7", "4.7KΩ"), ("4.7K", "4.7KΩ"), ("4.7KΩ", "4.7KΩ"), ("4700", "4.7KΩ"), ("1K00", "1KΩ"), ("1K0", "1KΩ"), ("1KΩ", "1KΩ"),
        ("100R", "100Ω"), ("2R2", "2.2Ω"), ("750옴", "750Ω"), ("0옴", "0Ω"), ("0Ω", "0Ω"), ("49K9", "49.9KΩ"), ("1M0", "1MΩ"), ("62K5", "62.5KΩ"),
        ("100K", "100KΩ"), ("0.5Ω", "0.5Ω"), ("2K", "2KΩ"), ("9K1", "9.1KΩ"), ("165R", "165Ω"),
        ("2.4pF", "2.4pF"), ("100nF", "100nF"), ("0.1uF", "100nF"), ("1000nF", "1uF"), ("2.2uF", "2.2uF"), ("47uF", "47uF"), ("1nF", "1nF"), ("820pF", "820pF"),
        ("2.2uH", "2.2uH"),
        ("MC96F8216SUBN(T)", "MC96F8216SUBN(T)"),
    ],
)
def test_normalize_value(raw, want):
    assert normalize_value(raw) == want


def test_normalize_tolerance_and_item():
    assert normalize_tolerance("0.05") == "5%" and normalize_tolerance("0.1") == "10%" and normalize_tolerance("5%") == "5%" and normalize_tolerance("1") == "1%"
    assert normalize_tolerance("±1%") == "±1%"
    assert [canonical_item(x) for x in ("cap", "CAP", "Resister", "RESISTOR", "콘덴서", "pogo pin", "Foo")] == ["CAP", "CAP", "resistor", "resistor", "CAP", "Pogo Pin", "Foo"]


def test_derive_name_and_levels():
    spec = clean_spec({"item": "cap", "value": "0.1uF", "package": "0603", "cap_type": "X5R", "voltage": "10", "tolerance": "0.1", "maker": "MURATA"})
    assert derive_name_levels(spec) == ("100nF", ["CAP", "0603", "10%", "X5R", "10V", "MURATA"])
    ic = clean_spec({"item": "IC", "part_name": "MC96F8216SUBN(T)", "package": "24QFN"})
    assert derive_name_levels(ic) == ("MC96F8216SUBN(T)", ["IC", "24QFN"])


def test_required_fields():
    assert spec_problem(clean_spec({})) == "Item 을 골라 주세요."
    assert "Value" in spec_problem(clean_spec({"item": "CAP"}))
    assert "파트명" in spec_problem(clean_spec({"item": "IC"}))
    assert spec_problem(clean_spec({"item": "IND", "value": "2.2uH"})) is None


def test_legacy_capacitor_and_resistor_and_tantal():
    spec, notes = spec_from_legacy("100nF", ["MLCC", "CAPACITOR - 콘덴서", "0402/1005", "10%", "MURATA"])
    assert spec == {"item": "CAP", "part_name": None, "cap_type": None, "voltage": None, "value": "100nF", "package": "0402/1005", "tolerance": "10%", "maker": "MURATA"} and notes == []
    spec, notes = spec_from_legacy("4K7", ["MLCC", "RESISTER-저항", "0402/1005", "1%", "TA-I"])  # 저항이 MLCC 묶음에 있던 것
    assert spec["item"] == "resistor" and spec["value"] == "4.7KΩ" and spec["tolerance"] == "1%" and spec["maker"] == "TA-I" and notes == []
    spec, _ = spec_from_legacy("47uF", ["TANTAL", "CAPACITOR - 콘덴서", "P SIZE", "10%", "ELNA"])
    assert spec["item"] == "CAP" and spec["cap_type"] == "TANTAL" and spec["package"] == "P SIZE"
    spec, notes = spec_from_legacy("6320", ["MLCC", "RESISTER-저항", "0402/1005", "5%", "WAISIN"])
    assert spec["value"] == "6.32KΩ" and any("확인" in n for n in notes)


def test_legacy_unknown_item_needs_review():
    spec, notes = spec_from_legacy("무언가", ["기타", "알 수 없음", "A", "B", "C"])
    assert any("Item" in n for n in notes)


# ───────── API ─────────
def _login(make_user, auth_headers):
    from app.models.user import UserRole

    return auth_headers(make_user(role=UserRole.employee))


def test_create_with_spec_derives_name_and_levels_and_edit(client, make_user, auth_headers):
    h = _login(make_user, auth_headers)
    body = {"category": "ic", "kind": "general", "spec": {"item": "cap", "value": "0.1uF", "package": "0603", "cap_type": "X5R", "voltage": "10", "tolerance": "0.1", "maker": "MURATA"}}
    res = client.post("/api/materials", headers=h, json=body)
    assert res.status_code == 201, res.text
    d = res.json()
    assert d["name"] == "100nF" and d["sub_levels"] == ["CAP", "0603", "10%", "X5R", "10V", "MURATA"]
    assert d["spec"]["item"] == "CAP" and d["spec"]["value"] == "100nF" and d["spec"]["voltage"] == "10V" and d["spec"]["tolerance"] == "10%"
    assert client.post("/api/materials", headers=h, json=body).status_code == 409  # 같은 칸이면 같은 자재

    body["spec"]["maker"] = "SAMSUNG"
    edited = client.put(f"/api/materials/{d['id']}", headers=h, json=body).json()
    assert edited["sub_levels"][-1] == "SAMSUNG" and edited["spec"]["maker"] == "SAMSUNG"
    # 표준 칸 자재는 분류 일괄 변경 불가
    assert client.post("/api/materials/bulk-levels", headers=h, json={"ids": [d["id"]], "sub_levels": ["X"]}).status_code == 400


def test_spec_required_fields_and_legacy_still_works(client, make_user, auth_headers):
    h = _login(make_user, auth_headers)
    assert client.post("/api/materials", headers=h, json={"category": "ic", "kind": "general", "spec": {"item": "CAP"}}).status_code == 422
    assert client.post("/api/materials", headers=h, json={"category": "ic", "kind": "general", "spec": {"item": "IC"}}).status_code == 422
    ok = client.post("/api/materials", headers=h, json={"category": "ic", "kind": "dedicated", "spec": {"item": "IC", "part_name": "MC96F8216SUBN(T)", "package": "24QFN"}})
    assert ok.status_code == 201 and ok.json()["name"] == "MC96F8216SUBN(T)" and ok.json()["sub_levels"] == ["IC", "24QFN"]
    legacy = client.post("/api/materials", headers=h, json={"category": "ic", "kind": "general", "name": "예전 방식", "sub_levels": ["MLCC"]})
    assert legacy.status_code == 201 and legacy.json()["spec"] is None
    assert client.post("/api/materials", headers=h, json={"category": "injection", "name": "케이스", "spec": {"item": "IC", "part_name": "x"}}).json()["spec"] is None  # 회로부품이 아니면 칸은 무시


def test_restructure_plan_and_apply(db, make_user):
    from app.models.material import Material
    from app.models.user import UserRole
    from app.scripts.restructure_materials import apply_plan, plan

    me = make_user(role=UserRole.employee)
    old = [
        Material(category="ic", kind="general", code="EG-0001", name="4K7", sub_levels=["MLCC", "RESISTER-저항", "0402/1005", "1%", "TA-I"], created_by=me.id),
        Material(category="ic", kind="general", code="EG-0002", name="100nF", sub_levels=["MLCC", "CAPACITOR - 콘덴서", "0402/1005", "10%", "MURATA"], created_by=me.id),
        Material(category="ic", kind="general", code="EG-0003", name="뭔지 모름", sub_levels=["기타"], created_by=me.id),
    ]
    db.add_all(old)
    db.flush()
    items = plan(old)
    assert [i["status"] for i in items] == ["옮김", "옮김", "확인 필요(옮기지 않음)"]
    assert apply_plan(items) == 2
    db.flush()
    r, c, unknown = old
    assert (r.item, r.value, r.name, r.sub_levels) == ("resistor", "4.7KΩ", "4.7KΩ", ["resistor", "0402/1005", "1%", "TA-I"])
    assert (c.item, c.name, c.maker) == ("CAP", "100nF", "MURATA")
    assert unknown.item is None and unknown.name == "뭔지 모름"  # 건드리지 않는다
    assert plan(old)[0]["status"] == "이미 표준 칸"  # 두 번 돌려도 안전


def test_duplicate_check_uses_all_spec_fields_including_maker(client, make_user, auth_headers):
    h = _login(make_user, auth_headers)
    base = {"item": "resistor", "part_name": "1/4W", "value": "10k", "package": "1005", "tolerance": "1"}
    first = client.post("/api/materials", headers=h, json={"category": "ic", "kind": "general", "spec": {**base, "maker": "YAGEO"}})
    assert first.status_code == 201, first.text
    # 파트명이 같아도 Value 가 다르면 다른 자재
    assert client.post("/api/materials", headers=h, json={"category": "ic", "kind": "general", "spec": {**base, "value": "22k", "maker": "YAGEO"}}).status_code == 201
    # 제조사만 달라도 따로 등록
    assert client.post("/api/materials", headers=h, json={"category": "ic", "kind": "general", "spec": {**base, "maker": "SAMSUNG"}}).status_code == 201
    # 모든 칸이 같으면 중복
    assert client.post("/api/materials", headers=h, json={"category": "ic", "kind": "general", "spec": {**base, "maker": "yageo"}}).status_code == 409
