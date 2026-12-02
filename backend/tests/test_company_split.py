"""회사 분리(벤치소프트=1, 에픽바이오=2): 회사별 자료는 고른 회사 것만 보이고, 새 자료는 그 회사로 저장된다.
관리자는 두 회사를 전환해 볼 수 있고, 직원은 소속(겸직이면 여럿) 회사만. 거래처는 함께 쓴다."""
from datetime import date

from app.core.company_scope import end_scope, set_scope_company, start_scope
from app.models.notice import Notice
from app.models.project import Project
from app.models.user import JobTitle, UserRole

BENCH, EPIK = {"X-Company-Id": "1"}, {"X-Company-Id": "2"}


def _h(auth_headers, user, extra=None):
    return {**auth_headers(user), **(extra or {})}


def test_notices_are_split_and_admin_switches(client, db, make_user, auth_headers):
    admin = make_user(role=UserRole.admin, title=JobTitle.ceo)
    bench_emp = make_user()
    epik_emp = make_user(company_id=2)
    assert client.post("/api/notices", headers=_h(auth_headers, admin, EPIK), json={"title": "에픽 공지", "content": "x"}).status_code == 201
    assert client.post("/api/notices", headers=_h(auth_headers, admin, BENCH), json={"title": "벤치 공지", "content": "y"}).status_code == 201

    titles = lambda u, h=None: [n["title"] for n in client.get("/api/notices", headers=_h(auth_headers, u, h)).json()]
    assert "에픽 공지" in titles(epik_emp) and "벤치 공지" not in titles(epik_emp)
    assert "벤치 공지" in titles(bench_emp) and "에픽 공지" not in titles(bench_emp)
    assert "에픽 공지" in titles(admin, EPIK) and "벤치 공지" not in titles(admin, EPIK)
    assert db.query(Notice).filter(Notice.title == "에픽 공지").one().company_id == 2

    # 직원은 소속이 아닌 회사를 고를 수 없다
    assert client.get("/api/notices", headers=_h(auth_headers, bench_emp, EPIK)).status_code == 403


def test_dual_member_can_switch_and_companies_list(client, db, make_user, auth_headers):
    from app.models.company import UserCompany

    both = make_user()
    db.add(UserCompany(user_id=both.id, company_id=2))
    db.flush()
    assert [c["id"] for c in client.get("/api/companies", headers=auth_headers(both)).json()] == [1, 2]
    assert client.get("/api/notices", headers=_h(auth_headers, both, EPIK)).status_code == 200
    only = make_user(company_id=2)
    assert [c["code"] for c in client.get("/api/companies", headers=auth_headers(only)).json()] == ["epik"]
    assert client.get("/api/auth/me", headers=auth_headers(both)).json()["company_ids"] == [1, 2]


def test_projects_split_but_clients_shared(client, db, make_user, make_client, auth_headers):
    bench_emp = make_user(menu_permissions=["projects", "clients"])
    epik_emp = make_user(menu_permissions=["projects", "clients"], company_id=2)
    c = make_client(name="공유거래처")
    p = Project(name="벤치 프로젝트", client_id=c.id, created_by=bench_emp.id, company_id=1)
    db.add(p)
    db.flush()
    assert client.get(f"/api/projects/{p.id}", headers=auth_headers(epik_emp)).status_code == 404
    assert [x["name"] for x in client.get("/api/projects", headers=auth_headers(epik_emp)).json()] == []
    assert [x["name"] for x in client.get("/api/projects", headers=auth_headers(bench_emp)).json()] == ["벤치 프로젝트"]
    # 거래처는 함께 쓴다
    assert "공유거래처" in [x["name"] for x in client.get("/api/clients", headers=auth_headers(epik_emp)).json()]


def test_attendance_and_leave_balances_by_membership(client, db, make_user, auth_headers):
    admin = make_user(role=UserRole.admin, title=JobTitle.ceo)
    make_user(name="벤치직원")
    make_user(name="에픽직원", company_id=2)
    names = lambda h: {r["user_name"] for r in client.get("/api/leaves/balances", headers=_h(auth_headers, admin, h)).json()}
    assert "에픽직원" in names(EPIK) and "벤치직원" not in names(EPIK)
    assert "벤치직원" in names(BENCH) and "에픽직원" not in names(BENCH)


def test_user_requires_company_and_doc_prefix(client, db, make_user, auth_headers):
    admin = make_user(role=UserRole.admin, title=JobTitle.ceo)
    body = {"email": "new@x.co", "name": "새직원", "password": "pw1234", "hire_date": "2026-01-01"}
    assert client.post("/api/users", headers=auth_headers(admin), json=body).status_code == 422  # 소속 없음
    assert client.post("/api/users", headers=auth_headers(admin), json={**body, "company_ids": [9]}).status_code == 400
    r = client.post("/api/users", headers=auth_headers(admin), json={**body, "company_ids": [2]})
    assert r.status_code == 201 and r.json()["company_ids"] == [2]

    from app.models.project_document import ProjectDocType
    from app.services.project_document_template import next_doc_no

    token = start_scope()
    try:
        set_scope_company(2)
        assert next_doc_no(db, ProjectDocType.quotation, date(2026, 12, 2)).startswith("E1202-")
        set_scope_company(1)
        assert next_doc_no(db, ProjectDocType.quotation, date(2026, 12, 2)).startswith("1202-")
    finally:
        end_scope(token)


def test_company_info_edit_admin_only(client, make_user, auth_headers):
    admin = make_user(role=UserRole.admin, title=JobTitle.ceo)
    emp = make_user(company_id=2)
    body = {"name": "에픽바이오", "ceo_name": "홍길동", "reg_no": "123-45-67890"}
    assert client.put("/api/companies/2", headers=auth_headers(emp), json=body).status_code == 403
    r = client.put("/api/companies/2", headers=auth_headers(admin), json=body)
    assert r.status_code == 200 and r.json()["ceo_name"] == "홍길동"
