from datetime import date, datetime, time, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import extract
from sqlalchemy.orm import Session, joinedload

from app.core.company import company_member_ids, current_company_id
from app.core.deps import get_current_user, require_admin
from app.database import get_db
from app.logging_config import get_logger
from app.models.attendance import Attendance
from app.models.user import User
from app.schemas.attendance import AttendanceOut, AttendanceUpdate
from app.services import presence

router = APIRouter(prefix="/api/attendance", tags=["attendance"])
logger = get_logger("Attendance")

MAX_HISTORY_MONTHS = 36  # 개인 근태 조회는 최근 36개월(현재월 포함)까지만 허용

KST = timezone(timedelta(hours=9))
AUTO_CLOCK_OUT_TIME = time(17, 0)  # 퇴근을 누르지 않고 하루가 지나면 자동으로 처리할 퇴근 시각(오후 5시, KST)


def _auto_close_stale_record(record: Attendance) -> None:
    target = datetime.combine(record.work_date, AUTO_CLOCK_OUT_TIME, tzinfo=KST)
    if record.clock_in and record.clock_in > target:
        target = record.clock_in
    record.clock_out = target
    logger.debug(
        f"[Attendance] 퇴근 미기록 자동 처리: user_id={record.user_id}, work_date={record.work_date}, "
        f"auto_clock_out={target.isoformat()}"
    )


def _stale_records_query(db: Session):
    today = date.today()
    return db.query(Attendance).filter(
        Attendance.work_date < today,
        Attendance.clock_in.isnot(None),
        Attendance.clock_out.is_(None),
    )


def _auto_close_stale_records_for_user(db: Session, user_id: int) -> None:
    stale = _stale_records_query(db).filter(Attendance.user_id == user_id).all()
    if not stale:
        return
    for record in stale:
        _auto_close_stale_record(record)
    db.commit()


def _auto_close_all_stale_records(db: Session) -> None:
    stale = _stale_records_query(db).all()
    if not stale:
        return
    for record in stale:
        _auto_close_stale_record(record)
    db.commit()


def _assert_within_history_window(year: int, month: int) -> None:
    today = date.today()
    months_diff = (today.year - year) * 12 + (today.month - month)
    if months_diff < 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="미래 월은 조회할 수 없습니다.")
    if months_diff >= MAX_HISTORY_MONTHS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"최근 {MAX_HISTORY_MONTHS}개월까지만 조회할 수 있습니다.",
        )


def _to_out(record: Attendance) -> AttendanceOut:
    return AttendanceOut(
        id=record.id,
        user_id=record.user_id,
        user_name=record.user.name,
        work_date=record.work_date,
        clock_in=record.clock_in,
        clock_out=record.clock_out,
    )


def _month_query(db: Session, year: int, month: int):
    return (
        db.query(Attendance)
        .options(joinedload(Attendance.user))
        .filter(extract("year", Attendance.work_date) == year)
        .filter(extract("month", Attendance.work_date) == month)
    )


@router.post("/clock-in", response_model=AttendanceOut)
def clock_in(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _auto_close_stale_records_for_user(db, current_user.id)
    today = date.today()
    logger.debug(f"[Attendance] 출근 기록 시도: user_id={current_user.id}, date={today}")

    record = db.query(Attendance).filter(Attendance.user_id == current_user.id, Attendance.work_date == today).first()
    if record and record.clock_in is not None and record.clock_out is None:
        logger.debug(f"[Attendance] 이미 출근 처리됨: user_id={current_user.id}")
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="오늘 이미 출근 처리되었습니다.")

    now = datetime.now(timezone.utc)
    if record is not None and record.clock_in is not None:
        # 퇴근 처리한 뒤 다시 '출근'을 고른 경우: 마지막 선택이 기록이 되도록 퇴근을 취소하고, 처음 출근 시각은 그대로 둔다.
        logger.debug(f"[Attendance] 퇴근 취소(다시 출근): user_id={current_user.id}, clock_in={record.clock_in.isoformat()}")
        record.clock_out = None
    elif record is None:
        record = Attendance(user_id=current_user.id, work_date=today, clock_in=now)
        db.add(record)
    else:
        record.clock_in = now

    presence.set_status(db, current_user.id, "working", today)  # 출근하면 메신저 상태도 '출근'으로
    db.commit()
    db.refresh(record)
    record.user = current_user
    presence.announce(current_user.id, "working")
    logger.debug(f"[Attendance] 출근 기록 완료: user_id={current_user.id}, time={now.isoformat()}")
    return _to_out(record)


@router.post("/clock-out", response_model=AttendanceOut)
def clock_out(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _auto_close_stale_records_for_user(db, current_user.id)
    today = date.today()
    logger.debug(f"[Attendance] 퇴근 기록 시도: user_id={current_user.id}, date={today}")

    record = db.query(Attendance).filter(Attendance.user_id == current_user.id, Attendance.work_date == today).first()
    if record is None or record.clock_in is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="출근 기록이 없습니다. 먼저 출근해주세요.")
    if record.clock_out is not None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="오늘 이미 퇴근 처리되었습니다.")

    record.clock_out = datetime.now(timezone.utc)
    presence.set_status(db, current_user.id, "off", today)  # 퇴근하면 메신저 상태도 '퇴근'으로
    db.commit()
    db.refresh(record)
    presence.announce(current_user.id, "off")
    logger.debug(f"[Attendance] 퇴근 기록 완료: user_id={current_user.id}")
    return _to_out(record)


@router.get("/today", response_model=AttendanceOut | None)
def get_today(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _auto_close_stale_records_for_user(db, current_user.id)
    today = date.today()
    record = (
        db.query(Attendance)
        .options(joinedload(Attendance.user))
        .filter(Attendance.user_id == current_user.id, Attendance.work_date == today)
        .first()
    )
    return _to_out(record) if record else None


@router.get("/me", response_model=list[AttendanceOut])
def get_my_attendance(
    year: int = Query(default_factory=lambda: date.today().year),
    month: int = Query(default_factory=lambda: date.today().month),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    logger.debug(f"[Attendance] 내 근태 조회: user_id={current_user.id}, {year}-{month}")
    _auto_close_stale_records_for_user(db, current_user.id)
    _assert_within_history_window(year, month)
    records = (
        _month_query(db, year, month)
        .filter(Attendance.user_id == current_user.id)
        .order_by(Attendance.work_date.desc())
        .all()
    )
    return [_to_out(r) for r in records]


@router.get("", response_model=list[AttendanceOut])
def get_all_attendance(
    year: int = Query(default_factory=lambda: date.today().year),
    month: int = Query(default_factory=lambda: date.today().month),
    user_id: int | None = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    logger.debug(f"[Attendance] 전체 근태 조회(관리자): by={current_user.id}, {year}-{month}, user_id={user_id}")
    _auto_close_all_stale_records(db)
    query = _month_query(db, year, month)
    # 회사 분리: 지금 회사 소속 직원의 근태만 (겸직 직원은 두 회사에 모두 보인다)
    query = query.filter(Attendance.user_id.in_(company_member_ids(db, current_company_id())))
    if user_id is not None:
        query = query.filter(Attendance.user_id == user_id)
    records = query.order_by(Attendance.work_date.desc(), Attendance.user_id).all()
    return [_to_out(r) for r in records]


@router.put("/{attendance_id}", response_model=AttendanceOut)
def update_attendance(
    attendance_id: int,
    body: AttendanceUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    """관리자: 직원의 하루 출근·퇴근 시각을 고친다 (날짜는 그대로)."""
    record = db.query(Attendance).options(joinedload(Attendance.user)).filter(Attendance.id == attendance_id).first()
    if record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="근태 기록을 찾을 수 없습니다.")
    if body.clock_out is not None and body.clock_out <= body.clock_in:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="퇴근 시각은 출근 시각보다 늦어야 합니다.")
    if body.clock_out is None and record.work_date < date.today():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="지난 날짜는 퇴근 시각을 비울 수 없습니다.")
    logger.info(
        f"[Attendance] 근태 수정(관리자): by={current_user.id}, record_id={record.id}, user_id={record.user_id}, "
        f"work_date={record.work_date}, in {record.clock_in} -> {body.clock_in}, out {record.clock_out} -> {body.clock_out}"
    )
    record.clock_in = body.clock_in
    record.clock_out = body.clock_out
    db.commit()
    db.refresh(record)
    return _to_out(record)


@router.delete("/{attendance_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_attendance(
    attendance_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    """관리자: 직원의 하루 근태 기록을 지운다."""
    record = db.query(Attendance).filter(Attendance.id == attendance_id).first()
    if record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="근태 기록을 찾을 수 없습니다.")
    logger.info(
        f"[Attendance] 근태 삭제(관리자): by={current_user.id}, record_id={record.id}, user_id={record.user_id}, "
        f"work_date={record.work_date}, in={record.clock_in}, out={record.clock_out}"
    )
    db.delete(record)
    db.commit()
