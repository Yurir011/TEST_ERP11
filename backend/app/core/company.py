"""회사 분리: 이번 요청이 어느 회사(벤치소프트·에픽바이오) 자료를 다루는지 정한다.

- 화면은 고른 회사를 X-Company-Id 머리글로 보낸다. 없으면 그 직원이 볼 수 있는 첫 회사.
- 관리자(대표·사이트관리자)는 모든 회사를, 직원은 소속(겸직이면 여럿) 회사만 고를 수 있다. 다른 회사를 보내면 403.
- 정한 회사는 company_scope 에 넣어 회사별 자료 표를 자동으로 거른다 (deps.get_current_user 에서 호출).
"""
import os
from dataclasses import dataclass

from fastapi import HTTPException, Request, status
from sqlalchemy.orm import Session

from app.core.company_scope import scope_company_id, set_scope_company
from app.logging_config import get_logger
from app.models.company import Company, UserCompany
from app.models.user import User, is_admin_role

logger = get_logger("Company")

COMPANY_HEADER = "X-Company-Id"


def user_company_ids(db: Session, user_id: int) -> list[int]:
    rows = db.query(UserCompany.company_id).filter(UserCompany.user_id == user_id).all()
    return [r[0] for r in rows]


def allowed_company_ids(db: Session, user: User) -> list[int]:
    """이 직원이 고를 수 있는 회사 (보여 주는 순서대로)."""
    q = db.query(Company.id).order_by(Company.sort_order, Company.id)
    if not is_admin_role(user.role):
        q = q.join(UserCompany, UserCompany.company_id == Company.id).filter(UserCompany.user_id == user.id)
    return [r[0] for r in q.all()]


def resolve_request_company(request: Request, db: Session, user: User) -> int:
    """머리글의 회사를 확인해 이번 요청의 회사로 정한다."""
    allowed = allowed_company_ids(db, user)
    if not allowed:
        logger.warning(f"[Company] 소속 회사가 없는 직원: user_id={user.id}")
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="소속 회사가 지정되지 않았습니다. 관리자에게 문의해 주세요.")
    raw = request.headers.get(COMPANY_HEADER)
    cid = allowed[0]
    if raw:
        try:
            cid = int(raw)
        except ValueError:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="잘못된 회사 값입니다.")
        if cid not in allowed:
            logger.debug(f"[Company] 볼 수 없는 회사 요청 거부: user_id={user.id}, company_id={cid}")
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="이 회사의 자료를 볼 권한이 없습니다.")
    set_scope_company(cid)
    return cid


def current_company_id() -> int:
    """로그인한 요청에서 지금 회사 (로그인 확인이 먼저 끝나 있어야 한다)."""
    cid = scope_company_id()
    if cid is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="회사가 정해지지 않았습니다.")
    return cid


def company_member_ids(db: Session, company_id: int) -> set[int]:
    """이 회사 소속 직원 id (근태·연차처럼 직원 기준으로 나누는 자료에 쓴다)."""
    return {r[0] for r in db.query(UserCompany.user_id).filter(UserCompany.company_id == company_id).all()}


def get_company(db: Session, company_id: int) -> Company:
    c = db.get(Company, company_id)
    if c is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="회사를 찾을 수 없습니다.")
    return c


def scoped_company(db: Session, company_id: int | None = None) -> Company:
    """주어진 회사(없으면 이번 요청의 회사, 요청 밖이면 벤치소프트). 문서번호 앞글자·문서에 찍는 회사 정보에 쓴다."""
    cid = company_id or scope_company_id() or 1
    return get_company(db, cid)


@dataclass(frozen=True)
class CompanyInfo:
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
    stamp_path: str | None


def company_info(company_id: int | None = None) -> CompanyInfo:
    """문서·PDF·세금계산서에 찍는 회사 정보 (주어진 회사, 없으면 이번 요청의 회사, 요청 밖이면 벤치소프트).
    예전에는 .env 의 COMPANY_* 하나였고, 지금은 설정 › 회사 정보(companies 표)의 값이다."""
    from app.database import SessionLocal  # 순환 import 방지

    cid = company_id or scope_company_id() or 1
    with SessionLocal() as s:
        c = s.get(Company, cid)
        if c is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="회사를 찾을 수 없습니다.")
        info = CompanyInfo(
            id=c.id, code=c.code, name=c.name, ceo_name=c.ceo_name, address=c.address, reg_no=c.reg_no, biz_type=c.biz_type,
            biz_class=c.biz_class, email=c.email, phone=c.phone, doc_prefix=c.doc_prefix, stamp_path=c.stamp_path,
        )
    logger.debug(f"[Company] 문서용 회사 정보: company_id={cid}, name={info.name}")
    return info


DEFAULT_STAMP_PATH = os.path.join(os.path.dirname(__file__), "..", "assets", "stamp.png")  # 벤치소프트 기존 직인


def company_stamp_path(company_id: int | None = None) -> str | None:
    """회사 직인 이미지 경로. 설정에서 올린 것이 있으면 그것, 없으면 벤치소프트만 기존 직인, 다른 회사는 없음(None)."""
    info = company_info(company_id)
    if info.stamp_path and os.path.isfile(info.stamp_path):
        return info.stamp_path
    if info.id == 1 and os.path.isfile(DEFAULT_STAMP_PATH):
        return DEFAULT_STAMP_PATH
    return None
