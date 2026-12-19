"""tim_amortization: booked depreciation calculations read from TIM automatizacija

User (2026-12-19): "Predzaključne radnje" before the synthetic report; the first one is the
booked depreciation (TiM ERP "Obračuni knjigovodstvene amortizacije"), read per company year.

Revision ID: 0037
Revises: 0036
Create Date: 2026-12-19 12:00:00

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = '0037'
down_revision: Union[str, Sequence[str], None] = '0036'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "tim_amortization",
        sa.Column("company_year_id", sa.BigInteger(), nullable=False),
        sa.Column("data", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("fetched_by", sa.Text(), nullable=False),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["company_year_id"], ["company_year.id"],
                                name=op.f("fk_tim_amortization_company_year_id_company_year"), ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("company_year_id", name=op.f("pk_tim_amortization")),
    )


def downgrade() -> None:
    op.drop_table("tim_amortization")
