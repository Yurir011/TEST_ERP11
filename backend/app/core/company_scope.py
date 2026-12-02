"""회사 분리의 핵심: 요청마다 '지금 보고 있는 회사'를 정해 두고, 회사별 자료 표를 DB 세션 단계에서 자동으로 거른다.

- 회사별 자료 모델은 CompanyScoped 를 함께 상속한다 (company_id 칸이 있는 표).
- 요청이 시작되면 미들웨어가 빈 범위를 만들고, 로그인 확인(get_current_user)에서 고른 회사를 채운다.
- 범위가 채워진 동안: SELECT·UPDATE·DELETE 에 company_id = 그 회사 조건이 자동으로 붙고(관계 로딩 포함),
  새로 만드는 자료에 company_id 가 없으면 그 회사가 들어간다.
- 범위가 비어 있으면(배치 스크립트, 협력업체 화면, 메신저 실시간 연결 등) 거르지 않는다.
  이때 새 자료의 company_id 가 비어 있으면 벤치소프트(1)가 들어가므로, 상위 자료가 있는 곳은 그 회사를 직접 넣는다.
- 여러 회사를 한꺼번에 다뤄야 하는 곳은 `with all_companies():` 안에서 조회한다.
"""
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass

from sqlalchemy import ForeignKey, event
from sqlalchemy.orm import Mapped, ORMExecuteState, Session, mapped_column, with_loader_criteria

from app.logging_config import get_logger

logger = get_logger("CompanyScope")


class CompanyScoped:
    """회사별로 나누는 자료 모델 믹스인: company_id 칸을 더하고, 이 칸으로 자동으로 걸러진다."""

    # 요청 범위가 없을 때(배치·테스트)의 기본값은 벤치소프트(1). 상위 자료가 있는 배치는 그 회사를 직접 넣는다.
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id"), index=True, default=1)


@dataclass
class _Scope:
    company_id: int | None = None
    disabled: int = 0  # all_companies() 안이면 1 이상


_scope: ContextVar[_Scope | None] = ContextVar("company_scope", default=None)


def start_scope() -> object:
    """미들웨어에서 요청 시작 때 호출 (빈 범위). 반환값을 end_scope 에 넘긴다."""
    return _scope.set(_Scope())


def end_scope(token: object) -> None:
    _scope.reset(token)  # type: ignore[arg-type]


def set_scope_company(company_id: int) -> None:
    """로그인 확인에서 호출: 이번 요청이 다룰 회사를 정한다 (스레드 풀에서 불려도 같은 객체를 고치므로 요청 전체에 적용된다)."""
    s = _scope.get()
    if s is None:  # 미들웨어 밖(테스트에서 함수를 직접 부를 때 등)
        s = _Scope()
        _scope.set(s)
    s.company_id = company_id


def scope_company_id() -> int | None:
    s = _scope.get()
    if s is None or s.disabled:
        return None
    return s.company_id


@contextmanager
def all_companies():
    """이 안에서는 회사 거르기를 하지 않는다 (예: 여러 회사를 함께 세는 관리 기능)."""
    s = _scope.get()
    if s is None:
        yield
        return
    s.disabled += 1
    try:
        yield
    finally:
        s.disabled -= 1


@event.listens_for(Session, "do_orm_execute")
def _filter_by_company(state: ORMExecuteState) -> None:
    cid = scope_company_id()
    if cid is None or not (state.is_select or state.is_update or state.is_delete):
        return
    if state.execution_options.get("skip_company_filter"):
        return
    state.statement = state.statement.options(
        with_loader_criteria(CompanyScoped, lambda cls: cls.company_id == cid, include_aliases=True, track_closure_variables=True)
    )


@event.listens_for(Session, "before_flush")
def _fill_company(session: Session, flush_context, instances) -> None:  # noqa: ARG001
    cid = scope_company_id()
    for obj in session.new:
        if isinstance(obj, CompanyScoped) and getattr(obj, "company_id", None) is None:
            if cid is None:
                logger.debug(f"[CompanyScope] 요청 범위 없이 만든 새 자료(기본 회사 1): {type(obj).__name__}")
                continue
            obj.company_id = cid
