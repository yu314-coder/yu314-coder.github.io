#!/usr/bin/env python3
"""Read-only: how far back does Apple's Analytics Reports API actually go?

The hourly job reads DAILY instances, and Apple keeps only about five weeks of
those. This asks each existing report request (it creates none) for its DAILY,
WEEKLY and MONTHLY instances of the sessions and engagement reports, and prints
the span of processing dates and of the dates inside the rows. Writes nothing.
"""
import sys
import refresh_appstore_analytics as R

REPORTS = [(R.USAGE_CATEGORY, "app sessions"),
           (R.CATEGORY, "discovery and engagement")]


def main():
    c = R.creds()
    if not c:
        return 0
    bearer = R.token(c["APPSTORE_ISSUER_ID"], c["APPSTORE_KEY_ID"], c["APPSTORE_PRIVATE_KEY"])
    for app_id, name in R.APPS.items():
        R.log(f"{name}:")
        for access in ("ONE_TIME_SNAPSHOT", "ONGOING"):
            got = R.api(f"/apps/{app_id}/analyticsReportRequests"
                        f"?filter[accessType]={access}&limit=50", bearer)
            reqs = got.get("data", [])
            R.log(f"  {access}: {len(reqs)} request(s) "
                  + ", ".join(f"{q['id'][:8]} stopped={q.get('attributes', {}).get('stoppedDueToInactivity')}"
                              for q in reqs))
            for q in reqs:
                for cat, want in REPORTS:
                    reps = R.api(f"/analyticsReportRequests/{q['id']}/reports"
                                 f"?filter[category]={cat}&limit=200", bearer).get("data", [])
                    for r in reps:
                        n = (r.get("attributes", {}).get("name") or "")
                        if want not in n.lower() or "standard" not in n.lower():
                            continue
                        for gran in ("DAILY", "WEEKLY", "MONTHLY"):
                            inst = R.api(f"/analyticsReports/{r['id']}/instances"
                                         f"?filter[granularity]={gran}&limit=200", bearer).get("data", [])
                            pd = sorted(i.get("attributes", {}).get("processingDate") or "" for i in inst)
                            line = f"    {n} {gran}: {len(inst)} instance(s)"
                            if pd:
                                line += f", processed {pd[0]} to {pd[-1]}"
                            if inst and gran != "DAILY":
                                dates, ses = set(), 0
                                for i in inst:
                                    segs = R.api(f"/analyticsReportInstances/{i['id']}/segments", bearer)
                                    for s in segs.get("data", []):
                                        url = s.get("attributes", {}).get("url")
                                        if not url:
                                            continue
                                        head, rows = R.read_segment(url)
                                        for row in rows:
                                            d = (row.get("Date") or "")[:10]
                                            if d:
                                                dates.add(d)
                                            try:
                                                ses += int(float(row.get("Sessions") or 0))
                                            except ValueError:
                                                pass
                                if dates:
                                    line += (f"; rows dated {min(dates)} to {max(dates)} "
                                             f"({len(dates)} distinct)"
                                             + (f", sessions {ses}" if ses else ""))
                            R.log(line)
    return 0


if __name__ == "__main__":
    sys.exit(main())
