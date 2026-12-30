#!/usr/bin/env python3
"""Build the tables TaxVault embeds, straight from the official PDFs.

    python3 scripts/extract_tables.py            check the committed tables
    python3 scripts/extract_tables.py --write    rebuild them

It downloads (or reads from --cache) the IRS 2026 Tax and Earned Income Credit Tables
(Publication 1040) and the FTB 2026 California Tax Table, reads every row by position on
the page, and then compares each value with the published rate schedules. The treaty rows come
from the IRS guide for foreign students and are looked up in the IRS Tax Treaty Tables. The two
methods have to agree, or the script fails.

Requires pdftotext (poppler). No third-party Python packages.
"""

from __future__ import annotations

import argparse
import collections
import hashlib
import re
import subprocess
import sys
import tempfile
import urllib.request
import xml.etree.ElementTree as ET
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TABLES = ROOT / "tax-table"
IRS_URL = "https://www.irs.gov/pub/irs-pdf/p1040.pdf"
FTB_URL = "https://www.ftb.ca.gov/forms/2026/2026-540-taxtable.pdf"
# Still a draft on December 28, 2026. Switch to irs-pdf/i8962.pdf when the final is posted.
PTC_URL = "https://www.irs.gov/pub/irs-dft/i8962--dft.pdf"
CODES_URL = "https://www.irs.gov/pub/irs-pdf/i1040sc.pdf"
GUIDE_URL = "https://www.irs.gov/pub/irs-pdf/p4011.pdf"
TREATY_URLS = [f"https://www.irs.gov/pub/irs-lbi/tax-treaty-table-{n}.pdf" for n in (1, 2)]
NS = {"h": "http://www.w3.org/1999/xhtml"}
NUMBER = re.compile(r"^\$?[\d,]+$")

FEDERAL = {
    "single": [(0, 10), (12400, 12), (50400, 22), (105700, 24)],
    "joint": [(0, 10), (24800, 12), (100800, 22)],
    "separate": [(0, 10), (12400, 12), (50400, 22), (105700, 24)],
    "head": [(0, 10), (17700, 12), (67450, 22), (105700, 24)],
}
CALIFORNIA = {
    "single": [(0, 1), (11456, 2), (27157, 4), (42861, 6), (59498, 8), (75197, Decimal("9.3"))],
    "joint": [(0, 1), (22912, 2), (54314, 4), (85722, 6)],
    "head": [(0, 1), (22927, 2), (54316, 4), (70018, 6), (86654, 8)],
}
EIC = {
    0: (8680, 664, "0.0765", "0.0765"),
    1: (13020, 4427, "0.34", "0.1598"),
    2: (18290, 7316, "0.40", "0.2106"),
    3: (18290, 8231, "0.45", "0.2106"),
}
# Section 36B applicable percentage table for 2026: (from %, to %, initial, final).
PTC_BANDS = [
    (133, 150, "3.14", "4.19"),
    (150, 200, "4.19", "6.60"),
    (200, 250, "6.60", "8.44"),
    (250, 300, "8.44", "9.96"),
]
EIC_START = {"other": (10860, 23890, 23890, 23890), "joint": (18140, 31160, 31160, 31160)}
EIC_END = {"other": (19540, 51593, 58629, 62974), "joint": (26820, 58863, 65899, 70244)}


def fetch(url: str, cache: Path) -> Path:
    path = cache / url.rsplit("/", 1)[1]
    if not path.exists():
        request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        path.write_bytes(urllib.request.urlopen(request, timeout=90).read())
    if path.read_bytes()[:5] != b"%PDF-":
        raise SystemExit(f"{url} did not return a PDF")
    return path


def page_lines(pdf: Path):
    """Yield (page index, page text, [numbers on one line, left to right])."""
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "words.xml"
        subprocess.run(["pdftotext", "-bbox-layout", str(pdf), str(out)], check=True)
        root = ET.parse(out).getroot()
    for index, page in enumerate(root.findall(".//h:page", NS)):
        words = [
            (float(w.get("xMin")), float(w.get("yMin")), w.text)
            for w in page.findall(".//h:word", NS)
            if w.text
        ]
        text = " ".join(word for _, _, word in words)
        numbers = sorted(
            (y, x, word)
            for x, y, word in words
            if NUMBER.match(word) or set(word) == {"*"}
        )
        lines: list[list] = []
        for y, x, word in numbers:
            if lines and abs(y - lines[-1][0]) <= 2.5:
                lines[-1][1].append((x, word))
            else:
                lines.append([y, [(x, word)]])
        yield index, text, [[word for _, word in sorted(items)] for _, items in lines]


def to_int(word: str) -> int | None:
    return None if set(word) == {"*"} else int(word.replace("$", "").replace(",", ""))


def bracket_tax(income: Decimal, brackets) -> Decimal:
    tax = Decimal(0)
    for i, (low, rate) in enumerate(brackets):
        high = Decimal(brackets[i + 1][0]) if i + 1 < len(brackets) else income
        if income > low:
            tax += (min(income, high) - low) * Decimal(rate) / 100
    return tax


def dollars(value: Decimal) -> int:
    return int(value.quantize(Decimal(1), ROUND_HALF_UP))


def check_contiguous(rows, label: str, start: int, end: int, step: int = 0) -> None:
    keys = sorted(rows)
    problems = [
        (a, b) for a, b in zip(keys, keys[1:]) if b[0] - a[1] != step
    ]
    if keys[0][0] != start or keys[-1][1] != end or problems:
        raise SystemExit(f"{label}: rows are not continuous: {keys[0]} {keys[-1]} {problems[:5]}")


def federal(pdf: Path):
    tax: dict = {}
    eic: dict = {}
    for _, text, lines in page_lines(pdf):
        is_eic = "Earned Income Credit (EIC) Table" in text
        width = 10 if is_eic else 6
        for words in lines:
            i = 0
            while i + width <= len(words):
                low, high = to_int(words[i]), to_int(words[i + 1])
                if low is not None and high is not None and high - low in (5, 10, 25, 49, 50):
                    target = eic if is_eic else tax
                    target[(low, high)] = [to_int(w) for w in words[i + 2 : i + width]]
                    i += width
                else:
                    i += 1
    check_contiguous(tax, "federal tax table", 0, 100000)
    bad = []
    for (low, high), values in tax.items():
        middle = (Decimal(low) + Decimal(high)) / 2
        for status, value in zip(("single", "joint", "separate", "head"), values):
            if dollars(bracket_tax(middle, FEDERAL[status])) != value:
                bad.append((low, high, status, value))
    if bad:
        raise SystemExit(f"federal tax table disagrees with the rate schedules: {bad[:5]}")

    check_contiguous(eic, "EIC table", 1, 70250)
    odd = []
    for (low, high), values in eic.items():
        for i, value in enumerate(values):
            group, kids = ("other", "joint")[i // 4], i % 4
            peak_at, peak, rate_in, rate_out = EIC[kids]
            start, end = EIC_START[group][kids], EIC_END[group][kids]
            low_real = 0 if low == 1 else low
            top = min(high, end)
            if low_real >= end:
                expected = 0
            else:
                middle = (Decimal(low_real) + Decimal(top)) / 2
                credit = min(Decimal(peak), middle * Decimal(rate_in))
                credit -= max(Decimal(0), (middle - start) * Decimal(rate_out))
                expected = dollars(max(Decimal(0), credit))
                # The published table gives the full credit for any row that touches the
                # flat part of the curve.
                if high > peak_at and low_real <= start:
                    expected = peak
            if value is None:
                eic[(low, high)][i] = expected
                odd.append((low, end, group, kids, expected))
            elif value != expected:
                raise SystemExit(
                    f"EIC table disagrees with section 32 at {low}-{high} {group} {kids}: "
                    f"{value} vs {expected}"
                )
    return tax, eic, odd


def california(pdf: Path):
    rows: dict = {}
    for _, _, lines in page_lines(pdf):
        for words in lines:
            i = 0
            while i + 5 <= len(words):
                low, high = to_int(words[i]), to_int(words[i + 1])
                if low is not None and high is not None and high - low in (49, 99):
                    rows[(low, high)] = [to_int(w) for w in words[i + 2 : i + 5]]
                    i += 5
                else:
                    i += 1
    check_contiguous(rows, "California tax table", 1, 100000, step=1)
    bad = []
    for (low, high), values in rows.items():
        low_real = low - 1
        middle = (Decimal(low_real) + Decimal(high)) / 2
        for status, value in zip(("single", "joint", "head"), values):
            expected = dollars(bracket_tax(middle, CALIFORNIA[status]))
            if expected != value:
                bad.append((low, high, status, value, expected))
    return rows, bad


def layout(pdf: Path) -> str:
    return subprocess.run(["pdftotext", "-layout", str(pdf), "-"], check=True, capture_output=True, text=True).stdout


def premium_figures(pdf: Path):
    """Form 8962 instructions, Table 2: household income percent to applicable figure."""
    text = layout(pdf)
    start = text.index("Table 2. Applicable Figure")
    block = text[start : start + 16000]
    read = {int(p): int(f) for p, f in re.findall(r"\b([12]\d\d)\s+0\.(\d{4})", block)}
    if "less than 133" not in block or not re.search(r"300 thru 400\s+0\.0996", block):
        raise SystemExit("The premium credit table changed shape. Read it by hand.")
    rows = {(0, 133): [210]}
    for percent in range(133, 300):
        low, high, first, last = next(b for b in PTC_BANDS if b[0] <= percent < b[1])
        share = Decimal(percent - low) / Decimal(high - low)
        value = Decimal(first) + share * (Decimal(last) - Decimal(first))
        expected = int((value * 100).quantize(Decimal(1), ROUND_HALF_UP))
        if read.get(percent) != expected:
            raise SystemExit(f"premium table {percent}%: printed {read.get(percent)}, formula {expected}")
        rows[(percent, percent + 1)] = [expected]
    rows[(300, 401)] = [996]
    return rows


def business_codes(pdf: Path) -> dict[str, str]:
    """Schedule C instructions, last pages: code and description in four columns."""
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "words.xml"
        subprocess.run(["pdftotext", "-bbox-layout", str(pdf), str(out)], check=True)
        root = ET.parse(out).getroot()
    codes: dict[str, str] = {}
    for page in root.findall(".//h:page", NS):
        lines = []
        for line in page.findall(".//h:line", NS):
            words = [(float(w.get("xMin")), w.text) for w in line.findall("h:word", NS) if w.text]
            if words:
                lines.append((float(line.get("yMin")), words))
        starts = sorted({round(words[0][0]) for _, words in lines if re.fullmatch(r"\d{6}", words[0][1])})
        columns = [x for i, x in enumerate(starts) if i == 0 or x - starts[i - 1] > 60]
        if len(columns) != 4:
            continue
        for column in columns:
            current = None
            for _, words in sorted(lines):
                x, first = words[0]
                text = " ".join(word for _, word in words)
                if abs(x - column) < 3:
                    # A code, or a bold heading that ends the entry above it.
                    current = first if re.fullmatch(r"\d{6}", first) else None
                    if current:
                        if current in codes:
                            raise SystemExit(f"business code {current} appears twice")
                        codes[current] = " ".join(word for _, word in words[1:])
                elif current and 20 < x - column < 40:
                    codes[current] = f"{codes[current]} {text}".strip()
    if len(codes) < 280 or not all(codes.values()):
        raise SystemExit("The business code list changed shape. Read it by hand.")
    return codes


ARTICLE = r"(?:[IVX]+|\d+[A-Z]?)(?:\(\w+\))*"
# The treaty with the Soviet Union still covers these countries.
SOVIET = "Armenia Azerbaijan Belarus Georgia Kyrgyzstan Moldova Tajikistan Turkmenistan Uzbekistan".split()
SOVIET_TREATY = "Commonwealth of Independent States"


def treaty_name(printed: str) -> str:
    """One spelling for the names the three documents print."""
    name = re.sub(r"[.\u2026*]+", " ", printed.replace("\u2019", "'")).strip(" ,").replace("&", "and")
    if name.startswith("China"):
        return "China"
    if name.startswith("Comm"):
        return SOVIET_TREATY
    first = {"Korea": "South Korea", "Slovak": "Slovak Republic", "Trinidad": "Trinidad and Tobago", "United": "United Kingdom"}
    return first.get(re.split(r"[ ,]", name)[0], name)


def treaties(guide: str, table1: str, table2: str) -> list[tuple[str, str, str, str, str, str]]:
    """What treaties exempt for students, teachers and small investors, by country.

    Read from Publication 4011 and looked up in the IRS Tax Treaty Tables. Rows for pay from
    sources outside the United States are left out, because Form 1040-NR does not tax that pay.
    """

    def part(start: str, end: str) -> list[str]:
        at = guide.index(start)
        return guide[at : guide.index(end, at)].splitlines()

    rows = []
    lists = {
        "scholarship": part("Countries with Treaty Benefits for Scholarship or Fellowship Grants\n", "A 2-year limit applies"),
        "teaching": part("Countries with Treaty Benefits for Teaching and Research\n", "* Commonwealth of Independent States ("),
        "study": part("Countries With Treaty Benefits for Studying and Training (Income Code 20)\n", "* 2-year limit applies"),
    }
    for kind, lines in lists.items():
        for line in lines:
            m = re.match(rf"\s+([A-Z][A-Za-z,\u2019. ]+?)(\*+)?\s{{2,}}(No Limit|\d)(\*+|\d)?(L)?\s+(No Limit|\$?[\d,]+)\s+({ARTICLE})\s*$", line)
            if not m or m[2] == ("**" if kind == "study" else "***"):
                continue
            years = "" if m[3] == "No Limit" else m[3]
            amount = "" if m[6] == "No Limit" else m[6].replace("$", "").replace(",", "")
            rows.append((treaty_name(m[1]), kind, m[7], years, amount, "yes" if m[5] else ""))
    # Luxembourg exempts allowances, not pay, and limits only apprentices and trainees to 2 years. The
    # guide prints the paragraph for teachers next to it, so the row comes from Table 2 below.
    misprint = ("Luxembourg", "study", "21(2)", "2", "", "yes")
    if misprint not in rows or "* 2-year limit applies to business or technical apprentices." not in guide:
        raise SystemExit("The entry for students from Luxembourg changed in the guide. Read it by hand.")
    rows.remove(misprint)
    if not re.search(r"\n\s+5\s+Limited\s+VI\(1\)", "\n".join(lists["scholarship"])):
        raise SystemExit("The treaty lists changed shape. Read them by hand.")
    rows.append((SOVIET_TREATY, "scholarship", "VI(1)", "5", "limited", ""))
    if "not more than $10,000 in the tax year" not in " ".join(guide.split()):
        raise SystemExit("The text about Canada changed. Read it by hand.")
    rows.append(("Canada", "pay", "XV", "", "10000", ""))

    # The guide allows teachers from Pakistan only pay from sources outside the United States. The treaty has no
    # such limit, Publication 901 names none, and Table 2 lists pay from a U.S. school. So the row stays in.
    if not any(re.match(r"\s+Pakistan\*\*\*\s+2L\s+No Limit\s+XII\s*$", line) for line in lists["teaching"]):
        raise SystemExit("The entry for teachers from Pakistan changed in the guide. Read it by hand.")
    rows.append(("Pakistan", "teaching", "XII", "2", "", "yes"))

    # The same rows in Tax Treaty Table 2: a country, an income code, then one line for each benefit.
    found: dict = {}
    country = code = None
    for line in table2[: table2.index("Footnotes to Table 2")].splitlines():
        if line.startswith("Table 2.") or "Code1" in line or "(1) " in line:
            continue
        m = re.match(r"\s{1,14}([A-Z][A-Za-z,. ]*?[a-z,])\s{2,}(\d\d)\s", line)
        if m:
            country, code = treaty_name(m[1]), m[2]
        else:
            n = re.match(r"\s{10,24}(\d\d)\s{2,}", line)
            code = n[1] if n else code
        found.setdefault((country, code), []).append(line)
    # Part of this entry stands on the next page, under a name split over three lines.
    found[(SOVIET_TREATY, "19")] = found.get(("Independent", "19"), [])
    codes = {"scholarship": "16", "teaching": "19", "study": "20", "pay": "18"}
    checked = []
    for row in rows:
        name, kind, article, _, amount, _ = row
        said = {"": "No limit", "limited": "Limited"}.get(amount) or f"${int(amount):,}"
        match = [
            line
            for line in found.get((name, codes[kind]), [])
            if re.search(re.escape(article) + r"\s*$", line)
            and (kind == "teaching" or said.lower() in line.lower())
            and not (kind == "study" and "Remittances" in line)
        ]
        if match:
            checked.append(row)
        else:
            print(f"left out, because the two documents differ: {name}, {kind}, Article {article}")

    allowance = r"Remittances or allowances\d*\s+2 years45\s+Any U\.S\. or foreign resident\s+No limit\s+21\(1\)\s*$"
    note = "45 The time limit pertains only to an apprentice or business trainee."
    if not any(re.search(allowance, line) for line in found.get(("Luxembourg", "20"), [])) or note not in " ".join(table2.split()):
        raise SystemExit("The entry for students from Luxembourg changed in Table 2. Read it by hand.")
    checked.append(("Luxembourg", "allowance", "21(1)", "2", "", "yes"))

    # Both documents still list Article 20 of the treaty with Japan. The protocol in force since August 30,
    # 2019, deleted it. Publication 901 says that the treaty has no benefit for teachers any more.
    japan = ("Japan", "teaching", "20", "2", "", "")
    if japan not in checked:
        raise SystemExit("The entry for teachers from Japan changed. Read it by hand.")
    checked[checked.index(japan)] = ("Japan", "ended", "20", "2", "2019", "")

    # Where an exemption for teachers covers research too, Table 2 says so in the line or in a footnote. The guide
    # marks only Greece with two stars, because it has another mark for Pakistan. Publication 901 agrees on both.
    pakistan = r"19\s+Teaching\s+2 years\s+U\.S\. educational institution\s+No limit\s+XII\s*$"
    only = {name for (name, code), lines in found.items() if code == "19" and any(re.search(r"\bTeaching\s{2,}", line) for line in lines)}
    if only != {"Greece", "Pakistan"} or "Greece**" not in guide or "from teaching only, not for research" not in guide:
        raise SystemExit(f"The entries for teaching without research changed. Read them by hand: {only}")
    if not any(re.search(pakistan, line) for line in found[("Pakistan", "19")]):
        raise SystemExit("The entry for teachers from Pakistan changed in Table 2. Read it by hand.")
    for at, (name, kind, article, years, _, back) in enumerate(checked):
        if kind == "teaching" and name in only:
            checked[at] = (name, kind, article, years, "no_research", back)

    # Dividends of small investors, against Table 1, income code 6.
    printed: dict = {}
    for line in table1.splitlines():
        m = re.match(r"\s*([A-Z][A-Za-z,'\u2019. ]+?)[. \u2026b]*\s+[A-Z]{2}\s+(.*)$", line)
        if m:
            printed.setdefault(treaty_name(m[1]), re.split(r"\s{2,}", m[2]))
    for line in part("Tax Treaties / Taxation Rate - Dividends", "w\n     The rate applies"):
        m = re.match(r"\s+([A-Z][A-Za-z,\u2019. &]+?)\*?\s{2,}(?:[A-Z]{2}|\u2013|-)\s{2,}(\d+)[. a-z,]*\s{2,}(\S+)", line)
        if m and m[2] != "30":
            name = treaty_name(m[1])
            if not any(re.match(rf"{m[2]}\b", cell) for cell in printed.get(name, [])[2:4]):
                raise SystemExit(f"Dividend rate of {name}: {m[2]}% in the guide, not in Table 1: {printed.get(name)}")
            checked.append((name, "dividends", re.split(r"[/,]", m[3])[0], "", m[2], ""))

    # Gains on shares. Only the guide lists these.
    for line in part("Tax Treaties Taxation Rate - Capital Gains", "* Those countries to which"):
        m = re.match(r"\s+([A-Z][A-Za-z,\u2019. &]+?)\*?\s{2,}(?:[A-Z]{2}|\u2013|-)\s{2,}0\s{2,}(\S+)", line)
        if m:
            checked.append((treaty_name(m[1]), "gains", m[2].replace("IIII", "III"), "", "", ""))
    out = [(name, *row[1:]) for row in checked for name in (SOVIET if row[0] == SOVIET_TREATY else [row[0]])]
    count = collections.Counter(row[1] for row in out)
    if count["scholarship"] < 35 or count["study"] < 30 or count["teaching"] < 35 or count["dividends"] < 50 or count["gains"] < 45:
        raise SystemExit(f"The treaty lists changed shape. Read them by hand: {count}")
    return sorted(out)


def render(header, names, rows) -> str:
    out = [f"# {line}" for line in header] + [",".join(names)]
    out += [",".join(str(v) for v in [low, high, *rows[(low, high)]]) for low, high in sorted(rows)]
    return "\n".join(out) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--cache", type=Path, help="a folder that keeps the downloads for the next run")
    args = parser.parse_args()
    # Without --cache, every run asks the IRS and the FTB again.
    fresh = tempfile.TemporaryDirectory()
    args.cache = args.cache or Path(fresh.name)
    args.cache.mkdir(parents=True, exist_ok=True)

    irs_pdf, ftb_pdf = fetch(IRS_URL, args.cache), fetch(FTB_URL, args.cache)
    ptc_pdf = fetch(PTC_URL, args.cache)
    ptc_rows = premium_figures(ptc_pdf)
    codes_pdf = fetch(CODES_URL, args.cache)
    codes = business_codes(codes_pdf)
    guide_pdf, *treaty_pdfs = (fetch(url, args.cache) for url in (GUIDE_URL, *TREATY_URLS))
    treaty_rows = treaties(layout(guide_pdf), *map(layout, treaty_pdfs))
    if "2026" not in subprocess.run(
        ["pdftotext", "-l", "1", str(irs_pdf), "-"], capture_output=True, text=True, check=True
    ).stdout:
        raise SystemExit("The IRS has replaced Publication 1040 with another year's tables.")
    tax, eic, starred = federal(irs_pdf)
    ca_rows, ca_bad = california(ftb_pdf)
    if ca_bad:
        raise SystemExit(f"California table disagrees with the rate schedules: {ca_bad[:8]}")

    def source(url, pdf):
        return [f"source={url}", f"source_sha256={hashlib.sha256(pdf.read_bytes()).hexdigest()}"]

    files = {
        "federal_2026_table.csv": render(
            [
                "2026 Tax Table, extracted row by row from the final IRS Publication 1040 (2026).",
                *source(IRS_URL, irs_pdf),
                "verification.status=machine_checked",
                "verification.method=Every row read from the official PDF and matched to the "
                "Rev. Proc. 2025-32 rate schedules at the row midpoint.",
                "verification.reviewed_by=",
                "verification.reviewed_at=",
                "verification.reviewed_rows=",
            ],
            ["at_least", "less_than", "single", "joint", "separate", "head"],
            tax,
        ),
        "eic_2026_table.csv": render(
            [
                "2026 Earned Income Credit Table, from the final IRS Publication 1040 (2026).",
                *source(IRS_URL, irs_pdf),
                "verification.status=machine_checked",
                "verification.method=Every row read from the official PDF and matched to section "
                "32 with the Rev. Proc. 2025-32 amounts.",
                "verification.reviewed_by=",
                "verification.reviewed_at=",
                "verification.reviewed_rows=",
            ],
            ["at_least", "less_than", *[f"{g}_{k}" for g in ("other", "joint") for k in range(4)]],
            eic,
        ),
        "california_2026_table.csv": render(
            [
                "2026 California Tax Table, from the FTB PDF. Columns are filing status 1 or 3, "
                "2 or 5, and 4.",
                *source(FTB_URL, ftb_pdf),
                "verification.status=machine_checked",
                "verification.method=Every row read from the official PDF and matched to the "
                "2026 FTB tax rate schedules at the row midpoint.",
                "verification.reviewed_by=",
                "verification.reviewed_at=",
                "verification.reviewed_rows=",
            ],
            ["at_least", "not_over", "single", "joint", "head"],
            ca_rows,
        ),
        "premium_credit_2026_table.csv": render(
            [
                "2026 applicable figures for Form 8962, line 7, in ten-thousandths, by household "
                "income as a percent of the poverty line.",
                *source(PTC_URL, ptc_pdf),
                "verification.status=machine_checked",
                "verification.method=Every figure read from the draft 2026 instructions, Table 2, and "
                "matched to the section 36B bands.",
                "verification.reviewed_by=",
                "verification.reviewed_at=",
                "verification.reviewed_rows=",
            ],
            ["at_least", "less_than", "figure"],
            ptc_rows,
        ),
        "business_codes_2026.csv": "\n".join(
            [
                "# 2026 principal business codes, from the final Instructions for Schedule C (Form 1040).",
                *[f"# {line}" for line in source(CODES_URL, codes_pdf)],
                "code,description",
                *[f"{code},{codes[code]}" for code in sorted(codes)],
            ]
        )
        + "\n",
        "treaty_2026_table.csv": "\n".join(
            [
                "# What U.S. tax treaties exempt for students, teachers and small investors, from IRS Publication 4011 (Rev. 10-2026).",
                "# study is the yearly limit on pay, dividends is the tax rate in percent, and pay is Canada's limit on all pay in the year.",
                "# taken_back means that a longer stay ends the benefit for the earlier years too.",
                "# allowance is money for living costs, study or training, not pay. Its years are only for apprentices and trainees, "
                "and its article is from Tax Treaty Table 2, because the publication prints the one for teachers.",
                "# ended is an exemption for teachers that a protocol took out of the treaty in the year given. The publication and "
                "Tax Treaty Table 2 still list it, but Publication 901 says that it is gone.",
                "# no_research is an exemption for teaching only, because the treaty does not name research.",
                "# For teachers from Pakistan the publication lists only pay from outside the United States. The treaty, "
                "Publication 901 and Tax Treaty Table 2 exempt pay from a U.S. school too.",
                *[f"# {line}" for line in source(GUIDE_URL, guide_pdf)],
                "# verification.status=machine_checked",
                "# verification.method=Every row read from the official PDF and found in the IRS Tax Treaty Tables 1 and 2, "
                "except for gains, which only the publication lists.",
                "# verification.reviewed_by=",
                "# verification.reviewed_at=",
                "# verification.reviewed_rows=",
                "country,kind,article,years,amount,taken_back",
                *[",".join(row) for row in treaty_rows],
            ]
        )
        + "\n",
    }
    print(f"federal rows {len(tax)}, EIC rows {len(eic)}, California rows {len(ca_rows)}, treaty rows {len(treaty_rows)}")
    print(f"EIC end-of-range rows from the table footnotes: {starred}")
    status = 0
    for name, text in files.items():
        path = TABLES / name
        if args.write:
            path.write_text(text)
            print(f"wrote {path.relative_to(ROOT)}")
            continue
        strip = lambda t: "\n".join(l for l in t.splitlines() if not l.startswith("#"))
        same = path.exists() and strip(path.read_text()) == strip(text)
        print(f"{'ok' if same else 'DIFFERENT'}: {name}")
        status |= not same
    return int(status)


if __name__ == "__main__":
    sys.exit(main())
