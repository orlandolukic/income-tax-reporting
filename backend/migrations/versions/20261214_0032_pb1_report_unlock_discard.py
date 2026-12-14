"""pb1 report unlock and discard

User (2026-12-14): the preliminary report can be unlocked again (only while no final report
exists and GFI is not marked as done) and the final report can be discarded (only while it is
not marked as done nor submitted; its values are deleted). Two new steps in pb1_report_event.

Revision ID: 0032
Revises: 0031
Create Date: 2026-12-14 18:00:00

"""
from typing import Sequence, Union

from alembic import op

# revision identifiers, used by Alembic.
revision: str = '0032'
down_revision: Union[str, Sequence[str], None] = '0031'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

OLD_EVENTS = (
    "preliminary_done", "gfi_done", "gfi_reopened", "final_created", "final_done", "final_unlocked", "submitted",
    "submission_withdrawn",
)
EVENTS = OLD_EVENTS + ("preliminary_unlocked", "final_discarded")


def _check(events: tuple[str, ...]) -> None:
    op.drop_constraint(op.f("ck_pb1_report_event_event"), "pb1_report_event", type_="check")
    op.create_check_constraint(
        op.f("ck_pb1_report_event_event"), "pb1_report_event", "event IN (" + ", ".join(f"'{e}'" for e in events) + ")"
    )


def upgrade() -> None:
    _check(EVENTS)


def downgrade() -> None:
    op.execute("DELETE FROM pb1_report_event WHERE event IN ('preliminary_unlocked', 'final_discarded')")
    _check(OLD_EVENTS)
