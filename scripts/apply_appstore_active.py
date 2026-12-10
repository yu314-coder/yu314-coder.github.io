#!/usr/bin/env python3
"""Write App Store Connect's own "Active Last 30 Days" and "Active Devices" series
into the per-app data files.

Apple's reports API has no rolling 30-day figure, so this half is read by hand from
the signed-in App Store Connect page (Analytics > Acquisition > Sources, the metric
menu's Usage group; the page posts to /analytics/api/v1/data/timeseries with the
measures `rollingActiveDevices` and `activeDevices`). Nothing here talks to Apple.

Input, one JSON file:
  {"<app id>": {"rollingActiveDevices": {"from": "YYYY-MM-DD", "v": "1,2,3"},
                "activeDevices":        {"from": "YYYY-MM-DD", "v": "1,0,2"}}}
The last day of a reading is dropped: Apple returns the unfinished day as zero.

  python3 scripts/apply_appstore_active.py reading.json [YYYY-MM-DD read date]
"""
import datetime as dt
import json
import pathlib
import sys

OUT = pathlib.Path(__file__).resolve().parent.parent / "assets/appstore-tracker/data"


def series(block):
    if not block:
        return {}
    vals = [int(float(x)) for x in block["v"].split(",")][:-1]
    start = dt.date.fromisoformat(block["from"])
    return {(start + dt.timedelta(i)).isoformat(): n for i, n in enumerate(vals)}


def main():
    reading = json.loads(pathlib.Path(sys.argv[1]).read_text())
    read_on = sys.argv[2] if len(sys.argv) > 2 else dt.date.today().isoformat()
    for app_id, blocks in reading.items():
        path = OUT / f"{app_id}.json"
        if not path.exists():
            continue
        payload = json.loads(path.read_text())
        rolling, daily = series(blocks.get("rollingActiveDevices")), series(blocks.get("activeDevices"))
        n30 = filled = 0
        for row in payload.get("rows", []):
            d = row["date"]
            if d in rolling:
                row["active_30d"] = rolling[d]
                n30 += 1
            # The hourly job owns active_devices where the API reports it; this only
            # fills the days the API leaves out (older history, days under five users).
            if d in daily and row.get("active_devices") is None:
                row["active_devices"] = daily[d]
                filled += 1
        if n30 or filled:
            payload["active_read_utc"] = read_on
            path.write_text(json.dumps(payload, separators=(",", ":")))
        print(f"{payload.get('app')}: {n30} rolling days, {filled} daily gaps filled")


if __name__ == "__main__":
    main()
