from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.sql import func

from app.database import Base

# 처음 만들 때 넣는 두 회사 (id 고정). 기존 자료는 모두 벤치소프트(1)로 들어간다.
BENCH_COMPANY_ID = 1
EPIK_COMPANY_ID = 2


class Company(Base):
    """ERP 를 함께 쓰는 회사(벤치소프트·에픽바이오). 메일·메신저·연락처·거래처는 함께 쓰고, 나머지 자료는 company_id 로 나눈다.

    증명서·견적서·거래명세서·품의서·세금계산서에 들어가는 회사 정보는 여기 값을 쓴다 (설정 › 회사 정보에서 고친다).
    doc_prefix: 품의서·견적서 등 문서번호 앞에 붙이는 글자 (벤치소프트는 없음, 에픽바이오는 "E").
    """

    __tablename__ = "companies"

    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str] = mapped_column(String(20), unique=True)  # bench / epik (로고 고를 때 쓴다)
    name: Mapped[str] = mapped_column(String(100))
    ceo_name: Mapped[str] = mapped_column(String(50), default="", server_default="")
    address: Mapped[str] = mapped_column(String(300), default="", server_default="")
    reg_no: Mapped[str] = mapped_column(String(20), default="", server_default="")  # 사업자등록번호
    biz_type: Mapped[str] = mapped_column(String(100), default="", server_default="")  # 업태
    biz_class: Mapped[str] = mapped_column(String(100), default="", server_default="")  # 종목
    email: Mapped[str] = mapped_column(String(255), default="", server_default="")
    phone: Mapped[str] = mapped_column(String(50), default="", server_default="")
    doc_prefix: Mapped[str] = mapped_column(String(5), default="", server_default="")
    stamp_path: Mapped[str | None] = mapped_column(String(500), nullable=True)  # 직인 이미지 (없으면 기본 직인)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class UserCompany(Base):
    """직원 소속. 겸직이면 여러 줄. 관리자(대표·사이트관리자)는 소속과 관계없이 모든 회사를 볼 수 있다."""

    __tablename__ = "user_companies"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), primary_key=True, index=True)
