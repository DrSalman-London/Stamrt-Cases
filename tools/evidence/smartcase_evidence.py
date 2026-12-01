#!/usr/bin/env python3
"""
SmartCase evidence snapshot tool.

Fetches one World Bank indicator for one economy, preserves the raw response
with its retrieval date and SHA 256 checksum, and prints the evidence entry to
paste into a case file. Editors then check the licence, locator and
interpretation before sign off. Snapshots are never overwritten.

    python3 smartcase_evidence.py worldbank NGA FX.OWN.TOTL.ZS --out snapshots/

Standard library only.
"""
import argparse, datetime, hashlib, json, pathlib, sys, urllib.request

WB = "https://api.worldbank.org/v2/country/{c}/indicator/{i}?format=json&per_page=100"


def fetch(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "smartcase-evidence/1.0"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read()


def worldbank(country: str, indicator: str, out: pathlib.Path) -> dict:
    url = WB.format(c=country, i=indicator)
    raw = fetch(url)
    digest = hashlib.sha256(raw).hexdigest()
    today = datetime.date.today().isoformat()
    out.mkdir(parents=True, exist_ok=True)
    path = out / f"worldbank_{country}_{indicator}_{today}_{digest[:12]}.json"
    if not path.exists():
        path.write_bytes(raw)
    meta, rows = json.loads(raw)
    rows = [r for r in (rows or []) if r.get("value") is not None]
    if not rows:
        sys.exit("No observations returned. Never substitute zero for a missing value.")
    latest = max(rows, key=lambda r: r["date"])
    return {
        "claim_id": "E?",
        "statement": f"{latest['indicator']['value']}, {latest['country']['value']}: {latest['value']} ({latest['date']}).",
        "label": "published_observation",
        "source": "World Bank, World Development Indicators / Data API",
        "locator": f"{indicator}, {country}, {latest['date']}",
        "url": url,
        "reference_period": latest["date"],
        "retrieval_date": today,
        "licence": "CC BY 4.0 (World Bank terms; check dataset exceptions)",
        "_snapshot": str(path),
        "_sha256": digest,
    }


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="source", required=True)
    wb = sub.add_parser("worldbank")
    wb.add_argument("country")
    wb.add_argument("indicator")
    wb.add_argument("--out", default="snapshots")
    a = ap.parse_args()
    print(json.dumps(worldbank(a.country, a.indicator, pathlib.Path(a.out)), indent=2))
