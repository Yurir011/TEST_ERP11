import enum
from typing import TYPE_CHECKING
from datetime import date, datetime

from sqlalchemy import Boolean, Date, DateTime, Enum, String
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.sql import func

from app.database import Base

if TYPE_CHECKING:
    from app.models.company import UserCompany

# 일반직원에게 관리자가 개별로 열람 권한을 부여할 수 있는 메뉴 목록 (체크리스트에서 사용)
MENU_PERMISSION_KEYS = ("projects", "clients", "transactions", "payments", "notices", "tax_invoice")


class UserRole(str, enum.Enum):
    admin = "admin"
    employee = "employee"
    site_admin = "site_admin"  # 사이트 관리자 (대시보드/일정관리/공지사항/설정만 접근하는 별도 계정)


class JobGrade(str, enum.Enum):
    """직급"""

    staff = "staff"  # 사원
    assistant_manager = "assistant_manager"  # 대리
    manager = "manager"  # 과장
    director = "director"  # 이사
    chief = "chief"  # 소장


class JobTitle(str, enum.Enum):
    """직책"""

    ceo = "ceo"  # 대표
    team_lead = "team_lead"  # 팀장
    dept_head = "dept_head"  # 부서장


def resolve_role(title: JobTitle | None) -> UserRole:
    """직책에 따라 시스템 권한을 자동으로 결정한다 (대표 -> 관리자, 그 외 -> 일반직원)."""
    return UserRole.admin if title == JobTitle.ceo else UserRole.employee


def is_admin_role(role: UserRole) -> bool:
    """대표(admin)와 사이트 관리자(site_admin) 모두 관리자 권한이 필요한 화면에 접근할 수 있다."""
    return role in (UserRole.admin, UserRole.site_admin)


def has_menu_permission(user: "User", menu_key: str) -> bool:
    """대표(admin)는 항상 허용, 일반직원은 관리자가 개별로 부여한 menu_permissions에 포함된 경우에만 허용.
    사이트 관리자(site_admin)는 이 메뉴들의 사용 대상이 아니므로 제외한다.
    """
    if user.role == UserRole.admin:
        return True
    return user.role == UserRole.employee and menu_key in (user.menu_permissions or [])


def is_dept_head_or_above(user: "User") -> bool:
    """부서장 이상 직책(부서장/팀장/대표)이거나 대표(admin) 권한인 경우 True."""
    if user.role == UserRole.admin:
        return True
    return user.title in (JobTitle.dept_head, JobTitle.team_lead, JobTitle.ceo)


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    employee_no: Mapped[str] = mapped_column(String(20), unique=True, index=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(100))
    hashed_password: Mapped[str] = mapped_column(String(255))
    role: Mapped[UserRole] = mapped_column(Enum(UserRole), default=UserRole.employee)
    grade: Mapped[JobGrade] = mapped_column(Enum(JobGrade, name="jobgrade"), default=JobGrade.staff)
    title: Mapped[JobTitle | None] = mapped_column(Enum(JobTitle, name="jobtitle"), nullable=True)
    hire_date: Mapped[date] = mapped_column(Date, server_default=func.current_date())
    birth_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    address: Mapped[str | None] = mapped_column(String(300), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    # 일반직원(employee)에게 개별로 열람을 허용한 메뉴 키 목록. admin/site_admin은 이 값과 무관하게 항상 전체 접근 가능.
    menu_permissions: Mapped[list[str]] = mapped_column(ARRAY(String(50)), default=list, server_default="{}")
    # 직원이 고른 화면 색 테마 키 (None = 기본 클래식 블루). 허용 키는 app/schemas/user.py 의 UI_THEMES
    ui_theme: Mapped[str | None] = mapped_column(String(20), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    # 회사 분리: 소속 회사 (겸직이면 여럿). 직원 화면·API 에는 company_ids 로 내보낸다.
    company_links: Mapped[list["UserCompany"]] = relationship(cascade="all, delete-orphan", order_by="UserCompany.company_id")  # 필요할 때만 읽는다 (메신저 목록 등 쿼리 수 유지)

    @property
    def company_ids(self) -> list[int]:
        return [link.company_id for link in self.company_links]
