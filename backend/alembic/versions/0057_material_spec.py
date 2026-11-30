"""materials: 회로부품 표준 칸(BOM 엑셀 표와 같은 틀) 추가. 칸만 더하는 변경이라 기존 데이터는 그대로다.

Revision ID: 0057_material_spec
Revises: 0056_delivery_is_completion
Create Date: 2026-11-30
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0057_material_spec"
down_revision: Union[str, Sequence[str], None] = "0056_delivery_is_completion"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

COLUMNS = [("item", 40), ("part_name", 200), ("cap_type", 40), ("voltage", 40), ("value", 80), ("package", 60), ("tolerance", 40), ("maker", 100)]


def upgrade() -> None:
    for name, length in COLUMNS:
        op.add_column("materials", sa.Column(name, sa.String(length), nullable=True))
    op.create_index("ix_materials_item", "materials", ["item"])


def downgrade() -> None:
    op.drop_index("ix_materials_item", table_name="materials")
    for name, _ in reversed(COLUMNS):
        op.drop_column("materials", name)
