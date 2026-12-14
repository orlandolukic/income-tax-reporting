"""pb1 submission overview done

User (2026-12-14): step 1 "Pregled" of the submission gets its checkmark once the user goes on
with "Sledeći korak" from it; who and when are kept in pb1_report_state.

Revision ID: 0033
Revises: 0032
Create Date: 2026-12-14 21:00:00

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = '0033'
down_revision: Union[str, Sequence[str], None] = '0032'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("pb1_report_state", sa.Column("overview_done_by", sa.Text(), nullable=True))
    op.add_column("pb1_report_state", sa.Column("overview_done_at", sa.DateTime(timezone=True), nullable=True))
    op.create_check_constraint(
        op.f("ck_pb1_report_state_overview_done_pair"), "pb1_report_state",
        "(overview_done_at IS NULL) = (overview_done_by IS NULL)",
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_pb1_report_state_overview_done_pair"), "pb1_report_state", type_="check")
    op.drop_column("pb1_report_state", "overview_done_at")
    op.drop_column("pb1_report_state", "overview_done_by")
