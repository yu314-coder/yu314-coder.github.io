#!/usr/bin/env python3
"""Add impressions and product page views to the App Store snapshots.

These do NOT come from the sales endpoint that refresh_appstore_stats.py uses.
Units live in /v1/salesReports; impressions and page views live in the newer
Analytics Reports API, which works completely differently:

    POST /v1/analyticsReportRequests        (once per app — a subscription)
    GET  /v1/analyticsReportRequests/{id}/reports?filter[category]=...
    GET  /v1/analyticsReports/{id}/instances?filter[granularity]=DAILY
    GET  /v1/analyticsReportInstances/{id}/segments
    GET  <segment url>                      (signed; gzip or zip of a TSV)

Two consequences worth knowing before wondering why this looks idle:

  * The report request is a SUBSCRIPTION, not a query. Apple states the first
    report lands roughly 24–48 hours after an ONGOING request is created. Until
    then this script correctly finds nothing and leaves the snapshots alone.
  * A day's data is considered complete two days after that date, so the tail
    of the series moves for a couple of days before settling.

Because the exact enum values and column headings are not something to guess
at, this script DISCOVERS them: it logs the report names, granularities and
column headers it actually sees, and matches columns by meaning rather than by
a hardcoded index. The first real run tells us what Apple returns; the log is
the reference.

Reuses the same four secrets as refresh_appstore_stats.py. Graceful no-op
without them.
"""
import datetime as dt
import gzip
import io
import json
import os
import pathlib
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile

HERE = pathlib.Path(__file__).resolve().parents[1]
OUT = HERE / "assets/appstore-tracker/data"
BASE = "https://api.appstoreconnect.apple.com/v1"

# Same six apps the sales script tracks.
APPS = {
    "6764472686": "ManimStudio",
    "6764759636": "EigenDenoise",
    "6792298083": "SidecarBridge",
    "6764729098": "GPS-location-app",
    "6764759491": "WhisperKit",
    "6782149582": "Bootbox",
    "6806630544": "Blender Local",
    "6818002243": "Speed-Camera",
    "6840481215": "TyphoonCast",
}

# Apple's category for discovery/engagement (impressions, page views, taps).
CATEGORY = "APP_STORE_ENGAGEMENT"

# The COMMERCE category carries "App Downloads", the only place Apple publishes
# the download breakdown explicitly: total, first-time and redownloads as
# separate columns. The sales endpoint gives Units, which IS first-time
# downloads, but never names the other two — so "total downloads minus
# redownloads" can be shown as Apple's own arithmetic rather than asserted.
DOWNLOAD_CATEGORY = "COMMERCE"


def log(m):
    print(m, flush=True)


def creds():
    need = ("APPSTORE_ISSUER_ID", "APPSTORE_KEY_ID",
            "APPSTORE_PRIVATE_KEY", "APPSTORE_VENDOR_NUMBER")
    got = {k: (os.environ.get(k) or "").strip() for k in need}
    missing = [k for k, v in got.items() if not v]
    if missing:
        log("not configured yet; missing " + ", ".join(missing))
        return None
    return got


def token(issuer_id, key_id, private_key):
    import jwt
    now = int(time.time())
    return jwt.encode(
        {"iss": issuer_id, "iat": now, "exp": now + 15 * 60,
         "aud": "appstoreconnect-v1"},
        private_key, algorithm="ES256",
        headers={"kid": key_id, "typ": "JWT"},
    )


def api(path_or_url, bearer, method="GET", body=None):
    """One API call. A read that Apple answers with a 5xx, or does not answer in
    time, is asked again (after 5, 20 and 45 seconds): on 9 Dec 2026 every app's
    report listing failed that way in one run and the page kept the day before."""
    waits = [5, 20, 45] if method == "GET" else []
    for i in range(len(waits) + 1):
        try:
            return _api_once(path_or_url, bearer, method, body)
        except (RuntimeError, TimeoutError, urllib.error.URLError) as e:
            server = not isinstance(e, RuntimeError) or str(e).startswith("HTTP 5")
            if i == len(waits) or not server:
                raise
            print("    %s: asking again in %d s" % (str(e)[:60], waits[i]))
            time.sleep(waits[i])


def _api_once(path_or_url, bearer, method="GET", body=None):
    url = path_or_url if path_or_url.startswith("http") else BASE + path_or_url
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={
        "Authorization": "Bearer " + bearer,
        "Content-Type": "application/json",
    })
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            raw = r.read()
        return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        detail = ""
        try:
            detail = json.loads(e.read()).get("errors", [{}])[0].get("detail", "")
        except Exception:                                     # noqa: BLE001
            pass
        if e.code == 403:
            raise SystemExit(
                "403 from the Analytics API. The key needs Admin or "
                "Access to Reports. " + detail)
        if e.code == 409:
            return {"_conflict": True, "detail": detail}
        raise RuntimeError(f"HTTP {e.code} on {url}: {detail}") from None


def ensure_request(app_id, bearer, access="ONGOING"):
    """Return a report-request id for one app, creating it if absent.

    Creating one is a subscription, not a query. Two kinds matter here:

      ONGOING            — Apple generates daily reports from now on. It gives
                           nothing for the past, so on its own the impression
                           series would start today and sit permanently shorter
                           than the 120-day download series beside it.
      ONE_TIME_SNAPSHOT  — historical data, which is what actually lets the two
                           series line up.

    So we ask for both and read whichever has instances. Idempotent: an
    existing request is reused, and Apple answers a duplicate create with 409.
    """
    def existing():
        """(id_or_None, lookup_succeeded). The second value matters: a failed
        lookup looks exactly like 'no request exists', and acting on that would
        create a duplicate subscription. At an hourly cadence a transient blip
        is a matter of when, not if, so never create on anything but a clean
        answer."""
        got = api(f"/apps/{app_id}/analyticsReportRequests"
                  f"?filter[accessType]={access}&limit=50", bearer)
        if "_error" in got:
            return None, False
        for item in got.get("data", []):
            if not item.get("attributes", {}).get("stoppedDueToInactivity"):
                return item["id"], True
        return None, True

    found, ok = existing()
    if found:
        return found, False
    if not ok:
        log(f"    could not list {access} requests — not creating one blind")
        return None, False
    made = api("/analyticsReportRequests", bearer, method="POST", body={
        "data": {"type": "analyticsReportRequests",
                 "attributes": {"accessType": access},
                 "relationships": {"app": {"data": {"type": "apps", "id": app_id}}}}
    })
    if made.get("_conflict"):
        again, _ = existing()
        return again, False
    return made.get("data", {}).get("id"), True


def read_segment(url):
    """Download one segment and return its rows as dicts.

    Apple has shipped these as gzip and as zip depending on the report, so
    sniff rather than assume.
    """
    with urllib.request.urlopen(url, timeout=120) as r:
        raw = r.read()
    text = None
    if raw[:2] == b"\x1f\x8b":
        text = gzip.GzipFile(fileobj=io.BytesIO(raw)).read().decode("utf-8", "replace")
    elif raw[:2] == b"PK":
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            name = z.namelist()[0]
            text = z.read(name).decode("utf-8", "replace")
    else:
        text = raw.decode("utf-8", "replace")
    lines = [l for l in text.splitlines() if l.strip()]
    if not lines:
        return [], []
    sep = "\t" if "\t" in lines[0] else ","
    head = [h.strip() for h in lines[0].split(sep)]
    return head, [dict(zip(head, l.split(sep))) for l in lines[1:]]


def pick(head, *wants):
    """First column whose name contains all the given words (case-insensitive)."""
    for h in head:
        low = h.lower()
        if all(w in low for w in wants):
            return h
    return None


def harvest(app_id, bearer):
    """Per-day engagement for one app.

    Returns ({date: {impressions, page_views}}, {country_code: impressions}),
    or ({}, {}) when Apple has not generated anything yet. The engagement
    report carries a Territory column, same as the sales report carries a
    Country Code, so impressions get a country split for free too.
    """
    # Read BOTH request kinds and merge, exactly as the downloads breakdown
    # does. This used to break on ONE_TIME_SNAPSHOT, which is a frozen
    # historical snapshot — it never advances, so impressions and page views
    # sat at the same value forever while downloads moved underneath them.
    # ManimStudio reported 2,511 impressions on every run for days.
    instances = []
    offered = []
    for access in ("ONE_TIME_SNAPSHOT", "ONGOING"):
        rid, created = ensure_request(app_id, bearer, access)
        if created:
            log(f"    created a {access} report request — Apple takes about "
                f"24-48h to generate the first one")
            continue
        if not rid:
            continue
        reports = api(f"/analyticsReportRequests/{rid}/reports"
                      f"?filter[category]={CATEGORY}&limit=200", bearer)
        rows = reports.get("data", [])
        if not offered:
            offered = [r.get("attributes", {}).get("name", "?") for r in rows]
        target = None
        for r in rows:
            n = (r.get("attributes", {}).get("name") or "").lower()
            if "discovery and engagement" in n:
                target = r
                break
        if target is None:
            for r in rows:
                n = (r.get("attributes", {}).get("name") or "").lower()
                if "engagement" in n or "discovery" in n:
                    target = r
                    break
        if target is None:
            continue
        inst = api(f"/analyticsReports/{target['id']}/instances"
                   "?filter[granularity]=DAILY&limit=200", bearer)
        instances.extend(inst.get("data", []))

    if offered:
        log(f"    reports offered: {', '.join(offered)}")
    if not instances:
        log(f"    no {CATEGORY} daily instances yet")
        return {}, {}
    log(f"    {len(instances)} daily instance(s)")

    per_day, per_country, eng_staging = {}, {}, {}
    for i in instances:
        day = i.get("attributes", {}).get("processingDate")
        segs = api(f"/analyticsReportInstances/{i['id']}/segments", bearer)
        for sgm in segs.get("data", []):
            url = sgm.get("attributes", {}).get("url")
            if not url:
                continue
            head, rows = read_segment(url)
            if not rows:
                continue
            c_date = pick(head, "date") or "Date"
            c_event = pick(head, "event")
            c_count = pick(head, "count") or pick(head, "counts")
            c_terr = pick(head, "territory") or pick(head, "country")
            if not (c_event and c_count):
                log(f"    columns seen: {head}")
                log("    could not find an event/count column — skipping segment")
                continue
            for row in rows:
                d = (row.get(c_date) or day or "")[:10]
                if not d:
                    continue
                ev = (row.get(c_event) or "").strip().lower()
                try:
                    n = int(float(row.get(c_count) or 0))
                except ValueError:
                    continue
                # Keyed by (date, instance) first. Now that both request kinds
                # are read, the same date can arrive twice — and this branch
                # ADDS, so an overlapping day would be counted double.
                slot = eng_staging.setdefault((d, i["id"]),
                                               {"impressions": 0, "page_views": 0, "cc": {}})
                # Apple splits impressions into unique/total and page views by
                # page type; sum the families rather than pinning exact strings.
                if "impression" in ev:
                    slot["impressions"] += n
                    if c_terr:
                        cc = (row.get(c_terr) or "").strip().upper()
                        if cc:
                            # Per-day too, or an overlapping date would inflate
                            # the country split the same way it would the total.
                            slot["cc"][cc] = slot["cc"].get(cc, 0) + n
                elif "page view" in ev or "page_view" in ev:
                    slot["page_views"] += n
    # Collapse (date, instance) -> date, keeping the fuller reading for a day
    # rather than summing two reports of the same day together.
    best = {}
    for (d, _inst), vals in eng_staging.items():
        cur = best.get(d)
        if cur is None or (vals["impressions"] + vals["page_views"]) > (cur["impressions"] + cur["page_views"]):
            best[d] = vals
    for d, vals in best.items():
        per_day[d] = {"impressions": vals["impressions"], "page_views": vals["page_views"]}
        for cc, nn in vals["cc"].items():
            per_country[cc] = per_country.get(cc, 0) + nn
    return per_day, per_country


def download_breakdown(app_id, bearer):
    """Total / first-time / redownloads per day, from the App Downloads report.

    Returns {} until Apple has generated it. Columns are matched by meaning,
    and the headers actually seen are logged, since guessing at them is what
    makes this kind of code rot.
    """
    # Read BOTH request kinds and merge. The snapshot carries the app's whole
    # history but stops at the day it was generated; the ongoing one carries
    # only the last day or two but keeps advancing. Using either alone gives a
    # figure that is stale or truncated — EigenDenoise's snapshot ends three
    # weeks before its sales data does.
    instances = []
    for access in ("ONE_TIME_SNAPSHOT", "ONGOING"):
        rid, created = ensure_request(app_id, bearer, access)
        if not rid or created:
            continue
        reports = api(f"/analyticsReportRequests/{rid}/reports"
                      f"?filter[category]={DOWNLOAD_CATEGORY}&limit=200", bearer)
        for r in reports.get("data", []):
            n = (r.get("attributes", {}).get("name") or "").lower()
            if "app downloads" in n and "standard" in n:
                inst = api(f"/analyticsReports/{r['id']}/instances"
                           "?filter[granularity]=DAILY&limit=200", bearer)
                instances.extend(inst.get("data", []))
                break
    if not instances:
        log("    App Downloads report not generated yet")
        return {}

    per_day, staging = {}, {}
    seen_types = set()
    logged_head = False
    for i in instances:
        day = i.get("attributes", {}).get("processingDate")
        segs = api(f"/analyticsReportInstances/{i['id']}/segments", bearer)
        for sgm in segs.get("data", []):
            url = sgm.get("attributes", {}).get("url")
            if not url:
                continue
            head, rows = read_segment(url)
            if not rows:
                continue
            if not logged_head:
                log(f"    App Downloads columns: {head}")
                logged_head = True
            c_date = pick(head, "date") or "Date"
            # Apple does not give total / first-time / redownload as columns.
            # There is ONE "Counts" column and a "Download Type" dimension, so
            # the split is a row filter, not a column lookup — which is why the
            # first version of this wrote nothing at all.
            c_type = pick(head, "download", "type") or pick(head, "type")
            c_count = pick(head, "count") or "Counts"
            if not c_type:
                log(f"    no Download Type column in {head} — skipping")
                continue
            for row in rows:
                d = (row.get(c_date) or day or "")[:10]
                if not d:
                    continue
                try:
                    n = int(float(row.get(c_count) or 0))
                except ValueError:
                    continue
                kind = (row.get(c_type) or "").strip()
                seen_types.add(kind)
                # Both requests can report the same date. Keyed by (date,
                # instance) first so a day seen twice replaces rather than
                # doubles — the mistake that would silently double a total.
                slot = staging.setdefault((d, i["id"]), {})
                # Apple's observed Download Type values are:
                #   First-time download, Redownload, Restore,
                #   Auto-update, Manual update
                #
                # Only the first three are installs. The two update kinds are
                # existing users receiving a new build — for any app with a
                # userbase they dwarf the install counts, so summing everything
                # into one "downloads" figure would be badly wrong. Matching on
                # the word "auto" alone also caught Auto-update, which is how
                # an update nearly ended up filed as a repeat install.
                low = kind.lower()
                if "update" in low:
                    bucket = "updates"          # not an install at all
                elif "first" in low:
                    bucket = "first_time"       # a new person
                elif "redownload" in low or "re-download" in low:
                    bucket = "redownloads"      # same person, again
                elif "restore" in low:
                    bucket = "restores"         # same person, from a backup
                else:
                    bucket = "other"
                slot[bucket] = slot.get(bucket, 0) + n
                if bucket != "updates":
                    slot["installs"] = slot.get("installs", 0) + n
    # Collapse (date, instance) -> date, keeping the richest reading for a day
    # rather than summing two reports of the same day together.
    for (d, _inst), vals in staging.items():
        cur = per_day.get(d)
        if cur is None or sum(vals.values()) > sum(cur.values()):
            per_day[d] = vals
    # Apple omits a row entirely for a day with no activity, so the result has
    # holes rather than zeros. A chart plotting only the days that exist spaces
    # them evenly and draws six dates spread over a hundred days as six
    # adjacent bars — a time axis that lies. Inside the reported window a
    # missing day is a real zero, so say so.
    BUCKETS = ("first_time", "redownloads", "restores", "updates", "installs")
    if per_day:
        lo, hi = min(per_day), max(per_day)
        d0 = dt.date.fromisoformat(lo)
        d1 = dt.date.fromisoformat(hi)
        filled = 0
        while d0 <= d1:
            iso = d0.isoformat()
            if iso not in per_day:
                per_day[iso] = {}
                filled += 1
            d0 += dt.timedelta(days=1)
        # Every day carries every bucket, explicitly zero where it did not
        # occur. A day with only updates otherwise has no first_time key at
        # all, and the page filters rows on that key — so update-only days
        # vanished from the chart exactly like the omitted ones did.
        for vals in per_day.values():
            for b in BUCKETS:
                vals.setdefault(b, 0)
        if filled:
            log(f"    filled {filled} day(s) Apple omitted as zero")
    if seen_types:
        log(f"    download types seen: {', '.join(sorted(seen_types))}")
    return per_day


USAGE_CATEGORY = "APP_USAGE"


def usage(app_id, bearer):
    """Active devices and sessions, from the App Sessions report.

    Returns ({date: {"active_devices", "sessions", "by_device": {type: n}}},
             {"YYYY-MM": active devices in that calendar month}).

    What the numbers are (Apple's report documentation, read 2026-12-10):
      * only people who agreed to share usage data with developers, and only
        when at least five of them had events, so these run far below downloads;
      * "Unique Devices" is given per row (app version x device x OS version x
        source x page x download date x territory). Rows are summed here, so a
        device that falls in two rows on one day (say it updated the app that
        day) is counted twice. The page says "about".
      * Apple gives no rolling 30-day figure. The MONTHLY instance is the
        calendar month, published on the fifth of the next one.
    """
    daily, monthly = [], []
    offered = []
    for access in ("ONE_TIME_SNAPSHOT", "ONGOING"):
        rid, created = ensure_request(app_id, bearer, access)
        if not rid or created:
            continue
        reports = api(f"/analyticsReportRequests/{rid}/reports"
                      f"?filter[category]={USAGE_CATEGORY}&limit=200", bearer)
        rows = reports.get("data", [])
        if not offered:
            offered = [r.get("attributes", {}).get("name", "?") for r in rows]
        for r in rows:
            n = (r.get("attributes", {}).get("name") or "").lower()
            if "app sessions" in n and "standard" in n:
                for gran, bag in (("DAILY", daily), ("MONTHLY", monthly)):
                    inst = api(f"/analyticsReports/{r['id']}/instances"
                               f"?filter[granularity]={gran}&limit=200", bearer)
                    bag.extend(inst.get("data", []))
                break
    if offered:
        log(f"    usage reports offered: {', '.join(offered)}")
    if not daily and not monthly:
        log("    App Sessions report not generated yet")
        return {}, {}
    log(f"    App Sessions: {len(daily)} daily and {len(monthly)} monthly instance(s)")

    def read(instances):
        """{(date, instance id): {"active_devices", "sessions", "by_device"}}"""
        staging, logged = {}, False
        for i in instances:
            day = i.get("attributes", {}).get("processingDate")
            segs = api(f"/analyticsReportInstances/{i['id']}/segments", bearer)
            for sgm in segs.get("data", []):
                url = sgm.get("attributes", {}).get("url")
                if not url:
                    continue
                head, rows = read_segment(url)
                if not rows:
                    continue
                if not logged:
                    log(f"    App Sessions columns: {head}")
                    logged = True
                c_date = pick(head, "date") or "Date"
                c_dev = pick(head, "unique", "devices")
                c_ses = "Sessions" if "Sessions" in head else pick(head, "sessions")
                c_kind = "Device" if "Device" in head else None
                if not c_dev:
                    log(f"    no Unique Devices column in {head} — skipping")
                    continue
                for row in rows:
                    # The first column is the event date; "App Download Date" is another.
                    d = (row.get("Date") or row.get(c_date) or day or "")[:10]
                    if not d:
                        continue
                    try:
                        n = int(float(row.get(c_dev) or 0))
                        ses = int(float(row.get(c_ses) or 0)) if c_ses else 0
                    except ValueError:
                        continue
                    slot = staging.setdefault((d, i["id"]),
                                              {"active_devices": 0, "sessions": 0, "by_device": {}})
                    slot["active_devices"] += n
                    slot["sessions"] += ses
                    if c_kind:
                        k = (row.get(c_kind) or "").strip() or "Unknown"
                        slot["by_device"][k] = slot["by_device"].get(k, 0) + n
        best = {}
        for (d, _inst), vals in staging.items():
            cur = best.get(d)
            if cur is None or vals["active_devices"] > cur["active_devices"]:
                best[d] = vals
        return best

    per_day = read(daily)
    per_month = {d[:7]: v["active_devices"] for d, v in read(monthly).items()}
    if per_day:
        log(f"    active devices: {len(per_day)} day(s), {min(per_day)} to {max(per_day)}, "
            f"latest {per_day[max(per_day)]['active_devices']}")
    if per_month:
        log("    active devices by month: " +
            ", ".join(f"{m} {n}" for m, n in sorted(per_month.items())))
    return per_day, per_month


# Download kinds kept per day: first-time downloads AND what was left out of them,
# so the page can say so instead of implying Units is the whole story.
DL_KINDS = ("installs", "first_time", "redownloads", "restores", "updates", "other")


def rollup(payload):
    """Recompute every engagement total from the per-day rows on disk.

    Totals used to be summed from just the days Apple returned on this run, so a
    run that only got the last 36 days wrote 36-day totals over a 117-day history
    -- ManimStudio's first-time downloads fell from 650 to 292 and its impressions
    from 4,236 to 1,935 in one night. Summing the stored rows makes every total
    agree with the rows the page draws, whatever span Apple sent today.
    """
    rows = payload.get("rows", [])
    eng = [r for r in rows if r.get("impressions") is not None]
    if eng:
        payload["impressions"] = sum(r["impressions"] for r in eng)
        payload["page_views"] = sum(r.get("page_views") or 0 for r in eng)
    dl_rows = [r for r in rows if r.get("dl_first_time") is not None]
    if dl_rows:
        # The analytics report covers a different, shorter span than the sales
        # history, and the two do not line up day for day (different day
        # boundaries). Record the span so the page can label these figures
        # instead of implying they are subtractable from a year-long total.
        payload["downloads_report_days"] = len(dl_rows)
        payload["downloads_report_window"] = dl_rows[0]["date"] + " to " + dl_rows[-1]["date"]
        for key in DL_KINDS:
            tot = sum(r.get("dl_" + key) or 0 for r in dl_rows)
            if tot:
                payload["downloads_" + key] = tot
    return payload


def main():
    c = creds()
    if not c:
        return 0
    if not OUT.exists():
        log("no sales snapshots yet — run refresh_appstore_stats.py first")
        return 0

    bearer = token(c["APPSTORE_ISSUER_ID"], c["APPSTORE_KEY_ID"],
                   c["APPSTORE_PRIVATE_KEY"])
    touched = 0
    for app_id, name in APPS.items():
        log(f"  {name}:")
        try:
            per_day, per_country = harvest(app_id, bearer)
        except SystemExit:
            raise
        except Exception as exc:                              # noqa: BLE001
            log(f"    {type(exc).__name__}: {exc} — leaving this app's snapshot alone")
            continue
        try:
            dl = download_breakdown(app_id, bearer)
        except Exception as exc:                              # noqa: BLE001
            log(f"    downloads breakdown: {type(exc).__name__}: {exc}")
            dl = {}

        try:
            use_day, use_month = usage(app_id, bearer)
        except Exception as exc:                              # noqa: BLE001
            log(f"    active devices: {type(exc).__name__}: {exc}")
            use_day, use_month = {}, {}

        if not per_day and not dl and not use_day and not use_month:
            continue

        path = OUT / f"{app_id}.json"
        if not path.exists():
            continue
        payload = json.loads(path.read_text())
        by_date = {r["date"]: r for r in payload.get("rows", [])}
        # OVERLAY, never replace. Apple returns whatever span its report instances
        # happen to hold that day -- the full-history snapshot when it is there,
        # only the last few weeks of the ongoing report when it is not. Days it did
        # not return keep the values already on disk; days it did return take the
        # fresh reading, since Apple revises recent days.
        for d, vals in per_day.items():
            row = by_date.get(d)
            if row is None:
                continue          # engagement day outside the sales window
            row["impressions"] = vals["impressions"]
            row["page_views"] = vals["page_views"]
        for d, vals in dl.items():
            row = by_date.get(d)
            if row is not None:
                for key in DL_KINDS:
                    if key in vals:
                        row["dl_" + key] = vals[key]
        # Active devices and sessions (opted-in devices only; see usage()).
        for d, vals in use_day.items():
            row = by_date.get(d)
            if row is not None:
                row["active_devices"] = vals["active_devices"]
                row["sessions"] = vals["sessions"]
                if vals["by_device"]:
                    row["active_by_device"] = vals["by_device"]
        if use_month:
            months = dict((m["month"], m["devices"]) for m in payload.get("active_months") or [])
            months.update(use_month)
            payload["active_months"] = [{"month": m, "devices": n}
                                        for m, n in sorted(months.items())]
        # Apple's downloads report leaves out a day with no downloads at all, and
        # the in-report zero fill only reaches the last day that HAD one. Days the
        # engagement report (same analytics source) covers are covered days, so a
        # missing download row there is a zero. Without this GPS-location-app's
        # chart stopped at 2026-10-31, its last download, while the rest of the
        # page ran to 11-25.
        # Only days at or before the newest day Apple has reported downloads for.
        # The engagement report can reach a day the downloads report does not
        # have yet (2026-12-14: Blender Local's downloads were missing while its
        # impressions were in), and zero-filling that day put a false zero on the
        # page. Downloads for later days are cleared below until Apple reports them.
        newest_dl = max([d for d, vals in dl.items() if vals] +
                        [r["date"] for r in by_date.values() if r.get("dl_first_time") is not None],
                        default=None)
        if newest_dl is not None:
            for d in per_day:
                row = by_date.get(d)
                if row is not None and row.get("dl_first_time") is None and d <= newest_dl:
                    for key in DL_KINDS:
                        row["dl_" + key] = 0
            for d, row in by_date.items():
                if d > newest_dl:
                    for key in DL_KINDS:
                        row.pop("dl_" + key, None)
        rollup(payload)
        # The country split is stored only as totals, so it cannot be overlaid day by
        # day. Replace it only with a reading that covers at least as many
        # impressions as the one on disk: a short-span run must not shrink it.
        if per_country:
            had = sum(t.get("impressions", 0) for t in payload.get("impression_territories") or [])
            if sum(per_country.values()) >= had:
                payload["impression_territories"] = [
                    {"code": cc, "impressions": n}
                    for cc, n in sorted(per_country.items(), key=lambda kv: (-kv[1], kv[0]))]
            else:
                log(f"    country split kept: this run saw {sum(per_country.values())} "
                    f"impressions against {had} on disk")
        # Same rule as the sales script: don't rewrite the file just to move a
        # timestamp, or an hourly run commits every hour for nothing.
        before = json.loads((OUT / f"{app_id}.json").read_text())
        if {k: v for k, v in before.items() if k != "engagement_updated_utc"} == \
           {k: v for k, v in payload.items() if k != "engagement_updated_utc"}:
            log("    engagement unchanged")
            continue
        payload["engagement_updated_utc"] = dt.datetime.now(dt.timezone.utc).strftime(
            "%Y-%m-%dT%H:%M:%SZ")
        path.write_text(json.dumps(payload, separators=(",", ":")))
        touched += 1
        log(f"    {payload.get('impressions')} impressions, "
            f"{payload.get('page_views')} page views in total; {len(per_day)} day(s) and "
            f"{len(dl)} download day(s) refreshed from Apple this run")

    log(f"updated {touched} app(s) with engagement data")
    touched += fill_quiet_days()
    return 0


def fill_quiet_days():
    """Once Apple has published first-time downloads for a day (any app has
    them), an app with no row that day had zero downloads -- Apple omits zero
    days. Without this EigenDenoise and GPS-location-app sat a day behind the
    rest of the page on 2026-11-27 until impressions arrived hours later."""
    files = {}
    for f in OUT.glob("*.json"):
        try:
            d = json.loads(f.read_text())
        except Exception:                                     # noqa: BLE001
            continue
        if isinstance(d, dict) and isinstance(d.get("rows"), list):
            files[f] = d
    published = set()
    for d in files.values():
        for r in d["rows"]:
            if r.get("dl_first_time") is not None:
                published.add(r["date"])
    changed = 0
    for f, d in files.items():
        if not any(r.get("dl_first_time") is not None for r in d["rows"]):
            continue
        hit = False
        for r in d["rows"]:
            if r["date"] in published and r.get("dl_first_time") is None:
                for key in DL_KINDS:
                    r["dl_" + key] = 0
                hit = True
        if hit:
            rollup(d)
            f.write_text(json.dumps(d, separators=(",", ":")))
            log(f"  {f.stem}: filled quiet download day(s) with zero")
            changed += 1
    return changed


def newest_engagement_day(field="impressions"):
    best = ""
    for f in OUT.glob("*.json"):
        try:
            rows = json.loads(f.read_text()).get("rows", [])
        except Exception:                                     # noqa: BLE001
            continue
        if not isinstance(rows, list):
            continue
        for r in rows:
            if isinstance(r, dict) and r.get(field) is not None and r["date"] > best:
                best = r["date"]
    return best


def main_waiting():
    """Run once; in Apple's analytics publish window, keep re-running until
    yesterday's impressions are in.

    Apple posts day D's analytics around 16:00-23:00 UTC on D+1, some eight hours
    after the sales report, and GitHub drops most scheduled runs. A run started
    in that window (APPSTORE_ANALYTICS_WAIT_MINUTES, set by the workflow) holds on
    and checks every 15 minutes so the numbers land within minutes of Apple
    posting them, not whenever the next run is allowed.
    """
    rc = main()
    wait = int(os.environ.get("APPSTORE_ANALYTICS_WAIT_MINUTES") or 0)
    now = dt.datetime.now(dt.timezone.utc)
    # From 12 UTC: first-time downloads for day D come out of this report with
    # Apple's evening sales drop (~13:45-14:15 UTC), impressions hours later. On
    # 2026-11-27 runs at 13:41 and 13:45 just missed the downloads and, outside
    # the old 15-23 window, gave up -- leaving 11/26 off the page for hours.
    # Before 12 UTC, hold on only for the day before yesterday, in case Apple was
    # very late with it (2026-12-26); normally it is there and nothing waits.
    if wait <= 0:
        return rc
    target = (now.date() - dt.timedelta(days=1 if now.hour >= 12 else 2)).isoformat()

    # The workflow runs this twice: first waiting for downloads only (then
    # commits, so they go live at once), then waiting for impressions, which
    # Apple publishes hours later.
    fields = ("dl_first_time",) if os.environ.get("APPSTORE_ANALYTICS_WAIT_FOR") == "downloads" \
        else ("dl_first_time", "impressions")

    def behind():
        return min(newest_engagement_day(f) for f in fields) < target
    deadline = time.time() + wait * 60
    start = int(os.environ.get("APPSTORE_JOB_START") or 0)
    if start:                       # stop well inside the job's 360-minute limit
        deadline = min(deadline, start + 330 * 60)
    while behind():
        if time.time() + 300 > deadline:
            log(f"{target} analytics still not published; giving up for this run")
            break
        log(f"{target} analytics not complete yet (downloads through "
            f"{newest_engagement_day('dl_first_time')}, impressions through "
            f"{newest_engagement_day('impressions')}); checking again in 5 min")
        time.sleep(300)
        rc = main()
    else:
        log(f"analytics through {target} for {', '.join(fields)}")
    return rc


if __name__ == "__main__":
    sys.exit(main_waiting())
