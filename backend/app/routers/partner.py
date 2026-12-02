"""협력업체 공유.

- partner_router (/api/partner): 협력업체 로그인·내 정보·공유받은 프로젝트(읽기 전용)·공유 파일 받기·BOM 수량 수정
- accounts_router (/api/partner-accounts): 관리자가 협력업체 계정을 만들고 고친다 (비밀번호는 관리자만 정함)
- share_router (/api/projects/{id}/partner-share): 직원이 프로젝트를 업체에 공유하고, 버전별 공유 항목을 정한다
"""
import os
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import FileResponse
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload, selectinload

from app.core.audit import record_event, set_current_partner
from app.core.deps import get_current_partner, require_admin_or_site_admin, require_menu_access
from app.core.security import create_access_token, hash_password, verify_password
from app.database import get_db
from app.logging_config import get_logger
from app.models.material import Material
from app.models.notification import Notification
from app.models.partner import PartnerAccount, ProjectPartnerShare
from app.models.project import Project, ProjectStatus
from app.models.project_bom import ProjectBomLine
from app.models.project_note import ProjectDateNote
from app.models.project_release import RELEASE_CATEGORIES, ProjectRelease, ProjectReleaseFile
from app.models.user import User
from app.routers.auth import login_throttle
from app.schemas.partner import (
    PartnerAccountCreate,
    PartnerAccountOut,
    PartnerAccountUpdate,
    PartnerBomLineOut,
    PartnerBomQtyIn,
    PartnerFileOut,
    PartnerLoginIn,
    PartnerMeOut,
    PartnerNoteOut,
    PartnerProjectDetailOut,
    PartnerProjectOut,
    PartnerReleaseOut,
    PartnerStageOut,
    ProjectShareIn,
    ProjectShareOut,
    ReleaseShareIn,
)
from app.schemas.user import TokenResponse

logger = get_logger("Partner")

partner_router = APIRouter(prefix="/api/partner", tags=["partner"])
accounts_router = APIRouter(prefix="/api/partner-accounts", tags=["partner-accounts"])
share_router = APIRouter(prefix="/api/projects", tags=["partner-share"])

# 협력업체에 보이는 프로젝트 상태 (폐기한 프로젝트는 공유했더라도 보이지 않는다)
VISIBLE_STATUSES = (ProjectStatus.estimate, ProjectStatus.in_progress, ProjectStatus.completed)


# ════════════════════════════════════════════════════════════
# 협력업체 화면
# ════════════════════════════════════════════════════════════
def _partner(account: PartnerAccount = Depends(get_current_partner)) -> PartnerAccount:
    set_current_partner(account.company_name, account.contact_name, account.login_id)  # 변경 이력의 "누가"
    return account


@partner_router.post("/login", response_model=TokenResponse)
def partner_login(payload: PartnerLoginIn, request: Request, db: Session = Depends(get_db)):
    login_id = payload.login_id.strip()
    client_ip = request.client.host if request.client else None
    logger.debug(f"[Partner] 로그인 시도: login_id={login_id}")
    wait = login_throttle.retry_after(f"partner:{login_id}", client_ip)
    if wait > 0:
        logger.warning(f"[Partner] 로그인 시도 제한 중: login_id={login_id}, ip={client_ip}, 남은 {wait}초")
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"로그인에 여러 번 실패해 잠시 막혔습니다. 약 {(wait + 59) // 60}분 뒤에 다시 시도해주세요.",
            headers={"Retry-After": str(wait)},
        )
    account = db.query(PartnerAccount).filter(PartnerAccount.login_id == login_id).first()
    if account is None or not verify_password(payload.password, account.hashed_password):
        login_throttle.record_failure(f"partner:{login_id}", client_ip)
        record_event(db, "login_failed", "partner_account", account.id if account else None, f"협력업체 로그인 실패: {login_id}")
        db.commit()
        logger.debug(f"[Partner] 로그인 실패: login_id={login_id}")
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="아이디 또는 비밀번호가 올바르지 않습니다.")
    if not account.is_usable(date.today()):
        logger.debug(f"[Partner] 사용 기간 밖 또는 중지된 계정: login_id={login_id}")
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="사용 기간이 아니거나 사용이 중지된 계정입니다. 담당자에게 문의해 주세요.")
    login_throttle.record_success(f"partner:{login_id}", client_ip)
    set_current_partner(account.company_name, account.contact_name, account.login_id)
    record_event(db, "login_success", "partner_account", account.id, f"협력업체 로그인: {account.company_name} ({login_id})")
    db.commit()
    logger.debug(f"[Partner] 로그인 성공: login_id={login_id}, company={account.company_name}")
    return TokenResponse(access_token=create_access_token(subject=f"partner:{account.id}", extra_claims={"typ": "partner", "pid": account.id}))


@partner_router.get("/me", response_model=PartnerMeOut)
def partner_me(account: PartnerAccount = Depends(_partner)):
    return PartnerMeOut(
        id=account.id,
        company_name=account.company_name,
        contact_name=account.contact_name,
        login_id=account.login_id,
        access_start=account.access_start,
        access_end=account.access_end,
    )


def _shared_project_or_404(db: Session, account: PartnerAccount, project_id: int) -> Project:
    """이 업체에 공유된 프로젝트만. 공유 안 된 프로젝트는 존재 여부도 알리지 않게 404."""
    project = (
        db.query(Project)
        .options(joinedload(Project.client))
        .join(ProjectPartnerShare, ProjectPartnerShare.project_id == Project.id)
        .filter(Project.id == project_id, ProjectPartnerShare.company_name == account.company_name, Project.status.in_(VISIBLE_STATUSES))
        .first()
    )
    if project is None:
        logger.debug(f"[Partner] 공유되지 않은 프로젝트 접근: project_id={project_id}, company={account.company_name}")
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="프로젝트를 찾을 수 없습니다.")
    return project


def _project_out(p: Project) -> dict:
    return dict(
        id=p.id,
        name=p.name,
        client_name=p.client.name,
        status=p.status.value,
        start_date=p.start_date,
        end_date=p.end_date,
        progress_percent=p.progress_percent,
    )


def _shared_releases(db: Session, project_id: int) -> list[ProjectRelease]:
    rows = (
        db.query(ProjectRelease)
        .options(selectinload(ProjectRelease.files))
        .filter(ProjectRelease.project_id == project_id)
        .order_by(ProjectRelease.release_date.desc(), ProjectRelease.id.desc())
        .all()
    )
    return [r for r in rows if r.partner_categories]


def _bom_shared(releases: list[ProjectRelease]) -> bool:
    return any("bom" in r.partner_categories for r in releases)


@partner_router.get("/projects", response_model=list[PartnerProjectOut])
def partner_projects(db: Session = Depends(get_db), account: PartnerAccount = Depends(_partner)):
    rows = (
        db.query(Project)
        .options(joinedload(Project.client))
        .join(ProjectPartnerShare, ProjectPartnerShare.project_id == Project.id)
        .filter(ProjectPartnerShare.company_name == account.company_name, Project.status.in_(VISIBLE_STATUSES))
        .order_by(Project.updated_at.desc())
        .all()
    )
    logger.debug(f"[Partner] 공유 프로젝트 목록: company={account.company_name}, count={len(rows)}")
    return [PartnerProjectOut(**_project_out(p)) for p in rows]


@partner_router.get("/projects/{project_id}", response_model=PartnerProjectDetailOut)
def partner_project_detail(project_id: int, db: Session = Depends(get_db), account: PartnerAccount = Depends(_partner)):
    p = _shared_project_or_404(db, account, project_id)
    releases = _shared_releases(db, p.id)
    notes = (
        db.query(ProjectDateNote)
        .options(joinedload(ProjectDateNote.author))
        .filter(ProjectDateNote.project_id == p.id)
        .order_by(ProjectDateNote.note_date.desc(), ProjectDateNote.id.asc())
        .all()
    )
    logger.debug(f"[Partner] 프로젝트 상세: project_id={p.id}, company={account.company_name}, releases={len(releases)}")
    return PartnerProjectDetailOut(
        **_project_out(p),
        memo=p.memo,
        stages=[PartnerStageOut(id=s.id, name=s.name, start_date=s.start_date, end_date=s.end_date, progress_percent=s.progress_percent) for s in p.progress_stages],
        notes=[
            PartnerNoteOut(id=n.id, parent_id=n.parent_id, note_date=n.note_date, content=n.content, author_name=n.author.name if n.author else None, created_at=n.created_at)
            for n in notes
        ],
        releases=[
            PartnerReleaseOut(
                id=r.id,
                version=r.version,
                release_date=r.release_date,
                categories=[c for c in RELEASE_CATEGORIES if c in r.partner_categories],
                files=[PartnerFileOut(id=f.id, category=f.category, group=f.group, filename=f.filename, file_size=f.file_size) for f in r.files if f.category in r.partner_categories],
            )
            for r in releases
        ],
        bom_shared=_bom_shared(releases),
        bom_qty_write=_bom_shared(releases) and p.partner_bom_qty_write,
    )


@partner_router.get("/projects/{project_id}/releases/{release_id}/files/{file_id}/file")
def partner_download(project_id: int, release_id: int, file_id: int, db: Session = Depends(get_db), account: PartnerAccount = Depends(_partner)):
    p = _shared_project_or_404(db, account, project_id)
    f = (
        db.query(ProjectReleaseFile)
        .join(ProjectRelease, ProjectRelease.id == ProjectReleaseFile.release_id)
        .filter(ProjectReleaseFile.id == file_id, ProjectRelease.id == release_id, ProjectRelease.project_id == p.id)
        .first()
    )
    if f is None or f.category not in (f.release.partner_categories or []):
        logger.debug(f"[Partner] 공유되지 않은 파일 받기 거부: file_id={file_id}, company={account.company_name}")
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="파일을 찾을 수 없습니다.")
    if not os.path.isfile(f.file_path):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="저장된 파일을 찾을 수 없습니다.")
    record_event(db, "partner_download", "project_release_file", f.id, f"협력업체 파일 받기: {p.name} · {f.release.version} · {f.filename}")
    db.commit()
    logger.debug(f"[Partner] 파일 받기: project_id={p.id}, file_id={f.id}, company={account.company_name}")
    return FileResponse(f.file_path, media_type="application/octet-stream", filename=f.filename)


def _bom_lines(db: Session, project_id: int) -> list[ProjectBomLine]:
    return (
        db.query(ProjectBomLine)
        .options(selectinload(ProjectBomLine.material))
        .filter(ProjectBomLine.project_id == project_id)
        .order_by(ProjectBomLine.id)
        .all()
    )


def _bom_out(line: ProjectBomLine) -> PartnerBomLineOut:
    # 재고·출고 같은 사내 정보는 넣지 않는다
    m: Material | None = line.material
    return PartnerBomLineOut(id=line.id, code=m.code if m else None, item_name=m.name if m else line.item_name, quantity=line.quantity, note=line.note)


@partner_router.get("/projects/{project_id}/bom", response_model=list[PartnerBomLineOut])
def partner_bom(project_id: int, db: Session = Depends(get_db), account: PartnerAccount = Depends(_partner)):
    p = _shared_project_or_404(db, account, project_id)
    if not _bom_shared(_shared_releases(db, p.id)):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="공유된 BOM 이 없습니다.")
    lines = _bom_lines(db, p.id)
    logger.debug(f"[Partner] BOM 조회: project_id={p.id}, count={len(lines)}, company={account.company_name}")
    return [_bom_out(x) for x in lines]


@partner_router.put("/projects/{project_id}/bom/{line_id}/quantity", response_model=PartnerBomLineOut)
def partner_bom_quantity(project_id: int, line_id: int, payload: PartnerBomQtyIn, db: Session = Depends(get_db), account: PartnerAccount = Depends(_partner)):
    """BOM 쓰기 = 수량만. 다른 칸(자재·비고)은 바꿀 수 없다."""
    p = _shared_project_or_404(db, account, project_id)
    if not (_bom_shared(_shared_releases(db, p.id)) and p.partner_bom_qty_write):
        logger.debug(f"[Partner] BOM 수량 수정 권한 없음: project_id={p.id}, company={account.company_name}")
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="BOM 수량을 고칠 권한이 없습니다.")
    line = db.query(ProjectBomLine).options(selectinload(ProjectBomLine.material)).filter(ProjectBomLine.id == line_id, ProjectBomLine.project_id == p.id).first()
    if line is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="BOM 줄을 찾을 수 없습니다.")
    before = line.quantity
    if before != payload.quantity:
        line.quantity = payload.quantity
        name = line.material.name if line.material else line.item_name
        who = f"{account.company_name}({account.contact_name or account.login_id})"
        record_event(db, "partner_bom_quantity", "project_bom_line", line.id, f"협력업체 BOM 수량 수정: {p.name} · {name} {before} → {payload.quantity}", {"quantity": [before, payload.quantity]})
        db.add(Notification(user_id=p.created_by, title="협력업체가 BOM 수량을 고쳤습니다", message=f"{who} · {p.name} · {name}: {before} → {payload.quantity}", link=f"/projects/{p.id}"))
        db.commit()
    logger.debug(f"[Partner] BOM 수량 수정: project_id={p.id}, line_id={line_id}, {before} -> {payload.quantity}, company={account.company_name}")
    return _bom_out(line)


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
