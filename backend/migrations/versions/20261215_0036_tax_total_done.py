"""submission step "Ukupna obaveza za porez" done

User (2026-12-15): PPDG-1S companies get a step after "GPDG" with the total tax due (PPDG-1S and
GPDG); finished with "Sledeći korak", who and when are kept in pb1_gpdg.

Revision ID: 0036
Revises: 0035
Create Date: 2026-12-15 22:00:00

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = '0036'
down_revision: Union[str, Sequence[str], None] = '0035'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("pb1_gpdg", sa.Column("total_done_by", sa.Text(), nullable=True))
    op.add_column("pb1_gpdg", sa.Column("total_done_at", sa.DateTime(timezone=True), nullable=True))
    op.create_check_constraint(
        op.f("ck_pb1_gpdg_total_done_pair"), "pb1_gpdg", "(total_done_at IS NULL) = (total_done_by IS NULL)",
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_pb1_gpdg_total_done_pair"), "pb1_gpdg", type_="check")
    op.drop_column("pb1_gpdg", "total_done_at")
    op.drop_column("pb1_gpdg", "total_done_by")
