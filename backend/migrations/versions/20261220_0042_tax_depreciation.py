"""tim_tax_depreciation, company_task.automatic

User (2026-12-20): the tax depreciation is read from TiM ERP and stored per company year; the tasks for
the book and the tax depreciation are marked as finished by the app itself.

Revision ID: 0042
Revises: 0041
Create Date: 2026-12-20 19:00:00

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = '0042'
down_revision: Union[str, Sequence[str], None] = '0041'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "tim_tax_depreciation",
        sa.Column("company_year_id", sa.BigInteger(), nullable=False),
        sa.Column("data", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("fetched_by", sa.Text(), nullable=False),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["company_year_id"], ["company_year.id"],
                                name=op.f("fk_tim_tax_depreciation_company_year_id_company_year"), ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("company_year_id", name=op.f("pk_tim_tax_depreciation")),
    )
    op.add_column("company_task", sa.Column("automatic", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.alter_column("company_task", "automatic", server_default=None)


def downgrade() -> None:
    op.drop_column("company_task", "automatic")
    op.drop_table("tim_tax_depreciation")
