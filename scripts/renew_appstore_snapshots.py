#!/usr/bin/env python3
"""Delete each app's ONE_TIME_SNAPSHOT analytics request and create a new one.

Run by hand, once, on 2026-12-13: every snapshot request had zero instances, so
Apple was giving no history. A new request asks Apple to generate it again. The
ONGOING requests, which feed the hourly job, are not touched.
"""
import sys
import refresh_appstore_analytics as R


def main():
    c = R.creds()
    if not c:
        return 1
    bearer = R.token(c["APPSTORE_ISSUER_ID"], c["APPSTORE_KEY_ID"], c["APPSTORE_PRIVATE_KEY"])
    for app_id, name in R.APPS.items():
        got = R.api(f"/apps/{app_id}/analyticsReportRequests"
                    f"?filter[accessType]=ONE_TIME_SNAPSHOT&limit=50", bearer)
        old = [q["id"] for q in got.get("data", [])]
        for rid in old:
            try:
                res = R.api(f"/analyticsReportRequests/{rid}", bearer, method="DELETE")
                R.log(f"{name}: deleted {rid[:8]} {res or ''}")
            except RuntimeError as e:
                R.log(f"{name}: delete {rid[:8]} failed: {e}")
        made = R.api("/analyticsReportRequests", bearer, method="POST", body={
            "data": {"type": "analyticsReportRequests",
                     "attributes": {"accessType": "ONE_TIME_SNAPSHOT"},
                     "relationships": {"app": {"data": {"type": "apps", "id": app_id}}}}})
        if made.get("_conflict"):
            R.log(f"{name}: create refused (409): {made.get('detail')}")
        else:
            R.log(f"{name}: created {made.get('data', {}).get('id', '?')[:8]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
