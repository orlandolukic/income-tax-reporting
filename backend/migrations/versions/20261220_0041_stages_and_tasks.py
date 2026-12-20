"""stages and tasks: "Predzaključne radnje" finished per company year, and its tasks

User (2026-12-20): every company year goes through four stages (Predzaključne radnje, the PB-1 / PPDG-1S
form, Zaključne radnje, Završeno); only the first needs something stored: who finished it and when. Its
tasks come from the office's written instructions and tracking table: one list for every company
(preclosing_task, edited on Global Settings) and each company's state per task (company_task).

Revision ID: 0041
Revises: 0040
Create Date: 2026-12-20 18:00:00

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = '0041'
down_revision: Union[str, Sequence[str], None] = '0040'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

OLD_EVENTS = (
    "preliminary_done", "gfi_done", "gfi_reopened", "final_created", "final_done", "final_unlocked", "submitted",
    "submission_withdrawn", "preliminary_unlocked", "final_discarded",
)
EVENTS = OLD_EVENTS + ("preclosing_done", "preclosing_reopened")

# (code, klasa, konta, title, instructions)
TASKS = [
    ("assets_books", 0, "02", "Usaglasiti osnovna sredstva sa finansijama",
     "Uporediti evidenciju osnovnih sredstava (program za osnovna sredstva) sa analitičkim stanjem u finansijskom knjigovodstvu."),
    ("assets_sold", 0, "02", "Proveriti prodata osnovna sredstva",
     "Proveriti da neko osnovno sredstvo (npr. auto) nije prodato, a nije isknjiženo iz knjigovodstva i evidencije osnovnih sredstava."),
    ("depreciation_book", 0, "5400", "Obračunati knjigovodstvenu amortizaciju", ""),
    ("depreciation_tax", 0, None, "Obračunati poresku amortizaciju", ""),
    ("stock", 1, "10, 13", "Usaglasiti zalihe sa robnom evidencijom",
     "Proveriti i usaglasiti stanja materijala, robe i maloprodaje u finansijskom knjigovodstvu sa robnom evidencijom."),
    ("stock_calculations", 1, "50, 51", "Uraditi obračune zaliha",
     "Obračun utroška materijala, nabavne vrednosti robe i maloprodaje."),
    ("advances_given", 1, "15", "Proveriti date avanse",
     "Ako PDV po avansu nije obračunat, proveriti stanje na dobavljačima (435, 436) i zatvoriti avanse koliko je moguće."),
    ("customers", 2, "2040, 2050", "Srediti stanja kupaca", "Proveriti potražna salda kupaca."),
    ("customers_ios", 2, "2040, 2050", "Poslati IOS kupcima",
     "Poslati IOS radi usaglašavanja; kod većih neslaganja stupiti u kontakt sa knjigovodstvom kupca."),
    ("customers_impairment", 2, "209", "Izvršiti ispravku potraživanja",
     "Prihodovati naplaćena i ispraviti nova nenaplaćena potraživanja."),
    ("receivables_other", 2, "21, 22, 23", "Pregledati stanja na grupama 21, 22 i 23", ""),
    ("bank", 2, "2410, 2440", "Usaglasiti tekuće i devizne račune sa izvodima", ""),
    ("cash", 2, "2430", "Proveriti blagajnu", ""),
    ("bank_exchange", 2, "2440", "Izvršiti kursiranje deviznih računa", ""),
    ("bank_transit", 2, "2417, 2418, 2419, 2449", "Usaglasiti prelazna konta",
     "Pregledati i usaglasiti prelazna konta grupa 241 i 244."),
    ("vat_input", 2, "27", "Proveriti obračune PDV na kontima grupe 27", ""),
    ("accruals_active", 2, "28", "Uskladiti stanja konta grupe 28", ""),
    ("opening_capital", 3, "341, 351", "Preknjižiti početna stanja 341 na 340 i 351 na 350", ""),
    ("provisions", 4, "40", "Proveriti dugoročna rezervisanja",
     "Proveriti stanja i uraditi obračun dugoročnih rezervisanja."),
    ("loans_long", 4, "41", "Usaglasiti dugoročne kredite",
     "Usaglasiti stanja sa kreditorima i na grupu 42 preneti ono što dospeva u narednoj godini."),
    ("loans_short", 4, "42", "Usaglasiti kratkoročne kredite sa kreditorima", ""),
    ("advances_received", 4, "430", "Usaglasiti primljene avanse",
     "Proveriti obračun PDV po avansima, avansne račune, povezivanje sa računima i na kraju stanje."),
    ("suppliers", 4, "4350, 4360", "Proveriti dugovna salda dobavljača",
     "Pismeno obavestiti komitenta i tražiti nedostajuće fakture. Ako ih ne dostavi, dugovni saldo preneti na grupu 15."),
    ("suppliers_confirm", 4, "4350, 4360", "Usaglasiti stanja sa većim dobavljačima",
     "Usaglašavanje sa knjigovodstvom dobavljača."),
    ("suppliers_exchange", 4, "4360", "Izvršiti kursiranje obaveza",
     "Ino dobavljači i druge obaveze sa deviznom klauzulom."),
    ("payroll", 4, "45, 46", "Proveriti zarade i isplate",
     "Obračuni zarada i njihove isplate, isplate gotovine po proknjiženim gotovinskim računima (npr. 4650)."),
    ("vat_output", 4, "47", "Proveriti obračun PDV na kontima grupe 47", ""),
    ("other_liabilities", 4, "48, 49", "Proveriti stanja i obračune na grupama 48 i 49", "Npr. konta 4890 i 4895."),
    ("expenses_nondeductible", 5, "5", "Izdvojiti troškove koji se ne priznaju u poreskom bilansu",
     "Na odgovarajući konto izdvojiti npr. zatezne kamate za neblagovremeno plaćene poreze, kazne po rešenjima Poreske "
     "uprave, nedokumentovane troškove, direktne otpise potraživanja bez ispunjenih uslova i troškove van poslovnih potreba."),
    ("income_accounts", 6, "6", "Proveriti nazive konta prihoda",
     "Prihod po vrstama prihoda, izdatim računima i prikazanim pazarima."),
    ("eco_tax", None, None, "Eko taksa", "Proveriti obavezu i prijavu eko takse."),
    ("eco_tax_payment", None, None, "Plaćanje eko takse", ""),
    ("tax_status", None, None, "Poresko stanje", "Proveriti poresko stanje i upisati datum u napomenu."),
]


def _check(events: tuple[str, ...]) -> None:
    op.drop_constraint(op.f("ck_pb1_report_event_event"), "pb1_report_event", type_="check")
    op.create_check_constraint(
        op.f("ck_pb1_report_event_event"), "pb1_report_event", "event IN (" + ", ".join(f"'{e}'" for e in events) + ")"
    )


def upgrade() -> None:
    op.add_column("pb1_report_state", sa.Column("preclosing_done_by", sa.Text(), nullable=True))
    op.add_column("pb1_report_state", sa.Column("preclosing_done_at", sa.DateTime(timezone=True), nullable=True))
    op.create_check_constraint(op.f("ck_pb1_report_state_preclosing_pair"), "pb1_report_state",
                               "(preclosing_done_at IS NULL) = (preclosing_done_by IS NULL)")
    _check(EVENTS)
    # A company whose preliminary report is done is past the first stage already.
    op.execute("UPDATE pb1_report_state SET preclosing_done_by = 'migration 0041', "
               "preclosing_done_at = preliminary_done_at WHERE preliminary_done_at IS NOT NULL")
    task = op.create_table(
        "preclosing_task",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("code", sa.String(length=40), nullable=True),
        sa.Column("klasa", sa.SmallInteger(), nullable=True),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("konta", sa.Text(), nullable=True),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("instructions", sa.Text(), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.CheckConstraint("klasa IS NULL OR klasa BETWEEN 0 AND 9", name=op.f("ck_preclosing_task_klasa")),
        sa.CheckConstraint("title ~ '[^[:space:]]'", name=op.f("ck_preclosing_task_title")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_preclosing_task")),
        sa.UniqueConstraint("code", name=op.f("uq_preclosing_task_code")),
    )
    op.bulk_insert(task, [
        {"code": code, "klasa": klasa, "position": i, "konta": konta, "title": title, "instructions": text, "active": True}
        for i, (code, klasa, konta, title, text) in enumerate(TASKS, 1)
    ])
    op.create_table(
        "company_task",
        sa.Column("company_year_id", sa.BigInteger(), nullable=False),
        sa.Column("task_id", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=8), nullable=False),
        sa.Column("note", sa.Text(), nullable=False),
        sa.Column("changed_by", sa.Text(), nullable=False),
        sa.Column("changed_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("status IN ('open', 'done', 'na', 'problem')", name=op.f("ck_company_task_status")),
        sa.ForeignKeyConstraint(["company_year_id"], ["company_year.id"],
                                name=op.f("fk_company_task_company_year_id_company_year"), ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["task_id"], ["preclosing_task.id"],
                                name=op.f("fk_company_task_task_id_preclosing_task"), ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("company_year_id", "task_id", name=op.f("pk_company_task")),
    )


def downgrade() -> None:
    op.drop_table("company_task")
    op.drop_table("preclosing_task")
    op.execute("DELETE FROM pb1_report_event WHERE event IN ('preclosing_done', 'preclosing_reopened')")
    _check(OLD_EVENTS)
    op.drop_constraint(op.f("ck_pb1_report_state_preclosing_pair"), "pb1_report_state", type_="check")
    op.drop_column("pb1_report_state", "preclosing_done_at")
    op.drop_column("pb1_report_state", "preclosing_done_by")
