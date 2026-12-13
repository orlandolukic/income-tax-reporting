"""tim konto analytic

User (2026-12-13): the analytic card of a konto is fetched from TIM when the konto is opened
(tim_konto_analytic); the konta fetched are fetched again with the next report.

Revision ID: 0030
Revises: 0029
Create Date: 2026-12-13 19:30:18.102359

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = '0030'
down_revision: Union[str, Sequence[str], None] = '0029'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table('tim_konto_analytic',
    sa.Column('company_year_id', sa.BigInteger(), nullable=False),
    sa.Column('konto', sa.String(length=20), nullable=False),
    sa.Column('row_count', sa.Integer(), nullable=False),
    sa.Column('data', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column('fetched_by', sa.Text(), nullable=False),
    sa.Column('fetched_at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['company_year_id'], ['company_year.id'], name=op.f('fk_tim_konto_analytic_company_year_id_company_year'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('company_year_id', 'konto', name=op.f('pk_tim_konto_analytic'))
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_table('tim_konto_analytic')
