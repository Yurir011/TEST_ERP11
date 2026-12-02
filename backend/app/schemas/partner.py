from datetime import date, datetime

from pydantic import BaseModel, Field, field_validator, model_validator

from app.schemas.project_bom import MAX_QUANTITY

# 협력업체 아이디: '@' 가 없어야 로그인 화면에서 직원 이메일과 구분된다.
LOGIN_ID_PATTERN = r"^[A-Za-z0-9._-]{3,50}$"


def _strip_required(v: str) -> str:
    v = (v or "").strip()
    if not v:
        raise ValueError("값을 입력해 주세요.")
    return v


# ── 계정 관리 (관리자) ─────────────────────────────────────
class PartnerAccountCreate(BaseModel):
    company_name: str = Field(min_length=1, max_length=100)
    contact_name: str | None = Field(default=None, max_length=100)
    login_id: str = Field(pattern=LOGIN_ID_PATTERN)
    password: str = Field(min_length=4, max_length=100)
    access_start: date
    access_end: date

    _c = field_validator("company_name")(_strip_required)

    @model_validator(mode="after")
    def _period(self):
        if self.access_end < self.access_start:
            raise ValueError("종료일이 시작일보다 빠릅니다.")
        return self


class PartnerAccountUpdate(BaseModel):
    company_name: str = Field(min_length=1, max_length=100)
    contact_name: str | None = Field(default=None, max_length=100)
    password: str | None = Field(default=None, min_length=4, max_length=100)  # 비우면 그대로
    access_start: date
    access_end: date
    is_active: bool = True

    _c = field_validator("company_name")(_strip_required)

    @model_validator(mode="after")
    def _period(self):
        if self.access_end < self.access_start:
            raise ValueError("종료일이 시작일보다 빠릅니다.")
        return self


class PartnerAccountOut(BaseModel):
    id: int
    company_name: str
    contact_name: str | None
    login_id: str
    access_start: date
    access_end: date
    is_active: bool
    usable: bool  # 지금 로그인 가능한지 (사용 중 + 기간 안)
    created_at: datetime


# ── 프로젝트 공유 설정 (직원) ───────────────────────────────
class ReleaseShareIn(BaseModel):
    release_id: int
    categories: list[str]


class ProjectShareIn(BaseModel):
    companies: list[str] = Field(default_factory=list, max_length=50)
    bom_qty_write: bool = False
    releases: list[ReleaseShareIn] = Field(default_factory=list)


class ProjectShareOut(BaseModel):
    companies: list[str]
    bom_qty_write: bool
    releases: list[ReleaseShareIn]


# ── 협력업체 화면 ─────────────────────────────────────────
class PartnerLoginIn(BaseModel):
    login_id: str = Field(min_length=1, max_length=50)
    password: str


class PartnerMeOut(BaseModel):
    id: int
    company_name: str
    contact_name: str | None
    login_id: str
    access_start: date
    access_end: date


class BomSheetQtyChange(BaseModel):
    row: int = Field(ge=1)  # 엑셀 행 번호
    quantity: int = Field(ge=0, le=MAX_QUANTITY)  # 엑셀 BOM 은 0(안 쓰는 줄)도 쓴다


class BomSheetQtyIn(BaseModel):
    sheet: str = Field(min_length=1, max_length=100)
    changes: list[BomSheetQtyChange] = Field(min_length=1, max_length=2000)
