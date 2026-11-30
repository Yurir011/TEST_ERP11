from datetime import date
from typing import Literal

from pydantic import BaseModel, Field, field_validator

MAX_QUANTITY = 100_000_000


def _clean(v: str | None) -> str | None:
    v = (v or "").strip()
    return v or None


class BomLineCreate(BaseModel):
    material_id: int | None = None  # 자재관리에 등록된 자재면 그 id, 아직 없으면 비우고 item_name 만 적는다
    item_name: str | None = Field(default=None, max_length=200)
    quantity: int = Field(gt=0, le=MAX_QUANTITY)
    note: str | None = Field(default=None, max_length=500)

    @field_validator("item_name", "note")
    @classmethod
    def _strip(cls, v: str | None) -> str | None:
        return _clean(v)


class BomLineUpdate(BaseModel):
    quantity: int | None = Field(default=None, gt=0, le=MAX_QUANTITY)
    note: str | None = Field(default=None, max_length=500)
    item_name: str | None = Field(default=None, max_length=200)  # 미등록 줄의 이름 고치기 (등록된 자재 줄은 자재관리의 이름을 따른다)
    material_id: int | None = None  # 미등록 줄을 자재관리에 등록한 뒤 연결할 때 쓴다 (이미 연결된 줄은 바꾸지 않는다)

    @field_validator("note")
    @classmethod
    def _strip(cls, v: str | None) -> str | None:
        return _clean(v)


class BomLineOut(BaseModel):
    id: int
    material_id: int | None
    registered: bool  # 자재관리에 등록된 자재인가
    code: str | None
    item_name: str
    category_label: str | None
    sub_levels: list[str]
    quantity: int
    note: str | None
    current_qty: int | None  # 연결된 자재의 현재 재고 (미등록이면 None)
    shortage: int | None  # 재고가 모자라는 개수 (넉넉하거나 미등록이면 None)
    released: int  # 이 줄로 지금까지 출고한 개수 (자재관리의 출고 기록 중 이 BOM 줄과 연결된 것의 합)
    pending_units: int  # 재고 부족으로 출고에서 빠져 나중에 따로 출고해야 하는 제품 개수 (0 이면 없음)


class BomReleaseIn(BaseModel):
    """BOM(제품 1개당 필요 수량)으로 제품 units 개분의 자재를 출고한다.

    line_ids: 이번에 출고하는 BOM 줄 (줄마다 1개당 수량 × units 를 출고, 부분 출고는 없다).
    skipped_line_ids: 재고가 모자라 이번에서 뺀 줄 - 나중에 따로 출고할 수 있게 보류분(units 개분)으로 적어 둔다.
    하나라도 안 되면 전체를 취소한다.
    """

    units: int = Field(gt=0, le=100_000)
    line_ids: list[int] = Field(min_length=1, max_length=500)
    skipped_line_ids: list[int] = Field(default_factory=list, max_length=500)
    release_date: date | None = None  # 비우면 오늘


class BomPendingReleaseIn(BaseModel):
    """보류해 둔 줄(재고가 모자라 빠졌던 자재)을 보류된 제품 개수만큼 출고한다."""

    line_ids: list[int] = Field(min_length=1, max_length=500)
    release_date: date | None = None


class BomSheetRowIn(BaseModel):
    """BOM 엑셀의 한 줄(자재관리의 자재에 연결된 것만). quantity = 제품 1개당 수량, note = Reference number."""

    material_id: int
    quantity: int = Field(gt=0, le=MAX_QUANTITY)
    note: str | None = Field(default=None, max_length=500)
    action: Literal["release", "hold"]  # release = 이번에 출고, hold = 재고 부족으로 보류


class BomSheetReleaseIn(BaseModel):
    """BOM 엑셀 표에서 곧바로 출고한다: 표의 줄을 프로젝트 BOM 줄에 맞춰 두고(같은 자재는 합산) 출고·보류를 한 번에 처리한다."""

    units: int = Field(gt=0, le=100_000)
    rows: list[BomSheetRowIn] = Field(min_length=1, max_length=500)
    source_name: str | None = Field(default=None, max_length=255)  # 출고 메모에 남길 엑셀 파일 이름
    release_date: date | None = None
