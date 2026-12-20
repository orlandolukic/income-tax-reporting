"""tim_fixed_assets.amortization_until: the date until which depreciation is counted

User (2026-12-20): the comparison of the fixed assets with the books leaves out every depreciation
after a date the user sets (NULL = not set: today, at most the end of the year).

Revision ID: 0039
Revises: 0038
Create Date: 2026-12-20 14:00:00

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = '0039'
down_revision: Union[str, Sequence[str], None] = '0038'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("tim_fixed_assets", sa.Column("amortization_until", sa.Date(), nullable=True))


def downgrade() -> None:
    op.drop_column("tim_fixed_assets", "amortization_until")
