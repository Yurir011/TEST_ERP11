"""프로젝트 BOM: 자재 연결·미등록 줄·재고 부족 계산·수정·삭제."""
from app.models.project import Project
from app.models.user import UserRole


def _project(db, make_client, user) -> Project:
    client = make_client()
    project = Project(name="BOM 테스트 프로젝트", client_id=client.id, created_by=user.id)
    db.add(project)
    db.flush()
    return project


def _material(client, h, qty=100, **over):
    body = {"category": "ic", "kind": "general", "name": "10uF", "sub_levels": ["MLCC", "0603"], "initial_in": {"movement_date": "2026-11-01", "quantity": qty}}
    body.update(over)
    res = client.post("/api/materials", headers=h, json=body)
    assert res.status_code == 201, res.text
    return res.json()


def test_add_registered_line_shows_stock_and_shortage(client, db, make_user, make_client, auth_headers):
    me = make_user(role=UserRole.employee)
    h = auth_headers(me)
    p = _project(db, make_client, me)
    m = _material(client, h, qty=100)
    url = f"/api/projects/{p.id}/bom"

    enough = client.post(url, headers=h, json={"material_id": m["id"], "quantity": 80, "note": " U3 주변 "})
    assert enough.status_code == 201, enough.text
    d = enough.json()
    assert d["registered"] is True and d["code"] == m["code"] and d["item_name"] == "10uF" and d["note"] == "U3 주변"
    assert d["current_qty"] == 100 and d["shortage"] is None

    assert client.put(f"{url}/{d['id']}", headers=h, json={"quantity": 130}).json()["shortage"] == 30
    assert client.post(url, headers=h, json={"material_id": m["id"], "quantity": 1}).status_code == 409  # 같은 자재 두 번 불가


def test_unregistered_line_then_link_after_registering(client, db, make_user, make_client, auth_headers):
    me = make_user(role=UserRole.employee)
    h = auth_headers(me)
    p = _project(db, make_client, me)
    url = f"/api/projects/{p.id}/bom"

    assert client.post(url, headers=h, json={"quantity": 10}).status_code == 422  # 이름도 자재도 없음
    line = client.post(url, headers=h, json={"item_name": "방열 패드 1mm", "quantity": 500}).json()
    assert line["registered"] is False and line["current_qty"] is None and line["shortage"] is None and line["code"] is None

    m = _material(client, h, qty=40, name="방열 패드 1mm", category="subsidiary", kind=None, sub_levels=[])
    linked = client.put(f"{url}/{line['id']}", headers=h, json={"material_id": m["id"]}).json()
    assert linked["registered"] is True and linked["code"] == m["code"] and linked["current_qty"] == 40 and linked["shortage"] == 460


def test_edit_delete_and_unknown_material(client, db, make_user, make_client, auth_headers):
    me = make_user(role=UserRole.employee)
    h = auth_headers(me)
    p = _project(db, make_client, me)
    url = f"/api/projects/{p.id}/bom"
    assert client.post(url, headers=h, json={"material_id": 99999, "quantity": 1}).status_code == 400
    line = client.post(url, headers=h, json={"item_name": "임시 자재", "quantity": 5}).json()
    assert client.post(url, headers=h, json={"item_name": "x", "quantity": 0}).status_code == 422
    upd = client.put(f"{url}/{line['id']}", headers=h, json={"quantity": 7, "note": "메모"}).json()
    assert upd["quantity"] == 7 and upd["note"] == "메모"
    assert client.put(f"{url}/{line['id']}", headers=h, json={"note": None}).json()["note"] is None
    assert client.delete(f"{url}/{line['id']}", headers=h).status_code == 204
    assert client.get(url, headers=h).json() == []
    assert client.get("/api/projects/99999/bom", headers=h).status_code == 404


def test_bom_survives_material_delete_as_unregistered(client, db, make_user, make_client, auth_headers):
    admin = make_user(role=UserRole.admin, name="대표")
    h = auth_headers(admin)
    p = _project(db, make_client, admin)
    m = _material(client, h, qty=10)
    client.post(f"/api/projects/{p.id}/bom", headers=h, json={"material_id": m["id"], "quantity": 5})
    assert client.delete(f"/api/materials/{m['id']}", headers=h).status_code == 204
    rows = client.get(f"/api/projects/{p.id}/bom", headers=h).json()
    assert len(rows) == 1 and rows[0]["registered"] is False and rows[0]["item_name"] == "10uF"


def test_release_by_product_units_records_out_movements_and_updates_stock(client, db, make_user, make_client, auth_headers):
    me = make_user(role=UserRole.employee)
    h = auth_headers(me)
    p = _project(db, make_client, me)
    a = _material(client, h, qty=100, name="MCU A")
    b = _material(client, h, qty=50, name="저항 B", sub_levels=["저항"])
    url = f"/api/projects/{p.id}/bom"
    la = client.post(url, headers=h, json={"material_id": a["id"], "quantity": 1}).json()  # 제품 1개당 1개
    lb = client.post(url, headers=h, json={"material_id": b["id"], "quantity": 4}).json()  # 제품 1개당 4개
    assert la["released"] == 0 and la["pending_units"] == 0

    res = client.post(f"{url}/release", headers=h, json={"units": 10, "line_ids": [la["id"], lb["id"]]})
    assert res.status_code == 200, res.text
    rows = {r["id"]: r for r in res.json()}
    assert rows[la["id"]]["released"] == 10 and rows[la["id"]]["current_qty"] == 90
    assert rows[lb["id"]]["released"] == 40 and rows[lb["id"]]["current_qty"] == 10

    detail = client.get(f"/api/materials/{b['id']}", headers=h).json()
    outs = [x for x in detail["movements"] if x["kind"] == "out"]
    assert len(outs) == 1 and outs[0]["quantity"] == 40 and outs[0]["reason"] == "생산 불출" and "제품 10개분" in outs[0]["note"]

    # 몇 번이든 나눠서(제품 개수별로) 출고할 수 있다
    again = client.post(f"{url}/release", headers=h, json={"units": 2, "line_ids": [la["id"]]})
    assert again.status_code == 200 and {r["id"]: r for r in again.json()}[la["id"]]["released"] == 12


def test_release_is_all_or_nothing_and_validates_lines(client, db, make_user, make_client, auth_headers):
    me = make_user(role=UserRole.employee)
    h = auth_headers(me)
    p = _project(db, make_client, me)
    ok = _material(client, h, qty=100, name="충분한 자재")
    low = _material(client, h, qty=5, name="모자란 자재", sub_levels=["x"])
    url = f"/api/projects/{p.id}/bom"
    l_ok = client.post(url, headers=h, json={"material_id": ok["id"], "quantity": 1}).json()
    l_low = client.post(url, headers=h, json={"material_id": low["id"], "quantity": 1}).json()
    l_none = client.post(url, headers=h, json={"item_name": "미등록 자재", "quantity": 3}).json()

    short = client.post(f"{url}/release", headers=h, json={"units": 10, "line_ids": [l_ok["id"], l_low["id"]]})  # 모자란 줄이 섞이면 전체 취소
    assert short.status_code == 400 and "재고" in short.json()["detail"]
    assert [r["released"] for r in client.get(url, headers=h).json()] == [0, 0, 0]
    assert client.get(f"/api/materials/{ok['id']}", headers=h).json()["current_qty"] == 100

    assert client.post(f"{url}/release", headers=h, json={"units": 1, "line_ids": [l_none["id"]]}).status_code == 400
    assert client.post(f"{url}/release", headers=h, json={"units": 1, "line_ids": [999999]}).status_code == 404
    assert client.post(f"{url}/release", headers=h, json={"units": 1, "line_ids": []}).status_code == 422
    assert client.post(f"{url}/release", headers=h, json={"line_ids": [l_ok["id"]]}).status_code == 422  # 제품 수 없음
    assert client.post(f"{url}/release", headers=h, json={"units": 5, "line_ids": [l_ok["id"], l_ok["id"]]}).status_code == 422


def test_short_lines_are_skipped_as_pending_then_released_later(client, db, make_user, make_client, auth_headers):
    me = make_user(role=UserRole.employee)
    h = auth_headers(me)
    p = _project(db, make_client, me)
    ok = _material(client, h, qty=100, name="충분한 자재")
    low = _material(client, h, qty=5, name="모자란 자재", sub_levels=["x"])
    url = f"/api/projects/{p.id}/bom"
    l_ok = client.post(url, headers=h, json={"material_id": ok["id"], "quantity": 2}).json()
    l_low = client.post(url, headers=h, json={"material_id": low["id"], "quantity": 3}).json()

    # 제품 10개분: 충분한 자재(20개)만 출고하고, 모자란 자재(30개 필요, 재고 5)는 이번에서 빼서 보류
    res = client.post(f"{url}/release", headers=h, json={"units": 10, "line_ids": [l_ok["id"]], "skipped_line_ids": [l_low["id"]]})
    assert res.status_code == 200, res.text
    rows = {r["id"]: r for r in res.json()}
    assert rows[l_ok["id"]]["released"] == 20 and rows[l_ok["id"]]["pending_units"] == 0
    assert rows[l_low["id"]]["released"] == 0 and rows[l_low["id"]]["pending_units"] == 10
    assert client.get(f"/api/materials/{low['id']}", headers=h).json()["current_qty"] == 5  # 모자란 자재는 건드리지 않았다

    # 재고가 채워지기 전에는 보류분도 출고할 수 없다 (전체 취소)
    assert client.post(f"{url}/release-pending", headers=h, json={"line_ids": [l_low["id"]]}).status_code == 400
    # 보류가 없는 줄은 거절
    assert client.post(f"{url}/release-pending", headers=h, json={"line_ids": [l_ok["id"]]}).status_code == 400

    client.post(f"/api/materials/{low['id']}/movements", headers=h, json={"kind": "add", "movement_date": "2026-11-12", "quantity": 100})
    later = client.post(f"{url}/release-pending", headers=h, json={"line_ids": [l_low["id"]]})
    assert later.status_code == 200, later.text
    row = {r["id"]: r for r in later.json()}[l_low["id"]]
    assert row["released"] == 30 and row["pending_units"] == 0 and row["current_qty"] == 75
    outs = [x for x in client.get(f"/api/materials/{low['id']}", headers=h).json()["movements"] if x["kind"] == "out"]
    assert len(outs) == 1 and outs[0]["quantity"] == 30 and "보류분" in outs[0]["note"] and "제품 10개분" in outs[0]["note"]

    # 보류가 두 번 쌓이면 합쳐서(20개분) 한 번에 출고한다
    client.post(f"/api/materials/{low['id']}/movements", headers=h, json={"kind": "out", "movement_date": "2026-11-12", "quantity": 75, "reason": "기타"})
    for _ in range(2):
        assert client.post(f"{url}/release", headers=h, json={"units": 10, "line_ids": [l_ok["id"]], "skipped_line_ids": [l_low["id"]]}).status_code == 200
    assert {r["id"]: r for r in client.get(url, headers=h).json()}[l_low["id"]]["pending_units"] == 20


def test_swap_material_only_before_release(client, db, make_user, auth_headers):
    from app.models.material import Material, MaterialMovement
    from app.models.project import Project
    from app.models.client import Client

    me = make_user()
    h = auth_headers(me)
    c = Client(name="한솔", created_by=me.id)
    db.add(c)
    db.flush()
    p = Project(name="RF", client_id=c.id, created_by=me.id)
    a = Material(code="A-1", category="ic", kind="general", name="칩A", created_by=me.id)
    b = Material(code="B-1", category="ic", kind="general", name="칩B", created_by=me.id)
    db.add_all([p, a, b])
    db.flush()
    line = client.post(f"/api/projects/{p.id}/bom", json={"material_id": a.id, "quantity": 2}, headers=h).json()
    res = client.put(f"/api/projects/{p.id}/bom/{line['id']}", json={"material_id": b.id}, headers=h)
    assert res.status_code == 200 and res.json()["item_name"] == "칩B"
    db.add(MaterialMovement(material_id=b.id, kind="out", movement_date=__import__("datetime").date.today(), quantity=1, reason="생산 불출", bom_line_id=line["id"], created_by=me.id))
    db.flush()
    db.expire_all()
    assert client.put(f"/api/projects/{p.id}/bom/{line['id']}", json={"material_id": a.id}, headers=h).status_code == 400


def test_release_sheet_syncs_lines_records_out_and_holds(client, db, make_user, make_client, auth_headers):
    me = make_user(role=UserRole.employee)
    h = auth_headers(me)
    p = _project(db, make_client, me)
    enough = _material(client, h, qty=1000, name="100nF")
    short = _material(client, h, qty=50, name="Pogo Pin", sub_levels=[])
    url = f"/api/projects/{p.id}/bom/release-sheet"
    body = {
        "units": 100,
        "source_name": "BOM.xlsx",
        "rows": [
            {"material_id": enough["id"], "quantity": 2, "note": "C3 , C9", "action": "release"},
            {"material_id": enough["id"], "quantity": 1, "note": "C44", "action": "release"},  # 같은 자재는 합산 (3개/제품)
            {"material_id": short["id"], "quantity": 1, "note": "POGO1", "action": "hold"},
        ],
    }
    lines = client.post(url, headers=h, json=body)
    assert lines.status_code == 200, lines.text
    by_mat = {x["material_id"]: x for x in lines.json()}
    assert by_mat[enough["id"]]["quantity"] == 3 and by_mat[enough["id"]]["note"] == "C3 , C9, C44" and by_mat[enough["id"]]["released"] == 300
    assert by_mat[enough["id"]]["current_qty"] == 700
    assert by_mat[short["id"]]["pending_units"] == 100 and by_mat[short["id"]]["released"] == 0 and by_mat[short["id"]]["current_qty"] == 50
    moves = client.get(f"/api/materials/{enough['id']}", headers=h).json()["movements"]
    out = [m for m in moves if m["kind"] == "out"]
    assert len(out) == 1 and out[0]["quantity"] == 300 and out[0]["reason"] == "생산 불출" and "BOM.xlsx" in out[0]["note"]

    # 재고 부족인데 출고로 보내면 전체 취소 (아무것도 기록되지 않는다)
    bad = client.post(url, headers=h, json={"units": 100, "rows": [{"material_id": enough["id"], "quantity": 1, "action": "release"}, {"material_id": short["id"], "quantity": 1, "action": "release"}]})
    assert bad.status_code == 400
    assert client.get(f"/api/materials/{enough['id']}", headers=h).json()["current_qty"] == 700
    # 같은 자재를 출고/보류로 나누면 거절, 없는 자재도 거절
    assert client.post(url, headers=h, json={"units": 1, "rows": [{"material_id": enough["id"], "quantity": 1, "action": "release"}, {"material_id": enough["id"], "quantity": 1, "action": "hold"}]}).status_code == 422
    assert client.post(url, headers=h, json={"units": 1, "rows": [{"material_id": 99999, "quantity": 1, "action": "release"}]}).status_code == 400


def test_next_round_copies_bom_lines(client, db, make_user, make_client, auth_headers):
    me = make_user(role=UserRole.employee)
    h = auth_headers(me)
    p = _project(db, make_client, me)
    m = _material(client, h, qty=100)
    assert client.post(f"/api/projects/{p.id}/bom", headers=h, json={"material_id": m["id"], "quantity": 5}).status_code == 201
    res = client.post("/api/projects", headers=h, json={"name": p.name, "client_id": p.client_id, "from_project_id": p.id, "copy_stages": True, "copy_bom": True, "link_series": True})
    assert res.status_code == 201, res.text
    lines = client.get(f"/api/projects/{res.json()['id']}/bom", headers=h).json()
    assert [(x["material_id"], x["quantity"]) for x in lines] == [(m["id"], 5)]


def test_next_round_copies_all_release_files(client, db, make_user, make_client, auth_headers):
    me = make_user(role=UserRole.employee)
    h = auth_headers(me)
    p = _project(db, make_client, me)
    rel = client.post(f"/api/projects/{p.id}/releases", headers=h, json={"version": "V.0.01.001"}).json()
    up = client.post(f"/api/projects/{p.id}/releases/{rel['id']}/files", headers=h, data={"category": "bom"}, files=[("files", ("bom.xlsx", b"PK-fake", "application/octet-stream"))])
    assert up.status_code == 201, up.text
    assert client.post(f"/api/projects/{p.id}/releases/{rel['id']}/files", headers=h, data={"category": "gerber"}, files=[("files", ("g.zip", b"zip-fake", "application/octet-stream"))]).status_code == 201
    res = client.post("/api/projects", headers=h, json={"name": p.name, "client_id": p.client_id, "from_project_id": p.id, "copy_stages": True, "copy_bom": True, "link_series": True})
    assert res.status_code == 201, res.text
    rels = client.get(f"/api/projects/{res.json()['id']}/releases", headers=h).json()
    assert len(rels) == 1 and rels[0]["version"] == "V.0.01.001" and sorted(f["filename"] for f in rels[0]["files"]) == ["bom.xlsx", "g.zip"]


def test_delete_round_only_removes_that_round_and_requires_discard(client, db, make_user, make_client, auth_headers):
    me = make_user(role=UserRole.employee)
    h = auth_headers(me)
    p = _project(db, make_client, me)
    res = client.post("/api/projects", headers=h, json={"name": p.name, "client_id": p.client_id, "from_project_id": p.id, "link_series": True})
    assert res.status_code == 201, res.text
    r2 = res.json()["id"]
    assert client.delete(f"/api/projects/{r2}", headers=h).status_code == 400  # 폐기하지 않은 회차는 삭제 불가
    assert client.put(f"/api/projects/{r2}/status", headers=h, json={"status": "discarded", "reason": "테스트"}).status_code == 200
    assert client.delete(f"/api/projects/{r2}", headers=h).status_code == 204
    assert client.get(f"/api/projects/{p.id}", headers=h).status_code == 200  # 다른 회차는 그대로
