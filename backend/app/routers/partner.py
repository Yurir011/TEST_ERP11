"""협력업체 계정 관리(관리자)와 프로젝트 공유 설정(직원). 협력업체 화면 API 는 partner_view.py.

- accounts_router (/api/partner-accounts): 관리자가 협력업체 계정을 만들고 고친다 (비밀번호는 관리자만 정함)
- share_router (/api/projects/{id}/partner-share): 직원이 프로젝트를 업체에 공유하고, 버전별 공유 항목을 정한다
"""
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.deps import require_admin_or_site_admin, require_menu_access
from app.core.security import hash_password
from app.database import get_db
from app.logging_config import get_logger
from app.models.partner import PartnerAccount, ProjectPartnerShare
from app.models.project import Project
from app.models.project_release import RELEASE_CATEGORIES, ProjectRelease
from app.models.user import User
from app.schemas.partner import (
    PartnerAccountCreate,
    PartnerAccountOut,
    PartnerAccountUpdate,
    ProjectShareIn,
    ProjectShareOut,
    ReleaseShareIn,
)

logger = get_logger("Partner")

accounts_router = APIRouter(prefix="/api/partner-accounts", tags=["partner-accounts"])
share_router = APIRouter(prefix="/api/projects", tags=["partner-share"])



# ════════════════════════════════════════════════════════════
# 협력업체 계정 관리 (관리자)
# ════════════════════════════════════════════════════════════
def _account_out(a: PartnerAccount) -> PartnerAccountOut:
    return PartnerAccountOut(
        id=a.id,
        company_name=a.company_name,
        contact_name=a.contact_name,
        login_id=a.login_id,
        access_start=a.access_start,
        access_end=a.access_end,
        is_active=a.is_active,
        usable=a.is_usable(date.today()),
        created_at=a.created_at,
    )


@accounts_router.get("", response_model=list[PartnerAccountOut])
def list_partner_accounts(db: Session = Depends(get_db), current_user: User = Depends(require_admin_or_site_admin)):
    rows = db.query(PartnerAccount).order_by(PartnerAccount.company_name, PartnerAccount.login_id).all()
    logger.debug(f"[PartnerAccount] 목록: count={len(rows)}, by={current_user.id}")
    return [_account_out(a) for a in rows]


@accounts_router.get("/companies", response_model=list[str])
def list_partner_companies(db: Session = Depends(get_db), current_user: User = Depends(require_menu_access("projects"))):
    """공유할 때 고를 업체명 (지금 사용할 수 있는 계정이 있는 업체만)."""
    today = date.today()
    rows = (
        db.query(PartnerAccount.company_name)
        .filter(PartnerAccount.is_active.is_(True), PartnerAccount.access_start <= today, PartnerAccount.access_end >= today)
        .distinct()
        .order_by(PartnerAccount.company_name)
        .all()
    )
    logger.debug(f"[PartnerAccount] 업체명 목록: count={len(rows)}, by={current_user.id}")
    return [r[0] for r in rows]


@accounts_router.post("", response_model=PartnerAccountOut, status_code=status.HTTP_201_CREATED)
def create_partner_account(payload: PartnerAccountCreate, db: Session = Depends(get_db), current_user: User = Depends(require_admin_or_site_admin)):
    logger.debug(f"[PartnerAccount] 생성 시도: login_id={payload.login_id}, company={payload.company_name}, by={current_user.id}")
    a = PartnerAccount(
        company_name=payload.company_name,
        contact_name=(payload.contact_name or "").strip() or None,
        login_id=payload.login_id,
        hashed_password=hash_password(payload.password),
        access_start=payload.access_start,
        access_end=payload.access_end,
        is_active=True,
        created_by=current_user.id,
    )
    db.add(a)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"이미 있는 아이디입니다: {payload.login_id}")
    db.refresh(a)
    logger.debug(f"[PartnerAccount] 생성 완료: id={a.id}")
    return _account_out(a)


@accounts_router.put("/{account_id}", response_model=PartnerAccountOut)
def update_partner_account(account_id: int, payload: PartnerAccountUpdate, db: Session = Depends(get_db), current_user: User = Depends(require_admin_or_site_admin)):
    a = db.get(PartnerAccount, account_id)
    if a is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="계정을 찾을 수 없습니다.")
    a.company_name = payload.company_name
    a.contact_name = (payload.contact_name or "").strip() or None
    a.access_start = payload.access_start
    a.access_end = payload.access_end
    a.is_active = payload.is_active
    if payload.password:
        a.hashed_password = hash_password(payload.password)
    db.commit()
    db.refresh(a)
    logger.debug(f"[PartnerAccount] 수정: id={account_id}, password_changed={bool(payload.password)}, by={current_user.id}")
    return _account_out(a)


@accounts_router.delete("/{account_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_partner_account(account_id: int, db: Session = Depends(get_db), current_user: User = Depends(require_admin_or_site_admin)):
    a = db.get(PartnerAccount, account_id)
    if a is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="계정을 찾을 수 없습니다.")
    db.delete(a)
    db.commit()
    logger.debug(f"[PartnerAccount] 삭제: id={account_id}, by={current_user.id}")


# ════════════════════════════════════════════════════════════
# 프로젝트 공유 설정 (직원, 프로젝트관리 권한)
# ════════════════════════════════════════════════════════════
def _share_out(db: Session, project: Project) -> ProjectShareOut:
    companies = [r[0] for r in db.query(ProjectPartnerShare.company_name).filter(ProjectPartnerShare.project_id == project.id).order_by(ProjectPartnerShare.company_name).all()]
    releases = db.query(ProjectRelease).filter(ProjectRelease.project_id == project.id).order_by(ProjectRelease.id).all()
    return ProjectShareOut(
        companies=companies,
        bom_qty_write=project.partner_bom_qty_write,
        releases=[ReleaseShareIn(release_id=r.id, categories=list(r.partner_categories or [])) for r in releases if r.partner_categories],
    )


def _project_or_404(db: Session, project_id: int) -> Project:
    p = db.get(Project, project_id)
    if p is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="프로젝트를 찾을 수 없습니다.")
    return p


@share_router.get("/{project_id}/partner-share", response_model=ProjectShareOut)
def get_project_share(project_id: int, db: Session = Depends(get_db), current_user: User = Depends(require_menu_access("projects"))):
    p = _project_or_404(db, project_id)
    logger.debug(f"[PartnerShare] 조회: project_id={project_id}, by={current_user.id}")
    return _share_out(db, p)


@share_router.put("/{project_id}/partner-share", response_model=ProjectShareOut)
def set_project_share(project_id: int, payload: ProjectShareIn, db: Session = Depends(get_db), current_user: User = Depends(require_menu_access("projects"))):
    """[완료] 를 누르면 한 번에 저장: 공유 업체 목록, BOM 수량 수정 허용, 버전별 공유 항목."""
    p = _project_or_404(db, project_id)
    logger.debug(f"[PartnerShare] 저장 시도: project_id={project_id}, companies={payload.companies}, bom_write={payload.bom_qty_write}, by={current_user.id}")

    wanted = sorted({c.strip() for c in payload.companies if c and c.strip()})
    known = {r[0] for r in db.query(PartnerAccount.company_name).distinct().all()}
    unknown = [c for c in wanted if c not in known]
    if unknown:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"협력업체 계정이 없는 업체입니다: {', '.join(unknown)}")

    releases = {r.id: r for r in db.query(ProjectRelease).filter(ProjectRelease.project_id == p.id).all()}
    new_cats: dict[int, list[str]] = {}
    for item in payload.releases:
        if item.release_id not in releases:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="이 프로젝트의 파일 버전이 아닙니다.")
        bad = [c for c in item.categories if c not in RELEASE_CATEGORIES]
        if bad:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"알 수 없는 항목입니다: {', '.join(bad)}")
        new_cats[item.release_id] = [c for c in RELEASE_CATEGORIES if c in item.categories]

    existing = {s.company_name: s for s in db.query(ProjectPartnerShare).filter(ProjectPartnerShare.project_id == p.id).all()}
    for name, share in existing.items():
        if name not in wanted:
            db.delete(share)
    for name in wanted:
        if name not in existing:
            db.add(ProjectPartnerShare(project_id=p.id, company_name=name, created_by=current_user.id))
    for rid, r in releases.items():
        cats = new_cats.get(rid, [])
        if list(r.partner_categories or []) != cats:
            r.partner_categories = cats
    p.partner_bom_qty_write = payload.bom_qty_write
    db.commit()
    db.refresh(p)
    logger.debug(f"[PartnerShare] 저장 완료: project_id={project_id}, companies={wanted}")
    return _share_out(db, p)
