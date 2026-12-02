"""회사(벤치소프트·에픽바이오) 정보: 화면 위 회사 전환 목록, 설정 › 회사 정보(관리자), 직인 이미지."""
import os

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.config import settings
from app.core.company import allowed_company_ids, get_company
from app.core.deps import get_current_user, require_admin_or_site_admin
from app.database import get_db
from app.logging_config import get_logger
from app.models.company import Company
from app.models.user import User
from app.services.upload_check import IMAGE_TYPES, read_upload

router = APIRouter(prefix="/api/companies", tags=["companies"])
logger = get_logger("Companies")


class CompanyOut(BaseModel):
    id: int
    code: str
    name: str
    ceo_name: str
    address: str
    reg_no: str
    biz_type: str
    biz_class: str
    email: str
    phone: str
    doc_prefix: str
    has_stamp: bool


class CompanyIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    ceo_name: str = Field(default="", max_length=50)
    address: str = Field(default="", max_length=300)
    reg_no: str = Field(default="", max_length=20)
    biz_type: str = Field(default="", max_length=100)
    biz_class: str = Field(default="", max_length=100)
    email: str = Field(default="", max_length=255)
    phone: str = Field(default="", max_length=50)


def _out(c: Company) -> CompanyOut:
    return CompanyOut(
        id=c.id, code=c.code, name=c.name, ceo_name=c.ceo_name, address=c.address, reg_no=c.reg_no, biz_type=c.biz_type,
        biz_class=c.biz_class, email=c.email, phone=c.phone, doc_prefix=c.doc_prefix,
        has_stamp=bool(c.stamp_path and os.path.isfile(c.stamp_path)) or c.id == 1,  # 벤치소프트는 기존 직인이 있다
    )


@router.get("", response_model=list[CompanyOut])
def list_companies(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """이 직원이 고를 수 있는 회사 (관리자는 전부, 직원은 소속 회사). 화면 위 회사 전환에 쓴다."""
    ids = allowed_company_ids(db, current_user)
    rows = db.query(Company).filter(Company.id.in_(ids)).order_by(Company.sort_order, Company.id).all()
    logger.debug(f"[Companies] 고를 수 있는 회사: user_id={current_user.id}, ids={ids}")
    return [_out(c) for c in rows]


@router.get("/all", response_model=list[CompanyOut])
def list_all_companies(db: Session = Depends(get_db), current_user: User = Depends(require_admin_or_site_admin)):
    """관리자: 전체 회사 (직원 소속 지정·회사 정보 설정 화면)."""
    return [_out(c) for c in db.query(Company).order_by(Company.sort_order, Company.id).all()]


@router.put("/{company_id}", response_model=CompanyOut)
def update_company(company_id: int, payload: CompanyIn, db: Session = Depends(get_db), current_user: User = Depends(require_admin_or_site_admin)):
    c = get_company(db, company_id)
    for k, v in payload.model_dump().items():
        setattr(c, k, v.strip())
    db.commit()
    db.refresh(c)
    logger.debug(f"[Companies] 회사 정보 수정: id={company_id}, name={c.name}, by={current_user.id}")
    return _out(c)


@router.post("/{company_id}/stamp", response_model=CompanyOut)
def upload_stamp(company_id: int, file: UploadFile = File(...), db: Session = Depends(get_db), current_user: User = Depends(require_admin_or_site_admin)):
    """직인 이미지 (투명 배경 PNG 권장). 증명서·견적서 결재 직인 자리에 찍힌다."""
    c = get_company(db, company_id)
    data = read_upload(file, IMAGE_TYPES, max_bytes=5 * 1024 * 1024)
    folder = os.path.join(settings.documents_dir, "..", "company_stamps")
    os.makedirs(folder, exist_ok=True)
    ext = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}.get(file.content_type or "", "png")
    path = os.path.abspath(os.path.join(folder, f"company_{c.id}.{ext}"))
    with open(path, "wb") as fh:
        fh.write(data)
    c.stamp_path = path
    db.commit()
    db.refresh(c)
    logger.debug(f"[Companies] 직인 올림: id={company_id}, size={len(data)}, by={current_user.id}")
    return _out(c)


@router.get("/{company_id}/stamp")
def get_stamp(company_id: int, db: Session = Depends(get_db), current_user: User = Depends(require_admin_or_site_admin)):
    from app.core.company import company_stamp_path

    get_company(db, company_id)
    path = company_stamp_path(company_id)
    if path is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="직인이 없습니다.")
    return FileResponse(path)
