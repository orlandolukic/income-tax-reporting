"""godisnji porez na dohodak gradjana (GPDG)

User (2026-12-15): PPDG-1S companies get a submission step "GPDG" after "Pregled". What is typed in
is stored per company year (pb1_gpdg); the average annual wage is official, so once per year.

Revision ID: 0034
Revises: 0033
Create Date: 2026-12-15 21:15:00

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = '0034'
down_revision: Union[str, Sequence[str], None] = '0033'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("reporting_year", sa.Column("average_annual_wage", sa.Float(), nullable=True))
    op.create_table(
        "pb1_gpdg",
        sa.Column("company_year_id", sa.BigInteger(), nullable=False),
        sa.Column("data", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("updated_by", sa.Text(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("done_by", sa.Text(), nullable=True),
        sa.Column("done_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("(done_at IS NULL) = (done_by IS NULL)", name=op.f("ck_pb1_gpdg_done_pair")),
        sa.ForeignKeyConstraint(["company_year_id"], ["company_year.id"],
                                name=op.f("fk_pb1_gpdg_company_year_id_company_year"), ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("company_year_id", name=op.f("pk_pb1_gpdg")),
    )


def downgrade() -> None:
    op.drop_table("pb1_gpdg")
    op.drop_column("reporting_year", "average_annual_wage")
