"""What the three comparisons share: the version of the model, TaxVault's answers, and a report that
says for every output how many returns were made, compared, left out and different.
"""

from __future__ import annotations

import argparse
import collections
import importlib.metadata
import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RUNNER = ROOT / "target" / "debug" / "examples" / "evaluate"
VERSIONS = ROOT / "validation" / "requirements.txt"


def arguments(about: str, count: int, seed: int) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=about, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--count", type=int, default=count)
    parser.add_argument("--seed", type=int, default=seed)
    parser.add_argument("--show", type=int, default=6, help="how many differences to print for each output")
    parser.add_argument("--save", type=Path, help="keep every return with both results, one JSON object on each line")
    return parser.parse_args()


def pinned(package: str) -> str:
    """Name and version of the model. Stops when it is not the version that the results in docs/validation.md come from."""
    wanted = dict(line.split("==") for line in VERSIONS.read_text().split())[package]
    try:
        found = importlib.metadata.version(package)
    except importlib.metadata.PackageNotFoundError:
        found = "missing"
    if found != wanted:
        raise SystemExit(f"{package} is {found}, and validation/requirements.txt names {wanted}. Install that one, or change the file and correct docs/validation.md.")
    return f"{package} {found}"


def evaluate(facts: list[dict]) -> list[dict]:
    """TaxVault's answer to each return."""
    lines = "\n".join(json.dumps(entry) for entry in facts)
    done = subprocess.run([str(RUNNER)], input=lines, capture_output=True, text=True, check=True)
    answers = [json.loads(line) for line in done.stdout.splitlines()]
    for answer in answers:
        if "error" in answer:
            raise SystemExit(answer["error"])
    return answers


class Report:
    """`limits` has the largest difference that counts as equal, for each output."""

    def __init__(self, limits: dict[str, float]):
        self.limits = limits
        self.made = 0
        self.stops: dict[int, list[str]] = {}
        self.compared: dict[str, dict[int, tuple[float, float]]] = {name: {} for name in limits}
        self.left_out: dict[str, dict[int, str]] = {name: {} for name in limits}
        self.other_deduction: list[int] = []

    def finished(self, answer: dict) -> bool:
        """Counts a return. False when TaxVault stops on it or misses an answer, so that nothing is compared."""
        index, self.made = self.made, self.made + 1
        codes = [issue["code"] for issue in answer["issues"] if issue["level"] in ("unsupported", "fix")]
        if codes:
            self.stops[index] = codes
            for reasons in self.left_out.values():
                reasons[index] = "stopped by TaxVault"
        return not codes

    def compare(self, name: str, index: int, ours: float, theirs: float) -> None:
        self.compared[name][index] = (float(ours), float(theirs))

    def leave_out(self, name: str, index: int, why: str) -> None:
        self.left_out[name][index] = why

    def differs(self, name: str, index: int) -> bool:
        ours, theirs = self.compared[name][index]
        return abs(ours - theirs) > self.limits[name]

    def text(self, model: str, show: int, final: str, about=lambda index: "") -> str:
        """`final` is the output that shows whether two different deductions lead to the same tax."""
        why = collections.Counter(code for codes in self.stops.values() for code in codes)
        out = [f"{model}: {self.made} returns made, {self.made - len(self.stops)} finished by TaxVault, {len(self.stops)} stopped on purpose {dict(why)}"]
        if self.other_deduction:
            known = [index for index in self.other_deduction if index in self.compared[final]]
            equal = sum(not self.differs(final, index) for index in known)
            out.append(f"{len(self.other_deduction)} returns use another deduction than the model. {final}: {equal} equal, {len(known) - equal} different, {len(self.other_deduction) - len(known)} not compared")
        for name, limit in self.limits.items():
            pairs = self.compared[name]
            assert len(pairs) + len(self.left_out[name]) == self.made, f"{name} says nothing about some returns"
            wrong = [index for index in pairs if self.differs(name, index)]
            largest = max((gap for gap in (abs(ours - theirs) for ours, theirs in pairs.values()) if gap <= limit), default=0)
            out.append(f"{name}: {len(pairs)} of {self.made} compared, {len(pairs) - len(wrong)} within {limit}, {len(wrong)} different, largest accepted gap {largest:.2f}")
            out += [f"      left out: {count} {reason}" for reason, count in collections.Counter(self.left_out[name].values()).most_common()]
            for index in sorted(wrong, key=lambda index: -abs(pairs[index][0] - pairs[index][1]))[:show]:
                ours, theirs = pairs[index]
                out.append(f"      return {index}: TaxVault {ours:,.2f}  model {theirs:,.2f}  gap {ours - theirs:,.2f}  {about(index)}".rstrip())
        return "\n".join(out)

    def save(self, path: Path, facts: list[dict]) -> None:
        with path.open("w") as file:
            for index, entry in enumerate(facts):
                outputs = {
                    name: {"taxvault": pairs[index][0], "model": pairs[index][1]} if index in pairs else {"left_out": self.left_out[name].get(index)}
                    for name, pairs in self.compared.items()
                }
                file.write(json.dumps({"return": index, "stops": self.stops.get(index, []), "outputs": outputs, "facts": entry}) + "\n")

    def result(self) -> int:
        """1 if any output differs, as the exit code."""
        return int(any(self.differs(name, index) for name, pairs in self.compared.items() for index in pairs))


def finish(report: Report, args: argparse.Namespace, model: str, facts: list[dict], final: str) -> int:
    print(report.text(model, args.show, final, lambda index: facts[index]["filing"]["status"]))
    if args.save:
        report.save(args.save, facts)
        print(f"Every return and both results are in {args.save}")
    return report.result()
