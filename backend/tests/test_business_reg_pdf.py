"""사업자등록증 PDF 인식: 글자가 든 PDF 는 글자를 바로 읽고, 글자 없는 스캔 PDF 는 첫 쪽을 그림으로 바꿔 OCR 한다."""
import pymupdf

from app.models.user import JobTitle, UserRole
from app.services import business_reg_ocr
from app.services.business_reg_ocr import BusinessRegFields, recognize_business_registration_pdf

LINES = [
    "사업자등록증",
    "(법인사업자)",
    "등록번호 : 123-81-45678",
    "법인명(단체명) : 주식회사 벤치",
    "대 표 자 : 홍길동",
    "사업장 소재지 : 서울특별시 강남구 테헤란로 1",
]


def _text_pdf() -> bytes:
    doc = pymupdf.open()
    page = doc.new_page()
    for i, line in enumerate(LINES):
        page.insert_text((72, 72 + i * 24), line, fontname="korea", fontsize=12)
    return doc.tobytes()


def _blank_pdf() -> bytes:
    doc = pymupdf.open()
    doc.new_page()
    return doc.tobytes()


def test_text_pdf_reads_text_layer(monkeypatch):
    monkeypatch.setattr(business_reg_ocr, "recognize_business_registration", lambda b: (_ for _ in ()).throw(AssertionError("OCR 하면 안 됨")))
    f = recognize_business_registration_pdf(_text_pdf())
    assert f.biz_reg_no == "123-81-45678"
    assert f.ceo_name == "홍길동"


def test_scanned_pdf_falls_back_to_ocr(monkeypatch):
    seen = {}

    def fake_ocr(png: bytes) -> BusinessRegFields:
        seen["png"] = png[:8]
        return BusinessRegFields(biz_reg_no="111-22-33333")

    monkeypatch.setattr(business_reg_ocr, "recognize_business_registration", fake_ocr)
    assert recognize_business_registration_pdf(_blank_pdf()).biz_reg_no == "111-22-33333"
    assert seen["png"] == b"\x89PNG\r\n\x1a\n"


def test_endpoint_accepts_pdf(client, make_user, auth_headers):
    admin = make_user(role=UserRole.admin, title=JobTitle.ceo)
    r = client.post("/api/clients/ocr/business-registration", headers=auth_headers(admin), files={"file": ("reg.pdf", _text_pdf(), "application/pdf")})
    assert r.status_code == 200
    assert r.json()["biz_reg_no"] == "123-81-45678"
    bad = client.post("/api/clients/ocr/business-registration", headers=auth_headers(admin), files={"file": ("a.txt", b"hello", "text/plain")})
    assert bad.status_code == 400
