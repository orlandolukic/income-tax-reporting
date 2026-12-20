"""tim_asset_order: the orders made to align fixed assets with the books

User (2026-12-20): corrections suggested for assets that do not agree with the books are booked by a
financial order made in TiM ERP; each order is remembered, so a correction is not booked twice.

Revision ID: 0040
Revises: 0039
Create Date: 2026-12-20 16:00:00

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = '0040'
down_revision: Union[str, Sequence[str], None] = '0039'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "tim_asset_order",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("company_year_id", sa.BigInteger(), nullable=False),
        sa.Column("nalog", sa.Text(), nullable=True),
        sa.Column("document", sa.Text(), nullable=False),
        sa.Column("items", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("made_by", sa.Text(), nullable=False),
        sa.Column("made_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["company_year_id"], ["company_year.id"],
                                name=op.f("fk_tim_asset_order_company_year_id_company_year"), ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_tim_asset_order")),
    )
    op.create_index(op.f("ix_tim_asset_order_company_year_id"), "tim_asset_order", ["company_year_id"])


def downgrade() -> None:
    op.drop_index(op.f("ix_tim_asset_order_company_year_id"), table_name="tim_asset_order")
    op.drop_table("tim_asset_order")
