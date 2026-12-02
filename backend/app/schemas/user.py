from datetime import date

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.models.user import MENU_PERMISSION_KEYS, JobGrade, JobTitle, UserRole

# 사내망 전용 시스템이라 .local 등 예약 도메인도 로그인 계정으로 쓸 수 있어야 하므로,
# 배송 가능성까지 검증하는 EmailStr 대신 형식만 확인하는 패턴을 사용한다.
EMAIL_PATTERN = r"^[^@\s]+@[^@\s]+\.[^@\s]+$"

# 직원이 고를 수 있는 화면 색 테마 (프론트 lib/uiTheme.ts 와 같은 키)
UI_THEMES = ("classic", "navy", "mocha", "rose", "lavender", "teal", "midnight", "hotpink")


def _validate_menu_permissions(value: list[str]) -> list[str]:
    invalid = set(value) - set(MENU_PERMISSION_KEYS)
    if invalid:
        raise ValueError(f"알 수 없는 메뉴 권한 키입니다: {', '.join(sorted(invalid))}")
    return list(dict.fromkeys(value))


class LoginRequest(BaseModel):
    email: str = Field(pattern=EMAIL_PATTERN)
    password: str


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    employee_no: str
    email: str
    name: str
    role: UserRole
    grade: JobGrade
    title: JobTitle | None
    hire_date: date
    birth_date: date | None
    address: str | None
    is_active: bool
    menu_permissions: list[str]
    ui_theme: str | None = None
    company_ids: list[int] = []  # 소속 회사 (겸직이면 여럿)


class UiThemeIn(BaseModel):
    theme: str | None = None  # None 이면 기본(클래식 블루)으로 되돌린다

    @field_validator("theme")
    @classmethod
    def validate_theme(cls, v: str | None) -> str | None:
        if v is not None and v not in UI_THEMES:
            raise ValueError(f"theme must be one of {UI_THEMES}")
        return v


class ApproverOut(BaseModel):
    """결재권자 후보 선택용 최소 정보 (일반 직원도 조회 가능하므로 email 등 민감정보는 제외)."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    title: JobTitle


class NextEmployeeNoOut(BaseModel):
    employee_no: str


class UserCreate(BaseModel):
    email: str = Field(pattern=EMAIL_PATTERN)
    name: str
    password: str = Field(min_length=4)
    grade: JobGrade = JobGrade.staff
    title: JobTitle | None = None
    hire_date: date
    birth_date: date | None = None
    address: str | None = None
    menu_permissions: list[str] = Field(default_factory=list)
    company_ids: list[int] = Field(min_length=1)  # 소속 (필수, 겸직이면 여럿)

    _validate_menu_permissions = field_validator("menu_permissions")(_validate_menu_permissions)


class UserUpdate(BaseModel):
    name: str
    grade: JobGrade
    title: JobTitle | None = None
    hire_date: date
    birth_date: date | None = None
    address: str | None = None
    menu_permissions: list[str] = Field(default_factory=list)
    company_ids: list[int] = Field(min_length=1)  # 소속 (필수, 겸직이면 여럿)

    _validate_menu_permissions = field_validator("menu_permissions")(_validate_menu_permissions)


class PasswordResetRequest(BaseModel):
    new_password: str = Field(min_length=4)
