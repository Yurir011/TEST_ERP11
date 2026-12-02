"""협력업체 공유: 계정(관리자만, 비밀번호는 관리자가 지정), 기간 밖 로그인 차단, 직원 API 차단,
업체명 단위 공유, 버전별 공유 항목만 보이고 받기, BOM 은 수량만 고칠 수 있음."""
from datetime import date, timedelta

from app.config import settings
from app.models.project import Project
from app.models.user import JobTitle, UserRole

TODAY = date.today()


def _account(client, h_admin, login_id="hanil-kim", company="한일PCB", start=None, end=None, password="pw1234"):
    body = {
        "company_name": company,
        "contact_name": "김민수",
        "login_id": login_id,
        "password": password,
        "access_start": str(start or TODAY - timedelta(days=1)),
        "access_end": str(end or TODAY + timedelta(days=30)),
    }
    return client.post("/api/partner-accounts", headers=h_admin, json=body)


def _login(client, login_id="hanil-kim", password="pw1234"):
    return client.post("/api/partner/login", json={"login_id": login_id, "password": password})


def _setup(client, db, make_user, make_client, auth_headers, tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "project_files_dir", str(tmp_path))
    admin = make_user(role=UserRole.admin, title=JobTitle.ceo)
    staff = make_user(role=UserRole.employee, menu_permissions=["projects"])
    h_admin, h_staff = auth_headers(admin), auth_headers(staff)
    c = make_client()
    p = Project(name="젠더7", client_id=c.id, created_by=staff.id)
    other = Project(name="비공유 프로젝트", client_id=c.id, created_by=staff.id)
    db.add_all([p, other])
    db.flush()
    base = f"/api/projects/{p.id}/releases"
    rid = client.post(base, headers=h_staff, json={"version": "V.7.0"}).json()["id"]
    up = lambda cat, name: client.post(f"{base}/{rid}/files", headers=h_staff, data={"category": cat}, files=[("files", (name, b"data-" + name.encode(), "application/octet-stream"))])
    bom_file = up("bom", "bom.xlsx").json()["files"][-1]["id"]
    step_file = up("step", "case.step").json()["files"][-1]["id"]
    assert _account(client, h_admin).status_code == 201
    return dict(p=p, other=other, rid=rid, bom_file=bom_file, step_file=step_file, h_admin=h_admin, h_staff=h_staff, staff=staff)


def _share(client, s, companies=("한일PCB",), cats=("bom",), bom_write=False):
    return client.put(
        f"/api/projects/{s['p'].id}/partner-share",
        headers=s["h_staff"],
        json={"companies": list(companies), "bom_qty_write": bom_write, "releases": [{"release_id": s["rid"], "categories": list(cats)}]},
    )


def test_account_admin_only_and_unique(client, db, make_user, make_client, auth_headers, tmp_path, monkeypatch):
    s = _setup(client, db, make_user, make_client, auth_headers, tmp_path, monkeypatch)
    assert _account(client, s["h_staff"], login_id="x-1").status_code == 403
    assert _account(client, s["h_admin"]).status_code == 409  # 같은 아이디
    assert _account(client, s["h_admin"], login_id="a@b.c").status_code == 422  # '@' 는 아이디로 못 씀
    assert _account(client, s["h_admin"], login_id="bad-period", start=TODAY, end=TODAY - timedelta(days=1)).status_code == 422
    rows = client.get("/api/partner-accounts", headers=s["h_admin"]).json()
    assert [(r["login_id"], r["usable"]) for r in rows] == [("hanil-kim", True)]
    assert "hashed_password" not in rows[0]


def test_login_period_and_password_set_by_admin(client, db, make_user, make_client, auth_headers, tmp_path, monkeypatch):
    s = _setup(client, db, make_user, make_client, auth_headers, tmp_path, monkeypatch)
    assert _login(client, password="wrong").status_code == 401
    assert _login(client).status_code == 200
    _account(client, s["h_admin"], login_id="old", end=TODAY - timedelta(days=1))
    assert _login(client, "old").status_code == 403

    # 관리자가 비밀번호를 바꾸면 새 비밀번호로만 로그인된다
    acc = next(a for a in client.get("/api/partner-accounts", headers=s["h_admin"]).json() if a["login_id"] == "hanil-kim")
    body = {"company_name": "한일PCB", "contact_name": "김민수", "password": "newpw99", "access_start": acc["access_start"], "access_end": acc["access_end"], "is_active": True}
    assert client.put(f"/api/partner-accounts/{acc['id']}", headers=s["h_admin"], json=body).status_code == 200
    assert _login(client).status_code == 401
    token = _login(client, password="newpw99").json()["access_token"]
    h = {"Authorization": f"Bearer {token}"}
    assert client.get("/api/partner/me", headers=h).json()["company_name"] == "한일PCB"

    # 사용 중지하면 이미 받은 토큰도 막힌다
    body["is_active"] = False
    client.put(f"/api/partner-accounts/{acc['id']}", headers=s["h_admin"], json=body)
    assert client.get("/api/partner/me", headers=h).status_code == 401


def test_partner_token_cannot_use_staff_api(client, db, make_user, make_client, auth_headers, tmp_path, monkeypatch):
    s = _setup(client, db, make_user, make_client, auth_headers, tmp_path, monkeypatch)
    _share(client, s)
    h = {"Authorization": f"Bearer {_login(client).json()['access_token']}"}
    for path in ["/api/auth/me", f"/api/projects/{s['p'].id}", f"/api/projects/{s['p'].id}/releases", "/api/users", "/api/attendance/today"]:
        assert client.get(path, headers=h).status_code == 401, path
    # 직원 토큰으로 협력업체 API 도 안 된다
    assert client.get("/api/partner/projects", headers=s["h_staff"]).status_code == 401


def test_shared_scope_and_download(client, db, make_user, make_client, auth_headers, tmp_path, monkeypatch):
    s = _setup(client, db, make_user, make_client, auth_headers, tmp_path, monkeypatch)
    h = {"Authorization": f"Bearer {_login(client).json()['access_token']}"}
    assert client.get("/api/partner/projects", headers=h).json() == []  # 공유 전

    assert _share(client, s, companies=("없는업체",)).status_code == 400
    r = _share(client, s)
    assert r.status_code == 200 and r.json()["companies"] == ["한일PCB"]
    staff_rel = client.get(f"/api/projects/{s['p'].id}/releases", headers=s["h_staff"]).json()
    assert staff_rel[0]["partner_categories"] == ["bom"]

    # 직원 화면과 같은 모양(ProjectOut)으로, 공유된 것만
    assert [p["name"] for p in client.get("/api/partner/projects", headers=h).json()] == ["젠더7"]
    assert [p["name"] for p in client.get("/api/partner/projects/progress-overview", headers=h).json()] == ["젠더7"]
    assert client.get(f"/api/partner/projects/{s['other'].id}", headers=h).status_code == 404
    assert client.get(f"/api/partner/projects/{s['p'].id}", headers=h).json()["client_name"]
    for sub in ["progress-stages", "deliveries", "date-notes", "rounds"]:
        assert client.get(f"/api/partner/projects/{s['p'].id}/{sub}", headers=h).status_code == 200, sub
        assert client.get(f"/api/partner/projects/{s['other'].id}/{sub}", headers=h).status_code == 404, sub
    rel = client.get(f"/api/partner/projects/{s['p'].id}/releases", headers=h).json()
    assert rel[0]["partner_categories"] == ["bom"]
    assert [f["filename"] for f in rel[0]["files"]] == ["bom.xlsx"]

    base = f"/api/partner/projects/{s['p'].id}/releases/{s['rid']}/files"
    assert client.get(f"{base}/{s['bom_file']}/file", headers=h).content == b"data-bom.xlsx"
    assert client.get(f"{base}/{s['step_file']}/file", headers=h).status_code == 404  # 체크 안 한 항목

    # 공유를 풀면 바로 안 보인다
    _share(client, s, companies=())
    assert client.get(f"/api/partner/projects/{s['p'].id}", headers=h).status_code == 404


def _bom_xlsx() -> bytes:
    import io

    from openpyxl import Workbook

    wb = Workbook()
    ws = wb.active
    ws.title = "BOM"
    ws.append(["젠더7 BOM"])
    ws.append([])
    ws.append(["No", "Item", "Reference number", "수량", "비고"])
    ws.append([1, "IC", "U1", 1, "메모"])
    ws.append([2, "R", "R1,R2", 2, None])
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def test_bom_sheet_quantity_only_when_allowed(client, db, make_user, make_client, auth_headers, tmp_path, monkeypatch):
    s = _setup(client, db, make_user, make_client, auth_headers, tmp_path, monkeypatch)
    base = f"/api/projects/{s['p'].id}/releases/{s['rid']}/files"
    up = client.post(base, headers=s["h_staff"], data={"category": "bom"}, files=[("files", ("real.xlsx", _bom_xlsx(), "application/octet-stream"))])
    fid = up.json()["files"][-1]["id"]
    h = {"Authorization": f"Bearer {_login(client).json()['access_token']}"}
    pbase = f"/api/partner/projects/{s['p'].id}/releases/{s['rid']}/files/{fid}"

    _share(client, s, cats=("step",))
    assert client.get(f"{pbase}/sheet", headers=h).status_code == 404  # BOM 미공유

    _share(client, s, cats=("bom",), bom_write=False)
    sheet = client.get(f"{pbase}/sheet", headers=h).json()
    assert sheet["columns"][sheet["qty_col"]] == "수량" and sheet["can_edit"] is False
    assert sheet["row_numbers"] == [4, 5]
    body = {"sheet": "BOM", "changes": [{"row": 4, "quantity": 5}]}
    assert client.put(f"{pbase}/sheet/quantities", headers=h, json=body).status_code == 403

    _share(client, s, cats=("bom",), bom_write=True)
    assert client.get(f"{pbase}/sheet", headers=h).json()["can_edit"] is True
    assert client.put(f"{pbase}/sheet/quantities", headers=h, json={"sheet": "BOM", "changes": [{"row": 3, "quantity": 9}]}).status_code == 400  # 머리글
    r = client.put(f"{pbase}/sheet/quantities", headers=h, json=body)
    assert r.status_code == 200 and r.json() == {"changed": 1}
    rows = client.get(f"{base}/{fid}/sheet", headers=s["h_staff"]).json()["rows"]
    assert [x[3] for x in rows] == ["5", "2"] and rows[0][4] == "메모"  # 수량만 바뀐다
    notes = client.get("/api/notifications", headers=auth_headers(s["staff"])).json()
    assert any("BOM 수량" in n["title"] for n in notes)
