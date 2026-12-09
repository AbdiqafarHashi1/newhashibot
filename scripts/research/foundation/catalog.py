"""Expand the existing Markdown register, historical strategy inventories and linked studies into one JSON view."""
import json
import re
import subprocess

from data import RESEARCH, ROOT, read_json

FOUNDATION = RESEARCH / "commercial-foundation"


def registry_entries():
    entries, section, current = [], "", None
    for number, line in enumerate((RESEARCH / "EXPERIMENT-REGISTRY.md").read_text().splitlines(), 1):
        if line.startswith("#"):
            current = None
            section = line.lstrip("# ").strip()
            if line.startswith("### "):
                current = dict(title=section, line=number, evidence_and_decision=[])
                entries.append(current)
        elif line.startswith("|"):
            cells = [v.strip() for v in line.strip().strip("|").split("|")]
            if len(cells) == 4 and cells[0] not in {"ID", "Data", "Evidence", "Scope", "Inputs"} and not set(cells[0]) <= {"-",":"," "}:
                entries.append(dict(id=cells[0], line=number, section=section, hypothesis=cells[1],
                                    evidence_and_outcome=cells[2], decision_and_next=cells[3]))
        elif line.strip() and current is not None:
            current["evidence_and_decision"].append(line.strip())
    return entries


def build():
    reg = read_json(FOUNDATION / "registry.json")
    inventory = read_json(RESEARCH / "mission1-commercial-e-20261203/inventory.json")["rows"]
    dispositions = {r["strategy_id"]: r for r in read_json(RESEARCH / "mission1-20261202/strategy-dispositions.json")["strategies"]}
    edges = {r["strategy_id"]: r for r in read_json(RESEARCH / "edge-evidence-20261127/scorecard.json")["configurations"]}
    decisions = {r["id"]: r for r in inventory}
    catalogue = {r["strategy_id"]: r for r in read_json(RESEARCH / "personal-edge-20261127/catalogue-21.json")["rows"]}
    contracts = json.loads(subprocess.check_output(["node", "--import", "tsx", "scripts/research/foundation/strategy-contracts.mjs"],
                                                  cwd=ROOT, text=True))
    for suffix, name in {"micro-scalper":"micro", "momentum-scalper":"momentum", "range-scalper":"range_scalper",
                         "trend-scalper":"trend", "price-action-basket":"basket_strategy"}.items():
        contracts["gold.turbo-" + suffix] = dict(market="gold", runtime="local MT5 agent",
            family=suffix.replace("-", " "), evaluator=f"mt5-agent/gold_turbo/{name}.py",
            execution_contract="mt5-agent/gold_turbo/strategy_contracts.py", management="mt5-agent/gold_turbo/management.py")
    strategies = []
    for strategy in sorted(decisions.keys() | dispositions.keys() | edges.keys() | catalogue.keys()):
        item = decisions.get(strategy, {})
        entry = edges.get(strategy, {})
        verdict = item.get("decision") or dispositions.get(strategy, {}).get("decision", "")
        status = {"RETIRE":"retired", "RETIRE_FROM_CUSTOMER_OFFER":"retired", "BLOCKED":"blocked",
                  "EXPERIMENTAL":"experimental", "REPLACE_ENTRY_HYPOTHESIS":"experimental"}.get(verdict)
        if not status:
            status = "positive_development" if entry.get("net_r", 0) > 0 else "experimental"
        contract = contracts.get(strategy, {})
        name = strategy.partition(".")[2].removeprefix("native-").removeprefix("frontier-")
        family = item.get("family") or contract.get("family") or re.split(r"-(?=\d)", name)[0].replace("-", " ")
        strategies.append(dict(id=strategy, family=family,
                               status=status, strategy_contract=contract or None,
                               runtime_catalogued=contract.get("runtime_catalogued", item.get("runtime_catalogued")),
                               version=contract.get("version", item.get("version")),
                               assets=item.get("symbols", entry.get("symbols")), timeframes=item.get("timeframes", entry.get("timeframes")),
                               inventory=item or None, historical_disposition=dispositions.get(strategy),
                               historical_metrics=entry or None, placement_and_frequency=catalogue.get(strategy)))
    # Directory inventory uses filenames only. Reserved price/outcome files are never opened here.
    studies = {}
    for folder in sorted(RESEARCH.iterdir()):
        if not folder.is_dir() or folder == FOUNDATION:
            continue
        studies[folder.name] = {k: sorted(str(p.relative_to(ROOT)) for p in folder.glob(pattern) if p.is_file())
                                for k, pattern in [("notes","*.md"),("receipts","*.json*"),("tables","*.csv")]}
    return dict(**reg, strategies=strategies, registered_experiments=registry_entries(), historical_studies=studies)


if __name__ == "__main__":
    print(json.dumps(build(), indent=2))
