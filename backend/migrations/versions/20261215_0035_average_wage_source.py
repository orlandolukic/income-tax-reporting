"""average annual wage: the year of the official data

User (2026-12-15): the average annual wage is fetched from the statistical office, the previous
year's while the year's own is not published. NULL: typed in by hand (or not set).

Revision ID: 0035
Revises: 0034
Create Date: 2026-12-15 21:40:00

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = '0035'
down_revision: Union[str, Sequence[str], None] = '0034'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("reporting_year", sa.Column("average_wage_source_year", sa.SmallInteger(), nullable=True))


def downgrade() -> None:
    op.drop_column("reporting_year", "average_wage_source_year")
