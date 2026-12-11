"""Recover only public, pre-auction schedule fields and validate original Treasury announcements."""
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
import hashlib
import json
from pathlib import Path
import re
import subprocess
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

from market import PERIODS
from quotes import CACHE, atomic_json, claim_usage, month_bounds
from session_study import REPORT

API = "https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/od/auctions_query"
ARCHIVE = "https://www.treasurydirect.gov/instit/annceresult/press/preanre"
FIELDS = ("cusip", "security_type", "announcemt_date", "auction_date", "closing_time_comp", "pdf_filenm_announcemt")
ET = ZoneInfo("America/New_York")


def download(url):
    with urlopen(Request(url, headers={"User-Agent": "HashiBot research schedule verification"}), timeout=30) as r:
        return r.read()


def field(text, name):
    found = re.search(r"^\s*" + name + r"\s{2,}([^\n]+)$", text, flags=re.M | re.I)
    return found.group(1).strip() if found else ""


def validate(row, pdf_text):
    announced = date.fromisoformat(row["announcemt_date"])
    auction = date.fromisoformat(row["auction_date"])
    deadline = datetime.strptime(row["closing_time_comp"].strip(), "%I:%M %p").time()
    declared = field(pdf_text, "Competitive Closing Time").replace(".", "").upper()
    if (announced >= auction or row["cusip"] not in pdf_text or
            not re.search(r'\b' + announced.strftime("%B") + r'\s+0?' + str(announced.day) + ', ' + str(announced.year) + r'\b', pdf_text) or
            datetime.strptime(field(pdf_text, "Auction Date"), "%B %d, %Y").date() != auction or
            not declared.endswith(" ET") or datetime.strptime(declared[:-3], "%I:%M %p").time() != deadline):
        raise ValueError("conflicting_announcement")
    return int(datetime.combine(auction, deadline, ET).timestamp()) // 60


def schedule(period):
    if period not in ("discovery", "transfer"):
        raise ValueError("Undeclared acquisition")
    months = PERIODS[period][0]
    start, end = month_bounds(months[0])[0][:10], month_bounds(months[-1])[1][:10]
    claim_usage(CACHE, "all", *[month_bounds(months[0])[0], month_bounds(months[-1])[1]], "development", "Mission-C")
    params = {"fields": ",".join(FIELDS), "filter": f"auction_date:gte:{start},auction_date:lt:{end}",
              "page[size]": 500, "sort": "auction_date,cusip"}
    url = API + "?" + urlencode(params)
    out = REPORT / f"treasury-{period}-inputs.json"
    old = json.loads(out.read_text()) if out.exists() else {}
    directory = CACHE / "treasury"
    directory.mkdir(parents=True, exist_ok=True)
    schedule_file = directory / f"{period}-schedule.json"
    raw = schedule_file.read_bytes() if schedule_file.exists() else download(url)
    response = json.loads(raw)
    rows = response["data"]
    if not rows or int(response["meta"]["total-count"]) != len(rows) or any(
            set(r) != set(FIELDS) or not start <= r["auction_date"] < end for r in rows):
        raise ValueError("Partial or out-of-bounds auction schedule")
    record_hash = hashlib.sha256(json.dumps(rows, separators=(",", ":"), sort_keys=True).encode()).hexdigest()
    if old and old["schedule_rows_sha256"] != record_hash:
        raise ValueError("Treasury schedule changed")
    schedule_file.write_bytes(raw)
    old_pdf = {r["filename"]: r["sha256"] for r in old.get("announcements", []) if "sha256" in r}

    def verify(row):
        name = row["pdf_filenm_announcemt"]
        evidence = dict(filename=name, **row)
        if not re.fullmatch(r"A_\d{8}_\d+\.pdf", name):
            return dict(evidence, disposition="unrecognized_announcement_filename")
        year = name[2:6]
        pdf_url = f"{ARCHIVE}/{year}/{name}"
        file = directory / name
        try:
            blob = file.read_bytes() if file.exists() else download(pdf_url)
        except HTTPError as exc:
            if name in old_pdf or exc.code not in (404, 410):
                raise
            return dict(evidence, url=pdf_url, disposition=f"source_http_{exc.code}")
        digest = hashlib.sha256(blob).hexdigest()
        if name in old_pdf and old_pdf[name] != digest:
            raise ValueError("Treasury PDF changed: " + name)
        if not blob.startswith(b"%PDF"):
            raise ValueError("Invalid Treasury PDF: " + name)
        file.write_bytes(blob)
        pdf_text = subprocess.check_output(["pdftotext", "-layout", "-", "-"], input=blob).decode()
        evidence.update(url=pdf_url, sha256=digest)
        try:
            return dict(evidence, minute=validate(row, pdf_text), disposition="verified")
        except ValueError:
            return dict(evidence, disposition="conflicting_announcement")

    with ThreadPoolExecutor(max_workers=4) as pool:
        announcements = list(pool.map(verify, rows))
    result = dict(url=url, development_dates=[start, end], schedule_rows_sha256=record_hash, announcements=announcements)
    if old and old != result:
        raise ValueError("Announcement verification differs from the pinned receipt")
    atomic_json(out, result)
    return result


if __name__ == "__main__":
    import sys
    from collections import Counter
    result = schedule(sys.argv[1])
    print(Counter(a["disposition"] for a in result["announcements"]))
