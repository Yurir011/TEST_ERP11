"""협력업체 계정·프로젝트 공유: partner_accounts, project_partner_shares 표 추가,
projects.partner_bom_qty_write, project_releases.partner_categories 칸 추가. 새 표·칸만 더하므로 기존 데이터는 그대로다.

Revision ID: 0058_partner_share
Revises: 0057_material_spec
Create Date: 2026-12-02
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0058_partner_share"
down_revision: Union[str, Sequence[str], None] = "0057_material_spec"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "partner_accounts",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("company_name", sa.String(100), nullable=False),
        sa.Column("contact_name", sa.String(100), nullable=True),
        sa.Column("login_id", sa.String(50), nullable=False),
        sa.Column("hashed_password", sa.String(255), nullable=False),
        sa.Column("access_start", sa.Date(), nullable=False),
        sa.Column("access_end", sa.Date(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default="true"),
        sa.Column("created_by", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_partner_accounts_company_name", "partner_accounts", ["company_name"])
    op.create_index("ix_partner_accounts_login_id", "partner_accounts", ["login_id"], unique=True)

    op.create_table(
        "project_partner_shares",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("project_id", sa.Integer(), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("company_name", sa.String(100), nullable=False),
        sa.Column("created_by", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("project_id", "company_name", name="uq_project_partner_share"),
    )
    op.create_index("ix_project_partner_shares_project_id", "project_partner_shares", ["project_id"])
    op.create_index("ix_project_partner_shares_company_name", "project_partner_shares", ["company_name"])

    op.add_column("projects", sa.Column("partner_bom_qty_write", sa.Boolean(), nullable=False, server_default="false"))
    op.add_column(
        "project_releases",
        sa.Column("partner_categories", postgresql.ARRAY(sa.String(20)), nullable=False, server_default="{}"),
    )


def downgrade() -> None:
    op.drop_column("project_releases", "partner_categories")
    op.drop_column("projects", "partner_bom_qty_write")
    op.drop_index("ix_project_partner_shares_company_name", table_name="project_partner_shares")
    op.drop_index("ix_project_partner_shares_project_id", table_name="project_partner_shares")
    op.drop_table("project_partner_shares")
    op.drop_index("ix_partner_accounts_login_id", table_name="partner_accounts")
    op.drop_index("ix_partner_accounts_company_name", table_name="partner_accounts")
    op.drop_table("partner_accounts")
