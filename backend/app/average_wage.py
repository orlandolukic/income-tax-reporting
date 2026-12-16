"""The official average annual wage per employee, from the Statistical Office of Serbia (RZS; user,
2026-12-15), the base of the GPDG calculation (app/gpdg.py).

The page the user named (https://data.stat.gov.rs/Home/Result/2403040401?languageCode=sr-Latn,
"Prosečne mesečne zarade", one value per year) is read through the same dataset's open data JSON.
The law's "prosečna godišnja zarada" is the gross average ("Prosečne bruto zarade", IND02) x 12:
checked against the published non-taxable amounts (three annual wages): 2023 118.599 -> 4.269.564,
2024 135.403 -> 4.874.508, 2025 151.086 -> 5.439.096.

A year's average is published early in the next year. Until then the previous year's is used (the
user's rule). Only final data ("Konačan podatak", status A) is taken. Nothing about the user or the
companies is sent.
"""

import json
from dataclasses import dataclass
from urllib.request import Request, urlopen

from app.logging_config import get_logger

logger = get_logger(__name__)

URL = "https://opendata.stat.gov.rs/data/WcfJsonRestService.Service1.svc/dataset/2403040401IND02/1/json"
TIMEOUT = 20.0
MONTHS = 12


class AverageWageError(RuntimeError):
    """The official wage can't be read; the message is shown to the user."""


@dataclass(frozen=True)
class AverageWage:
    year: int  # the year of the data: the year asked for, or the one before it
    annual: float


def monthly_wages(rows: object) -> dict[int, float]:
    """year -> the average gross monthly wage in Serbia (whole-year rows with final data)."""
    out: dict[int, float] = {}
    for r in rows if isinstance(rows, list) else []:
        try:
            if r["IDTer"] == "RS" and r["mes"] == "00" and r["IDStatusPodatka"] == "A" and float(r["vrednost"]) > 0:
                out[int(r["god"])] = float(r["vrednost"])
        except (KeyError, TypeError, ValueError):
            continue
    return out


def choose(wages: dict[int, float], year: int) -> AverageWage:
    for candidate in (year, year - 1):
        if candidate in wages:
            return AverageWage(year=candidate, annual=round(wages[candidate] * MONTHS, 2))
    raise AverageWageError(f"Republički zavod za statistiku nema prosečnu zaradu za {year}. ni za {year - 1}. godinu.")


def fetch_average_wage(year: int) -> AverageWage:
    """The official wage of `year`, else of the year before. Raises AverageWageError."""
    try:
        with urlopen(Request(URL, headers={"Accept": "application/json"}), timeout=TIMEOUT) as response:
            rows = json.loads(response.read().decode("utf-8-sig"))
    except (OSError, ValueError) as exc:  # URLError, HTTPError and timeouts are OSError
        logger.warning("Average wage: the statistical office can't be read: %s", exc)
        raise AverageWageError(
            "Prosečna zarada nije preuzeta: sajt Republičkog zavoda za statistiku nije dostupan. "
            "Pokušajte ponovo ili je unesite ručno."
        ) from None
    wage = choose(monthly_wages(rows), year)
    logger.info("Average annual wage for %d: %.2f (data of %d)", year, wage.annual, wage.year)
    return wage
