"""회사 분리(벤치소프트·에픽바이오): companies, user_companies 표 추가, 업무 자료 표에 company_id 추가.
기존 자료·직원은 모두 벤치소프트(1)로 넣는다. 지우는 자료는 없다.
벤치소프트 회사 정보는 지금 .env(설정) 값을 옮겨 넣는다 (설정 › 회사 정보에서 고칠 수 있다).

Revision ID: 0059_companies
Revises: 0058_partner_share
Create Date: 2026-12-02
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0059_companies"
down_revision: Union[str, Sequence[str], None] = "0058_partner_share"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# 회사별로 나누는 자료 표 (하위 표는 상위 자료의 회사를 따른다)
COMPANY_TABLES = [
    "notices",
    "document_issues",
    "projects",
    "project_documents",
    "proposals",
    "transactions",
    "payments",
    "payment_accounts",
    "recurring_payments",
    "materials",
    "schedule_events",
    "partner_accounts",
]


def upgrade() -> None:
    text_cols = ["ceo_name", "address", "reg_no", "biz_type", "biz_class", "email", "phone", "doc_prefix"]
    lengths = {"ceo_name": 50, "address": 300, "reg_no": 20, "biz_type": 100, "biz_class": 100, "email": 255, "phone": 50, "doc_prefix": 5}
    op.create_table(
        "companies",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("code", sa.String(20), nullable=False, unique=True),
        sa.Column("name", sa.String(100), nullable=False),
        *[sa.Column(c, sa.String(lengths[c]), nullable=False, server_default="") for c in text_cols],
        sa.Column("stamp_path", sa.String(500), nullable=True),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_table(
        "user_companies",
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("company_id", sa.Integer(), sa.ForeignKey("companies.id", ondelete="CASCADE"), primary_key=True),
    )
    op.create_index("ix_user_companies_company_id", "user_companies", ["company_id"])

    # 벤치소프트는 지금 설정(.env) 값을 옮긴다. 마이그레이션 시점의 설정을 읽는다.
    from app.config import settings

    companies = sa.table(
        "companies",
        sa.column("id", sa.Integer), sa.column("code", sa.String), sa.column("name", sa.String),
        *[sa.column(c, sa.String) for c in text_cols], sa.column("sort_order", sa.Integer),
    )
    op.bulk_insert(
        companies,
        [
            {
                "id": 1, "code": "bench", "name": settings.company_name or "벤치소프트", "ceo_name": settings.company_ceo_name or "",
                "address": settings.company_address or "", "reg_no": settings.company_reg_no or "", "biz_type": settings.company_biz_type or "",
                "biz_class": settings.company_biz_class or "", "email": settings.company_email or "", "phone": "", "doc_prefix": "", "sort_order": 1,
            },
            {
                "id": 2, "code": "epik", "name": "에픽바이오", "ceo_name": "", "address": "", "reg_no": "", "biz_type": "",
                "biz_class": "", "email": "", "phone": "", "doc_prefix": "E", "sort_order": 2,
            },
        ],
    )
    op.execute("SELECT setval(pg_get_serial_sequence('companies', 'id'), 2)")
    op.execute("INSERT INTO user_companies (user_id, company_id) SELECT id, 1 FROM users")

    for table in COMPANY_TABLES:
        op.add_column(table, sa.Column("company_id", sa.Integer(), nullable=True))
        op.execute(f"UPDATE {table} SET company_id = 1")
        op.alter_column(table, "company_id", nullable=False)
        op.create_foreign_key(f"fk_{table}_company_id", table, "companies", ["company_id"], ["id"])
        op.create_index(f"ix_{table}_company_id", table, ["company_id"])


def downgrade() -> None:
    for table in reversed(COMPANY_TABLES):
        op.drop_index(f"ix_{table}_company_id", table_name=table)
        op.drop_constraint(f"fk_{table}_company_id", table, type_="foreignkey")
        op.drop_column(table, "company_id")
    op.drop_index("ix_user_companies_company_id", table_name="user_companies")
    op.drop_table("user_companies")
    op.drop_table("companies")
