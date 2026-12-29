#!/usr/bin/env python3
"""Fetch the official IRS forms and work out which box on each page holds which line.

    pip install pymupdf
    python3 scripts/update_forms.py           check for newer or final versions
    python3 scripts/update_forms.py --write   refresh web/forms/2026

For every form it takes the final 2026 PDF, or the early release draft when no final
exists, removes the cover sheet and the XFA layer, and writes web/forms/2026/maps.json.
Most boxes are found by the line number printed next to them. EXTRA holds the rest: names,
check boxes and tables. The browser fills these same PDFs, so nothing is redrawn.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import tempfile
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "web" / "forms" / "2026"
YEAR = "2026"
FINAL = "https://www.irs.gov/pub/irs-pdf/{}.pdf"
DRAFT = "https://www.irs.gov/pub/irs-dft/{}--dft.pdf"

# id used by the engine: name in the IRS folder
FORMS = {
    "f1040": "Form 1040", "f1040s1": "Schedule 1", "f1040s1a": "Schedule 1-A", "f1040s2": "Schedule 2",
    "f1040s3": "Schedule 3", "f1040s3a": "Schedule 3-A", "f1040sa": "Schedule A", "f1040sb": "Schedule B",
    "f1040sc": "Schedule C", "f1040sd": "Schedule D", "f8949": "Form 8949", "f1040sse": "Schedule SE",
    "f2441": "Form 2441", "f5329": "Form 5329", "f6251": "Form 6251", "f1040sei": "Schedule EIC",
    "f1040s8": "Schedule 8812", "f8863": "Form 8863", "f8889": "Form 8889", "f8880": "Form 8880",
    "f8995": "Form 8995", "f8959": "Form 8959", "f8960": "Form 8960", "f8962": "Form 8962",
    "f1040nr": "Form 1040-NR", "f1040nra": "Schedule A (Form 1040-NR)", "f1040nrn": "Schedule NEC",
    "f1040nro": "Schedule OI", "f8843": "Form 8843", "f1040v": "Form 1040-V",
}


def yes_no(line: str, box: str) -> dict[str, str]:
    return {f"{line}_yes": box, f"{line}_no": f"{box}[1]"}


def rows(count: int, first: int, step: int, columns: dict[str, int], page: int = 1) -> dict[str, str]:
    """Boxes of a table whose fields are numbered from left to right, row by row."""
    width = 2 if first < 100 else 3
    return {
        key.format(row): f"f{page}_{first + row * step + offset:0{width}d}"
        for row in range(count)
        for key, offset in columns.items()
    }


def sale_rows(page: int) -> dict[str, str]:
    letters = "abcdefgh"
    out = {}
    for row in range(11):
        for offset, letter in enumerate(letters):
            out[f"p{page}.{row}.{letter}"] = f"f{page}_{3 + row * 8 + offset:02d}"
    for offset, letter in enumerate("defgh"):
        out[f"p{page}.2{letter}"] = f"f{page}_{91 + offset}"
    return out


def dependents(first: int, lived: int, us: bool) -> dict[str, str]:
    out = {}
    for i in range(4):
        out[f"dep.{i}.first"], out[f"dep.{i}.last"] = f"f1_{first + i}", f"f1_{first + 4 + i}"
        out[f"dep.{i}.ssn"], out[f"dep.{i}.relationship"] = f"f1_{first + 8 + i}", f"f1_{first + 12 + i}"
        out[f"dep.{i}.lived"] = f"c1_{lived + i * (2 if us else 1)}"
        if us:
            out[f"dep.{i}.us"] = f"c1_{lived + 1 + i * 2}"
            out[f"dep.{i}.student"], out[f"dep.{i}.disabled"] = f"c1_{lived + 8 + i * 2}", f"c1_{lived + 9 + i * 2}"
            out[f"dep.{i}.child_credit"], out[f"dep.{i}.other_credit"] = f"c1_{lived + 16 + i}", f"c1_{lived + 16 + i}[1]"
        else:
            out[f"dep.{i}.child_credit"], out[f"dep.{i}.other_credit"] = f"c1_{lived + 4 + i}", f"c1_{lived + 4 + i}[1]"
    return out


def plain_header(name: str = "f1_01", ssn: str = "f1_02") -> dict[str, str]:
    return {"name": name, "ssn": ssn}


EXTRA: dict[str, dict[str, str]] = {
    "f1040": {
        "deceased": "c1_3", "spouse_death_month": "f1_08", "spouse_death_day": "f1_09", "spouse_death_year": "f1_10",
        "first_name": "f1_14", "last_name": "f1_15", "ssn": "f1_16",
        "spouse_first_name": "f1_17", "spouse_last_name": "f1_18", "spouse_ssn": "f1_19",
        "street": "f1_20", "apartment": "f1_21", "city": "f1_22", "state": "f1_23", "zip": "f1_24",
        "foreign_country": "f1_25", "foreign_province": "f1_26", "foreign_postal": "f1_27",
        "us_home": "c1_5", "presidential_you": "c1_6", "presidential_spouse": "c1_7",
        "fs_single": "c1_8", "fs_joint": "c1_8[1]", "fs_separate": "c1_8[2]", "fs_head": "c1_8#1", "fs_survivor": "c1_8[1]#1",
        "spouse_full_name": "f1_28", "qualifying_child": "f1_29", "spouse_election": "c1_9", "spouse_election_name": "f1_30",
        **yes_no("digital", "c1_10"), **yes_no("work_you", "c1_11"), **yes_no("work_spouse", "c1_12"),
        "dep_more": "c1_13", **dependents(31, 14, True), "separated": "c1_34",
        "1h_note": "f1_54", "4c_rollover": "c1_37", "4c_qcd": "c1_38", "5c_rollover": "c1_40", "6d": "c1_44", "7b_not_required": "c1_45",
        "12a_you": "c2_1", "12a_spouse": "c2_2", "12b": "c2_3", "12d_you_65": "c2_5", "12d_you_blind": "c2_6",
        "12d_spouse_65": "c2_7", "12d_spouse_blind": "c2_8", "27c": "c2_13",
        "routing": "f2_37", "checking": "c2_15", "savings": "c2_15[1]", "account": "f2_38",
        "designee_no": "c2_16[1]", "occupation": "f2_45", "ip_pin": "f2_46", "spouse_occupation": "f2_47",
        "spouse_ip_pin": "f2_48", "phone": "f2_49", "email": "f2_50",
    },
    "f1040s1": {**plain_header(), "1099k": "f1_03", "7_repaid": "c1_3", "7_repaid_amount": "f1_11", "8z_note": "f1_35", "20_apart": "c2_2"},
    "f1040s1a": {
        **plain_header(),
        **rows(5, 10, 5, {"4.{}.name": 0, "4.{}.ein": 1, "4.{}.amount": 2, "4.{}.unreported": 3, "4.{}.larger": 4}),
        **rows(5, 1, 3, {"16.{}.name": 0, "16.{}.ein": 1, "16.{}.amount": 2}, page=2),
        "28.0.vin": "f3_01", "28.0.business": "f3_02", "28.0.amount": "f3_03", "28.1.vin": "f3_04", "28.1.business": "f3_05", "28.1.amount": "f3_06",
        "28.0.new": "c3_1", "28.0.us": "c3_2", "28.1.new": "c3_3", "28.1.us": "c3_4",
    },
    "f1040s2": {**plain_header(), "5_not_required": "c1_6"},
    "f1040s3": plain_header(),
    "f1040s3a": {**plain_header(), "6_yes": "c1_1", "6_no": "c1_1[1]", **yes_no("7", "c1_2"), **yes_no("8", "c1_3")},
    "f1040sa": {**plain_header(), "5a_sales": "c1_1", "18_no": "c2_1", "18_yes": "c2_1[1]", "19": "c2_2"},
    "f1040sb": {
        **plain_header(),
        **rows(14, 3, 2, {"1.{}.name": 0, "1.{}.amount": 1}), **rows(15, 34, 2, {"5.{}.name": 0, "5.{}.amount": 1}),
        **yes_no("7a", "c1_1"), **yes_no("fbar", "c1_2"), "7b": "f1_65", "7b_more": "f1_66", **yes_no("8", "c1_3"),
    },
    "f1040sc": {
        "name": "f1_1", "ssn": "f1_2", "A": "f1_3", "B": "f1_4", "C": "f1_5", "D": "f1_6", "E_street": "f1_7", "E_apartment": "f1_8",
        "E_city": "f1_9", "E_state": "f1_10", "E_zip": "f1_11",
        "F1": "c1_1", **yes_no("G", "c1_2"), "H": "c1_3", **yes_no("I", "c1_4"), **yes_no("J", "c1_5"),
        "30a": "f1_48", "30b": "f1_49", "32a": "c1_7",
        "43_month": "f2_9", "43_day": "f2_10", "43_year": "f2_11", "44a": "f2_12", "44b": "f2_13", "44c": "f2_14",
        **yes_no("45", "c2_5"), **yes_no("46", "c2_6"), **yes_no("47a", "c2_7"), **yes_no("47b", "c2_8"),
        **{f"48.{i}.name": f"f2_{15 + 2 * i}" for i in range(9)}, **{f"48.{i}.amount": f"f2_{16 + 2 * i}" for i in range(9)},
    },
    "f1040sd": {
        "name": "f1_1", "ssn": "f1_2", "qof_no": "c1_1[1]",
        **{f"{line}{col}": f"f1_{3 + r * 4 + c}" for r, line in enumerate(("1a", "1b", "2", "3")) for c, col in enumerate("degh")},
        **{f"{line}{col}": f"f1_{23 + r * 4 + c}" for r, line in enumerate(("8a", "8b", "9", "10")) for c, col in enumerate("degh")},
        "6": "f1_21", "14": "f1_42", "21": "f2_4", **yes_no("17", "c2_1"), **yes_no("20", "c2_2"), **yes_no("22", "c2_3"),
    },
    "f8949": {
        "p1.name": "f1_01", "p1.ssn": "f1_02", "p2.name": "f2_01", "p2.ssn": "f2_02",
        **{letter: f"c1_1[{i}]" if i else "c1_1" for i, letter in enumerate("ABCGHI")},
        **{letter: f"c2_1[{i}]" if i else "c2_1" for i, letter in enumerate("DEFJKL")},
        **sale_rows(1), **sale_rows(2),
    },
    "f1040sse": {"name": "f1_1", "ssn": "f1_2"},
    "f2441": {
        "name": "f1_1", "ssn": "f1_2", "A": "c1_1", "B": "c1_2", "many_providers": "c1_3", "many_people": "c1_7",
        **{f"1a.{i}": f"f1_{3 + i}" for i in range(3)}, **{f"1b.{i}": f"f1_{6 + i}" for i in range(3)},
        **{f"1c.{i}": f"f1_{9 + i}" for i in range(3)}, **{f"1d.{i}_no": f"c1_{4 + i}[1]" for i in range(3)},
        **{f"1e.{i}": f"f1_{12 + i}" for i in range(3)},
        **{f"2a.{i}.first": f"f1_{15 + 4 * i}" for i in range(3)}, **{f"2a.{i}.last": f"f1_{16 + 4 * i}" for i in range(3)},
        **{f"2b.{i}": f"f1_{17 + 4 * i}" for i in range(3)}, **{f"2c.{i}": f"c1_{8 + i}" for i in range(3)},
        **{f"2d.{i}": f"f1_{18 + 4 * i}" for i in range(3)}, "8": "f1_32", "22_no": "c2_1",
    },
    "f5329": {"name": "f1_1", "ssn": "f1_2", "2.code": "f1_12"},
    "f6251": {"name": "f1_1", "ssn": "f1_2"},
    "f1040sei": {
        **plain_header(),
        **{f"1.{i}.name": f"f1_{3 + i:02d}" for i in range(3)}, **{f"2.{i}": f"f1_{6 + i:02d}" for i in range(3)},
        **{f"3.{i}.{d}": f"f1_{9 + i * 4 + d:02d}" for i in range(3) for d in range(4)},
        **{f"4a.{i}_yes": f"c1_{1 + i}" for i in range(3)}, **{f"4a.{i}_no": f"c1_{1 + i}#1" for i in range(3)},
        **{f"4b.{i}_yes": f"c1_{4 + i}" for i in range(3)}, **{f"4b.{i}_no": f"c1_{4 + i}#1" for i in range(3)},
        **{f"5.{i}": f"f1_{21 + i}" for i in range(3)}, **{f"6.{i}": f"f1_{24 + i}" for i in range(3)},
    },
    "f1040s8": {"name": "f1_1", "ssn": "f1_2", "12_no": "c1_1", "12_yes": "c1_1[1]", "16b_count": "f2_3", "19_no": "c2_1", "19_yes": "c2_1[1]", "20_no": "c2_2", "20_yes": "c2_2[1]"},
    "f8863": {
        "name": "f1_1", "ssn_a": "f1_2", "ssn_b": "f1_3", "ssn_c": "f1_4", "6_whole": "f1_10", "6": "f1_11", "17_whole": "f1_22", "17": "f1_23", "7_box": "c1_1",
        "p2.name": "f2_1", "p2.ssn_a": "f2_2", "p2.ssn_b": "f2_3", "p2.ssn_c": "f2_4", "20": "f2_5",
        "21_a": "f2_6", "21_b": "f2_7", "21_c": "f2_8", "22a": "f2_9", "22a1": "f2_10",
        **yes_no("22a2", "c2_1"), **yes_no("22a3", "c2_2"), **{f"22a4.{d}": f"f2_{11 + d}" for d in range(9)},
        "22b": "f2_20", "22b1": "f2_21", **yes_no("22b2", "c2_3"), **yes_no("22b3", "c2_4"), **{f"22b4.{d}": f"f2_{22 + d}" for d in range(9)},
        **yes_no("23", "c2_5"), **yes_no("24", "c2_6"), **yes_no("25", "c2_7"), **yes_no("26", "c2_8"),
    },
    "f8889": {"name": "f1_1", "ssn": "f1_2", "1_self": "c1_1", "1_family": "c1_1[1]", "17a": "c1_2"},
    "f8880": {"name": "f1_1", "ssn": "f1_2", "9": "f1_17", **{f"{n}b": f"f1_{2 + 2 * n}" for n in range(1, 7)}, **{f"{n}a": f"f1_{1 + 2 * n}" for n in range(1, 7)}},
    "f8995": {"name": "f1_1", "ssn": "f1_2", **{f"1.{r}.{col}": f"f1_{3 + r * 3 + c}" for r in range(5) for c, col in enumerate("abc")}, "3": "f1_19", "7": "f1_23", "18": "f1_34", "19": "f1_35"},
    "f8959": {"name": "f1_1", "ssn": "f1_2"},
    "f8960": {"name": "f1_1", "ssn": "f1_2"},
    "f8962": {
        "name": "f1_1", "ssn": "f1_2", "4c": "c1_2[2]", "5": "f1_8", "6_no": "c1_3", "6_yes": "c1_3[1]", "9_no": "c1_4[1]", "10_yes": "c1_5", "10_no": "c1_5[1]",
        **{f"{11 + r}{col}": f"f1_{12 + r * 6 + c}" for r in range(13) for c, col in enumerate("abcdef")},
    },
    "f1040nr": {
        "first_name": "f1_14", "last_name": "f1_15", "ssn": "f1_16", "street": "f1_17", "apartment": "f1_18",
        "city": "f1_19", "state": "f1_20", "zip": "f1_21", "foreign_country": "f1_22", "foreign_province": "f1_23", "foreign_postal": "f1_24",
        "fs_single": "c1_5", "fs_separate": "c1_5[1]", "fs_survivor": "c1_5[2]", "1h_note": "f1_49",
        **yes_no("digital", "c1_6"), **yes_no("work_you", "c1_7"),
        "routing": "f2_43", "checking": "c2_6", "savings": "c2_6[1]", "account": "f2_44", "designee_no": "c2_7[1]",
        "occupation": "f2_52", "ip_pin": "f2_53", "phone": "f2_54", "email": "f2_55",
    },
    "f1040nra": {**plain_header(), "9_no": "c1_2", "9_yes": "c1_2[1]"},
    "f1040nrn": {
        "name": "f1_1", "ssn": "f1_2", "d_rate": "f1_3",
        **{f"{line}.{col}": f"f1_{first + c}" for line, first in (("1a", 5), ("2c", 30), ("9", 65), ("12", 84), ("13", 89), ("14", 94)) for c, col in enumerate("abcd")},
        "12_note": "f1_83",
        **{f"16.{r}.{col}": f"f1_{100 + r * 7 + c}" for r in range(5) for c, col in enumerate("abcdefg")},
        "17f": "f1_135", "17g": "f1_136",
    },
    "f1040nro": {
        "name": "f1_1", "ssn": "f1_2", "A": "f1_3", "B": "f1_4", **yes_no("C", "c1_1"), **yes_no("D1", "c1_2"), **yes_no("D2", "c1_3"),
        "E": "f1_5", **yes_no("F", "c1_4"), "F_note": "f1_6",
        **{f"G.{r}.in": f"f1_{7 + 2 * r}" for r in range(8)}, **{f"G.{r}.out": f"f1_{8 + 2 * r}" for r in range(8)},
        "H_2024": "f1_23", "H_2025": "f1_24", "H_2026": "f1_25", **yes_no("I", "c1_6"), "I_note": "f1_26",
        **yes_no("J", "c1_7"), **yes_no("K", "c1_9"), **yes_no("K2", "c1_10"),
        **{f"L.{r}.{col}": f"f1_{27 + r * 4 + c}" for r in range(3) for c, col in enumerate("abcd")}, "L_total": "f1_39",
        **yes_no("L2", "c1_11"), **yes_no("L3", "c1_12"), "M2": "c1_14",
    },
    "f8843": {
        "first_name": "f1_4", "last_name": "f1_5", "ssn": "f1_6", "home_address": "f1_7", "us_address": "f1_8",
        "1a": "f1_9", "1b": "f1_10", "2": "f1_11", "3a": "f1_12", "3b": "f1_13", "4a_2026": "f1_14", "4a_2025": "f1_15", "4a_2024": "f1_16",
        "4b": "f1_17", "5": "f1_18", "6": "f1_19", **{f"7_{2020 + i}": f"f1_{20 + i}" for i in range(6)}, **yes_no("8", "c1_1"),
        "9": "f1_26", "10": "f1_27", **{f"11_{2020 + i}": f"f1_{28 + i}" for i in range(6)}, **yes_no("12", "c1_2"), **yes_no("13", "c1_3"),
        "14": "f1_34",
    },
    "f1040v": {
        "ssn": "f1_1", "spouse_ssn": "f1_2", "amount": "f1_3", "first_name": "f1_5", "last_name": "f1_6",
        "spouse_first_name": "f1_7", "spouse_last_name": "f1_8", "street": "f1_9", "apartment": "f1_10", "city": "f1_11",
        "state": "f1_12", "zip": "f1_13", "foreign_country": "f1_14", "foreign_province": "f1_15", "foreign_postal": "f1_16",
    },
}


def download(name: str, cache: Path) -> tuple[bytes, str, str]:
    """Final PDF for the year, or the draft. Returns (bytes, status, url)."""
    import pymupdf

    for status, pattern in (("final", FINAL), ("draft", DRAFT)):
        url = pattern.format(name)
        path = cache / f"{status}-{name}.pdf"
        if not path.exists():
            try:
                request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
                path.write_bytes(urllib.request.urlopen(request, timeout=90).read())
            except urllib.error.HTTPError:
                continue
        data = path.read_bytes()
        if data[:5] != b"%PDF-":
            continue
        text = "".join(page.get_text() for page in pymupdf.open(stream=data))
        if status == "draft" or re.search(rf"\b{YEAR}\b", text[:6000]):
            return data, status, url
    raise SystemExit(f"No {YEAR} version of {name} found")


def clean(data: bytes):
    """Drop the draft cover sheet, the XFA layer and any encryption."""
    import pymupdf

    document = pymupdf.open(stream=data)
    while "DRAFT—NOT FOR FILING" in document[0].get_text() and "coversheet" in document[0].get_text():
        document.delete_page(0)
    catalog = document.pdf_catalog()
    kind, value = document.xref_get_key(catalog, "AcroForm")
    if kind == "null":
        raise SystemExit("A form has no list of boxes")
    if kind == "xref":
        form = int(value.split()[0])
        document.xref_set_key(form, "XFA", "null")
        if document.xref_get_key(form, "Fields")[1] == "[]":
            relink(document, form)
    else:
        document.xref_set_key(catalog, "AcroForm/XFA", "null")
    return document


def relink(document, form: int) -> None:
    """One draft ships its boxes without the tree that lists them. Rebuild it from the page."""
    kids: dict[int, list[int]] = {}
    roots: list[int] = []
    for page in document:
        for widget in page.widgets():
            xref = widget.xref
            while True:
                kind, value = document.xref_get_key(xref, "Parent")
                family = kids.setdefault(int(value.split()[0]), []) if kind == "xref" else roots
                if xref in family:
                    break
                family.append(xref)
                if kind != "xref":
                    break
                xref = int(value.split()[0])
    for parent, children in kids.items():
        document.xref_set_key(parent, "Kids", f"[{' '.join(f'{xref} 0 R' for xref in children)}]")
    document.xref_set_key(form, "Fields", f"[{' '.join(f'{xref} 0 R' for xref in roots)}]")


def boxes(document):
    """Every field with the line number printed to its left, if there is one."""
    found = []
    for page in document:
        words = page.get_text("words")
        for widget in page.widgets():
            rect, middle = widget.rect, (widget.rect.y0 + widget.rect.y1) / 2
            line = [w for w in words if abs((w[1] + w[3]) / 2 - middle) < 5.2]
            left = sorted((w for w in line if w[2] <= rect.x0 + 3), key=lambda w: w[2])
            right = sorted((w for w in line if w[0] >= rect.x1 - 3), key=lambda w: w[0])
            opened = bool(left) and left[-1][4].endswith("(") and rect.x0 - left[-1][2] < 24
            if opened and len(left) > 1 and left[-1][4] == "(":
                left.pop()
            near = left[-1] if left and rect.x0 - left[-1][2] < 24 else None
            number = near[4].rstrip("(") if near and re.fullmatch(r"\d{1,2}[a-z]?\(?", near[4]) else ""
            found.append({
                "name": widget.field_name, "short": widget.field_name.split(".")[-1], "text": widget.field_type_string == "Text",
                "line": number, "width": round(rect.width), "x": rect.x0, "right": rect.x1,
                "row": middle, "page": page.number, "parentheses": opened and bool(right) and right[0][4].startswith(")"),
            })
    return found


def build(form: str, document) -> tuple[dict, list[str], list[str]]:
    fields = boxes(document)
    lookup: dict[str, list[dict]] = {}
    for field in fields:
        lookup.setdefault(field["short"], []).append(field)
    result, problems = {}, []
    for field in fields:
        # Amount boxes are at least 60 points wide. Small ones are dates, counts or PINs.
        if field["text"] and field["line"] and field["line"] not in result and field["width"] >= 60:
            result[field["line"]] = field["name"]
    in_parentheses = {f["name"] for f in fields if f["parentheses"]}
    for line, short in EXTRA[form].items():
        base, _, index = short.partition("#")
        base = base if base.endswith("]") else f"{base}[0]"
        matches = lookup.get(base, [])
        position = int(index or 0)
        if position >= len(matches):
            # Some forms number their fields without the leading zero.
            matches = lookup.get(re.sub(r"_0+(\d)", r"_\1", base), [])
        if position >= len(matches):
            problems.append(f"{line} -> {short}")
            continue
        result[line] = matches[position]["name"]
    closed = [line for line, name in result.items() if name in in_parentheses]
    return result, closed, problems + crooked(result, fields)


def crooked(result: dict[str, str], fields: list[dict]) -> list[str]:
    """Tables must line up: one column has one left or right edge, and rows go down the page.

    Schedule EIC lists children side by side, so its cells go across instead.
    """
    place = {field["name"]: field for field in fields}
    columns: dict[tuple, list[tuple]] = {}
    for line, name in result.items():
        cell = re.fullmatch(r"(p\d\.|\d+[a-z]?\.|dep\.|[A-Z]\.)?(\d+)\.([a-z_]+)", line)
        rate = re.fullmatch(r"(\d+)([a-z]?)\.([a-d])", line)
        month = re.fullmatch(r"(1[1-9]|2[0-3])([a-f])", line)
        if rate:
            columns.setdefault(("rate", rate[3]), []).append((int(rate[1]), rate[2], name))
        elif cell and cell[1] != "dep." and not (cell[1] or "").startswith("G"):
            columns.setdefault((cell[1], cell[3]), []).append((int(cell[2]), "", name))
        elif month and "23f" in result:
            columns.setdefault(("month", month[2]), []).append((int(month[1]), "", name))
    out = []
    for key, cells in columns.items():
        cells.sort()
        boxes_ = [place[name] for *_, name in cells]
        pairs = list(zip(boxes_, boxes_[1:]))
        spread = min(max(b[edge] for b in boxes_) - min(b[edge] for b in boxes_) for edge in ("x", "right"))
        down = spread < 3 and all((a["page"], a["row"]) < (b["page"], b["row"]) for a, b in pairs)
        across = all(a["row"] == b["row"] and a["x"] < b["x"] for a, b in pairs)
        if not down and not across:
            out.append(f"column {key} does not line up")
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--cache", type=Path, help="a folder that keeps the downloads for the next run")
    args = parser.parse_args()
    # Without --cache, every run asks the IRS again.
    fresh = tempfile.TemporaryDirectory()
    args.cache = args.cache or Path(fresh.name)
    args.cache.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    maps_path = OUT / "maps.json"
    old = json.loads(maps_path.read_text())["forms"] if maps_path.exists() else {}
    forms, changes, failed = {}, 0, False
    for form, title in FORMS.items():
        data, status, url = download(form, args.cache)
        digest = hashlib.sha256(data).hexdigest()
        before = old.get(form, {})
        if before.get("source_sha256") != digest:
            changes += 1
            print(f"{title}: {before.get('status', 'new')} -> {status}{'' if args.write else ' (run with --write)'}")
        document = clean(data)
        mapping, closed, problems = build(form, document)
        if problems:
            failed = True
            print(f"  {title} changed its layout. Boxes not found: {', '.join(problems)}")
        text = "".join(page.get_text() for page in document)
        created = re.search(r"Created (\d{1,2}/\d{1,2}/\d{2})", text)
        packed = document.tobytes(garbage=4, deflate=True, encryption=1, no_new_id=True)
        if args.write:
            (OUT / f"{form}.pdf").write_bytes(packed)
        forms[form] = {
            "title": title, "status": status, "created": created.group(1) if created else "", "url": url,
            "source_sha256": digest, "file_sha256": hashlib.sha256(packed).hexdigest(), "pages": len(document),
            "parentheses": closed, "fields": mapping,
        }
    if failed:
        raise SystemExit("Fix EXTRA in this script before using the new forms.")
    if args.write:
        maps_path.write_text(json.dumps({"tax_year": int(YEAR), "forms": forms}, indent=1) + "\n")
    drafts = [f["title"] for f in forms.values() if f["status"] == "draft"]
    print(f"{len(forms)} forms, {len(forms) - len(drafts)} final. Still drafts: {', '.join(drafts) or 'none'}. Changed: {changes}")
    return 0 if args.write or not changes else 1


if __name__ == "__main__":
    sys.exit(main())
