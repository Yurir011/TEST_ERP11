"""협력업체 화면 API (/api/partner).

화면은 직원의 프로젝트관리 화면(목록·상세)을 그대로 쓰고 읽기 전용으로 보여 준다. 프론트는 협력업체로 로그인했을 때
/api/projects/... 요청을 /api/partner/projects/... 로 바꿔 보내므로, 아래 GET 들은 직원 API 와 같은 주소 모양·같은 응답 모양이고
이 업체에 공유된 프로젝트와 공유한 파일 항목만 돌려준다. 쓰기는 BOM 엑셀의 '수량' 칸 하나뿐이다.
"""
import os
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session, joinedload, selectinload

from app.core.audit import record_event, set_current_partner
from app.core.deps import get_current_partner
from app.core.security import create_access_token, verify_password
from app.database import get_db
from app.logging_config import get_logger
from app.models.notification import Notification
from app.models.partner import PartnerAccount, ProjectPartnerShare
from app.models.project import Project, ProjectStatus
from app.models.project_delivery import ProjectDelivery
from app.models.project_note import ProjectDateNote
from app.models.project_release import RELEASE_CATEGORIES, ProjectRelease, ProjectReleaseFile
from app.routers import project_notes as notes_router
from app.routers import projects as projects_router
from app.routers.auth import login_throttle
from app.schemas.partner import BomSheetQtyIn, PartnerLoginIn, PartnerMeOut
from app.schemas.project import ProjectOut, ProjectProgressOverviewOut
from app.schemas.project_delivery import DeliveryListOut
from app.schemas.project_note import ProjectNoteOut
from app.schemas.project_progress import ProgressStageOut
from app.schemas.project_release import ReleaseFileOut, ReleaseOut
from app.schemas.user import TokenResponse
from app.services.bom_sheet import BomSheetError, read_bom_sheet, set_bom_quantities

logger = get_logger("Partner")
router = APIRouter(prefix="/api/partner", tags=["partner"])

# 협력업체에 보이는 프로젝트 상태 (폐기한 프로젝트는 공유했더라도 보이지 않는다)
VISIBLE_STATUSES = (ProjectStatus.estimate, ProjectStatus.in_progress, ProjectStatus.completed)


def _partner(account: PartnerAccount = Depends(get_current_partner)) -> PartnerAccount:
    set_current_partner(account.company_name, account.contact_name, account.login_id)  # 변경 이력의 "누가"
    return account


@router.post("/login", response_model=TokenResponse)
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


@router.get("/me", response_model=PartnerMeOut)
def partner_me(account: PartnerAccount = Depends(_partner)):
    return PartnerMeOut(
        id=account.id,
        company_name=account.company_name,
        contact_name=account.contact_name,
        login_id=account.login_id,
        access_start=account.access_start,
        access_end=account.access_end,
    )


def _shared_ids(db: Session, account: PartnerAccount) -> set[int]:
    rows = (
        db.query(Project.id)
        .join(ProjectPartnerShare, ProjectPartnerShare.project_id == Project.id)
        .filter(ProjectPartnerShare.company_name == account.company_name, Project.status.in_(VISIBLE_STATUSES))
        .all()
    )
    return {r[0] for r in rows}


def _shared_project_or_404(db: Session, account: PartnerAccount, project_id: int) -> Project:
    """이 업체에 공유된 프로젝트만. 공유 안 된 프로젝트는 존재 여부도 알리지 않게 404."""
    if project_id not in _shared_ids(db, account):
        logger.debug(f"[Partner] 공유되지 않은 프로젝트 접근: project_id={project_id}, company={account.company_name}")
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="프로젝트를 찾을 수 없습니다.")
    return db.query(Project).options(joinedload(Project.client), joinedload(Project.creator)).filter(Project.id == project_id).one()


@router.get("/projects", response_model=list[ProjectOut])
def partner_projects(
    status_filter: ProjectStatus | None = Query(default=None, alias="status"),
    q: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    db: Session = Depends(get_db),
    account: PartnerAccount = Depends(_partner),
):
    ids = _shared_ids(db, account)
    rows = projects_router.list_projects(status_filter=status_filter, q=q, date_from=date_from, date_to=date_to, db=db, current_user=None)  # type: ignore[arg-type]
    rows = [p for p in rows if p.id in ids]
    logger.debug(f"[Partner] 공유 프로젝트 목록: company={account.company_name}, count={len(rows)}")
    return rows


@router.get("/projects/progress-overview", response_model=list[ProjectProgressOverviewOut])
def partner_progress_overview(db: Session = Depends(get_db), account: PartnerAccount = Depends(_partner)):
    items = projects_router.build_progress_overview(db, _shared_ids(db, account))
    logger.debug(f"[Partner] 진행 현황: company={account.company_name}, count={len(items)}")
    return items


@router.get("/projects/{project_id}", response_model=ProjectOut)
def partner_project(project_id: int, db: Session = Depends(get_db), account: PartnerAccount = Depends(_partner)):
    p = _shared_project_or_404(db, account, project_id)
    logger.debug(f"[Partner] 프로젝트 상세: project_id={p.id}, company={account.company_name}")
    return projects_router._outs(db, [p])[0]


@router.get("/projects/{project_id}/rounds", response_model=list[ProjectOut])
def partner_rounds(project_id: int, db: Session = Depends(get_db), account: PartnerAccount = Depends(_partner)):
    """같은 묶음의 회차 중 이 업체에 공유된 것만."""
    p = _shared_project_or_404(db, account, project_id)
    members = [p]
    if p.series_id is not None:
        ids = _shared_ids(db, account)
        members = db.query(Project).options(joinedload(Project.client), joinedload(Project.creator)).filter(Project.series_id == p.series_id, Project.id.in_(ids)).all()
    members.sort(key=lambda m: (m.start_date or m.created_at.date(), m.id))
    return projects_router._outs(db, members)


@router.get("/projects/{project_id}/progress-stages", response_model=list[ProgressStageOut])
def partner_stages(project_id: int, db: Session = Depends(get_db), account: PartnerAccount = Depends(_partner)):
    return _shared_project_or_404(db, account, project_id).progress_stages


@router.get("/projects/{project_id}/deliveries", response_model=DeliveryListOut)
def partner_deliveries(project_id: int, db: Session = Depends(get_db), account: PartnerAccount = Depends(_partner)):
    p = _shared_project_or_404(db, account, project_id)
    items = db.query(ProjectDelivery).filter(ProjectDelivery.project_id == p.id).order_by(ProjectDelivery.delivered_on.desc(), ProjectDelivery.id.desc()).all()
    return DeliveryListOut(items=items, total_count=len(items), total_quantity=sum(d.quantity for d in items))


@router.get("/projects/{project_id}/date-notes", response_model=list[ProjectNoteOut])
def partner_date_notes(project_id: int, db: Session = Depends(get_db), account: PartnerAccount = Depends(_partner)):
    p = _shared_project_or_404(db, account, project_id)
    notes = (
        db.query(ProjectDateNote)
        .options(joinedload(ProjectDateNote.author))
        .filter(ProjectDateNote.project_id == p.id)
        .order_by(ProjectDateNote.note_date.desc(), ProjectDateNote.id.asc())
        .all()
    )
    names = {n.id: (n.author.name if n.author else None) for n in notes}
    return [notes_router._out(n, names) for n in notes]


def _shared_release_out(r: ProjectRelease) -> ReleaseOut:
    cats = [c for c in RELEASE_CATEGORIES if c in (r.partner_categories or [])]
    return ReleaseOut(
        id=r.id,
        project_id=r.project_id,
        version=r.version,
        release_date=r.release_date,
        files=[ReleaseFileOut(id=f.id, category=f.category, group=f.group, filename=f.filename, file_size=f.file_size, created_at=f.created_at) for f in r.files if f.category in cats],
        partner_categories=cats,
    )


@router.get("/projects/{project_id}/releases", response_model=list[ReleaseOut])
def partner_releases(project_id: int, db: Session = Depends(get_db), account: PartnerAccount = Depends(_partner)):
    """공유 항목이 하나라도 있는 버전만, 그 항목의 파일만."""
    p = _shared_project_or_404(db, account, project_id)
    rows = (
        db.query(ProjectRelease)
        .options(selectinload(ProjectRelease.files))
        .filter(ProjectRelease.project_id == p.id)
        .order_by(ProjectRelease.release_date.desc(), ProjectRelease.id.desc())
        .all()
    )
    out = [_shared_release_out(r) for r in rows if r.partner_categories]
    logger.debug(f"[Partner] 파일 버전 목록: project_id={p.id}, count={len(out)}, company={account.company_name}")
    return out


def _shared_file_or_404(db: Session, account: PartnerAccount, project_id: int, release_id: int, file_id: int) -> tuple[Project, ProjectReleaseFile]:
    p = _shared_project_or_404(db, account, project_id)
    f = (
        db.query(ProjectReleaseFile)
        .join(ProjectRelease, ProjectRelease.id == ProjectReleaseFile.release_id)
        .filter(ProjectReleaseFile.id == file_id, ProjectRelease.id == release_id, ProjectRelease.project_id == p.id)
        .first()
    )
    if f is None or f.category not in (f.release.partner_categories or []):
        logger.debug(f"[Partner] 공유되지 않은 파일 접근 거부: file_id={file_id}, company={account.company_name}")
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="파일을 찾을 수 없습니다.")
    if not os.path.isfile(f.file_path):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="저장된 파일을 찾을 수 없습니다.")
    return p, f


@router.get("/projects/{project_id}/releases/{release_id}/files/{file_id}/file")
def partner_download(project_id: int, release_id: int, file_id: int, db: Session = Depends(get_db), account: PartnerAccount = Depends(_partner)):
    p, f = _shared_file_or_404(db, account, project_id, release_id, file_id)
    record_event(db, "partner_download", "project_release_file", f.id, f"협력업체 파일 받기: {p.name} · {f.release.version} · {f.filename}")
    db.commit()
    logger.debug(f"[Partner] 파일 받기: project_id={p.id}, file_id={f.id}, company={account.company_name}")
    return FileResponse(f.file_path, media_type="application/octet-stream", filename=f.filename)


def _bom_xlsx_or_400(f: ProjectReleaseFile) -> None:
    if f.category != "bom" or not f.filename.lower().endswith((".xlsx", ".xlsm")):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="BOM 항목의 엑셀(.xlsx) 파일만 화면으로 볼 수 있습니다.")


@router.get("/projects/{project_id}/releases/{release_id}/files/{file_id}/sheet")
def partner_bom_sheet(project_id: int, release_id: int, file_id: int, sheet: str | None = None, db: Session = Depends(get_db), account: PartnerAccount = Depends(_partner)):
    """BOM 엑셀 보기 (직원 화면과 같은 표). can_edit 이면 '수량' 칸을 고쳐 저장할 수 있다."""
    p, f = _shared_file_or_404(db, account, project_id, release_id, file_id)
    _bom_xlsx_or_400(f)
    with open(f.file_path, "rb") as fh:
        content = fh.read()
    try:
        data = read_bom_sheet(content, sheet)
    except BomSheetError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    data["can_edit"] = bool(p.partner_bom_qty_write) and data.get("qty_col") is not None
    logger.debug(f"[Partner] BOM 엑셀 보기: file_id={f.id}, sheet={data['sheet']}, can_edit={data['can_edit']}, company={account.company_name}")
    return data


@router.put("/projects/{project_id}/releases/{release_id}/files/{file_id}/sheet/quantities")
def partner_bom_sheet_quantities(
    project_id: int, release_id: int, file_id: int, payload: BomSheetQtyIn, db: Session = Depends(get_db), account: PartnerAccount = Depends(_partner)
):
    """BOM 쓰기 = 엑셀의 '수량' 칸만. 바뀐 칸은 변경 이력에 남기고 프로젝트 담당 직원에게 알린다."""
    p, f = _shared_file_or_404(db, account, project_id, release_id, file_id)
    _bom_xlsx_or_400(f)
    if not p.partner_bom_qty_write:
        logger.debug(f"[Partner] BOM 수량 수정 권한 없음: project_id={p.id}, company={account.company_name}")
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="BOM 수량을 고칠 권한이 없습니다.")
    logger.debug(f"[Partner] BOM 수량 저장 시도: file_id={f.id}, sheet={payload.sheet}, changes={len(payload.changes)}, company={account.company_name}")
    with open(f.file_path, "rb") as fh:
        content = fh.read()
    try:
        new_content, done = set_bom_quantities(content, payload.sheet, [(c.row, c.quantity) for c in payload.changes], keep_vba=f.filename.lower().endswith(".xlsm"))
    except BomSheetError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    if done:
        with open(f.file_path, "wb") as fh:
            fh.write(new_content)
        f.file_size = len(new_content)
        who = f"{account.company_name}({account.contact_name or account.login_id})"
        detail = ", ".join(f"{row}행 {'-' if before is None else before}→{after}" for row, before, after in done)
        record_event(
            db,
            "partner_bom_quantity",
            "project_release_file",
            f.id,
            f"협력업체 BOM 수량 수정: {p.name} · {f.release.version} · {f.filename} · {detail}"[:500],
            {"sheet": payload.sheet, "changes": [[row, before, after] for row, before, after in done]},
        )
        db.add(Notification(user_id=p.created_by, title="협력업체가 BOM 수량을 고쳤습니다", message=f"{who} · {p.name} · {f.filename}: {len(done)}칸 ({detail})"[:1000], link=f"/projects/{p.id}"))
        db.commit()
    logger.debug(f"[Partner] BOM 수량 저장 완료: file_id={f.id}, 바뀐 칸 {len(done)}개")
    return {"changed": len(done)}
