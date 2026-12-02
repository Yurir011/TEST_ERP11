from datetime import date, datetime

from sqlalchemy import Boolean, Date, DateTime, ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.sql import func

from app.core.company_scope import CompanyScoped
from app.database import Base


class PartnerAccount(CompanyScoped, Base):
    """협력업체(외부) 로그인 계정. 직원(users)과 표를 나눠 근태·연차·메신저 등 직원 목록에 섞이지 않게 한다.

    - 비밀번호는 관리자만 정하고 바꾼다 (업체 쪽 변경 기능 없음).
    - access_start ~ access_end 기간에만 로그인·사용 가능 (지나면 이미 받은 토큰도 바로 막힌다).
    - 프로젝트 공유는 업체명(company_name) 단위로 한다 → 같은 업체의 계정은 모두 같은 프로젝트를 본다.
    """

    __tablename__ = "partner_accounts"

    id: Mapped[int] = mapped_column(primary_key=True)
    company_name: Mapped[str] = mapped_column(String(100), index=True)
    contact_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    login_id: Mapped[str] = mapped_column(String(50), unique=True, index=True)
    hashed_password: Mapped[str] = mapped_column(String(255))
    access_start: Mapped[date] = mapped_column(Date)
    access_end: Mapped[date] = mapped_column(Date)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    def is_usable(self, today: date) -> bool:
        return bool(self.is_active) and self.access_start <= today <= self.access_end


class ProjectPartnerShare(Base):
    """프로젝트를 어느 협력업체(업체명)에 공유했는지. 파일 범위는 project_releases.partner_categories 에 버전별로 둔다."""

    __tablename__ = "project_partner_shares"
    __table_args__ = (UniqueConstraint("project_id", "company_name", name="uq_project_partner_share"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    company_name: Mapped[str] = mapped_column(String(100), index=True)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
