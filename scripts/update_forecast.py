#!/usr/bin/env python3
"""Fetch public weather feeds and write a static 48-hour ZIP 94127 forecast."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import json
import math
from pathlib import Path
import re
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

LAT, LON = 37.7360, -122.4572
ZONE = "America/Los_Angeles"
MILE = 1609.344
NWS = "https://api.weather.gov"
OPEN_METEO = "https://api.open-meteo.com/v1/forecast"
AWC = "https://aviationweather.gov/api/data/metar"
NDBC = "https://www.ndbc.noaa.gov/data/realtime2/46026.txt"
REPOSITORY = "https://github.com/blueMaxDJ/fog_prediction"
STATIONS = {"KSFO": "San Francisco", "KOAK": "Oakland", "KSQL": "San Carlos",
            "KHAF": "Half Moon Bay"}

SOURCES = {
    "hrrr": ("NOAA HRRR", "Local forecast model", "https://open-meteo.com/en/docs/gfs-api"),
    "rrfs": ("NOAA RRFS", "Local forecast model", "https://open-meteo.com/en/docs/gfs-api"),
    "gfs": ("NOAA GFS", "Regional forecast model", "https://open-meteo.com/en/docs/gfs-api"),
    "ifs": ("ECMWF IFS", "Global forecast model", "https://open-meteo.com/en/docs/ecmwf-api"),
    "nws": ("National Weather Service", "Local hourly and gridded forecast", "https://forecast.weather.gov/MapClick.php?lat=37.7360&lon=-122.4572"),
    "metar": ("NOAA Aviation Weather Center", "Bay Area airport observations", "https://aviationweather.gov/data/metar/"),
    "buoy": ("NOAA National Data Buoy Center", "Offshore wind and water temperature", "https://www.ndbc.noaa.gov/station_page.php?station=46026"),
    "alerts": ("NWS weather alerts", "Official notices for 94127", f"{NWS}/alerts/active?point={LAT},{LON}"),
}


def request(url):
    headers = {
        "User-Agent": f"SF94127-Fog-Forecast/1.0 (+{REPOSITORY})",
        "Accept": "application/geo+json, application/json, text/plain",
    }
    for attempt in range(3):
        try:
            with urlopen(Request(url, headers=headers), timeout=15) as response:
                return response.read().decode()
        except HTTPError as error:
            if error.code not in {429, 500, 502, 503, 504} or attempt == 2:
                raise
        except (URLError, TimeoutError):
            if attempt == 2:
                raise
        time.sleep(2 ** attempt)


def stamp(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)


def iso(value):
    return value.isoformat(timespec="seconds").replace("+00:00", "Z")


def number(value):
    if isinstance(value, str):
        try:
            value = float(value)
        except ValueError:
            return None
    if isinstance(value, (float, int)) and not isinstance(value, bool) and math.isfinite(value):
        return value
    return None


def model(model_id, hours):
    fields = {
        "temperature_2m": "temp_f",
        "dew_point_2m": "dew_f",
        "relative_humidity_2m": "humidity",
        "cloud_cover_low": "low_cloud",
        "visibility": "visibility_m",
        "wind_speed_10m": "wind_mph",
        "wind_direction_10m": "wind_deg",
        "precipitation": "precip_mm",
        "weather_code": "code",
    }
    url = OPEN_METEO + "?" + urlencode({
        "latitude": LAT, "longitude": LON, "hourly": ",".join(fields),
        "models": model_id, "temperature_unit": "fahrenheit", "wind_speed_unit": "mph",
        "timezone": "GMT", "timeformat": "unixtime", "forecast_days": 3,
        "cell_selection": "land",
    })
    data = json.loads(request(url))["hourly"]
    wanted = set(hours)
    rows = {}
    for index, epoch in enumerate(data["time"]):
        hour = datetime.fromtimestamp(epoch, timezone.utc)
        if hour not in wanted:
            continue
        row = {label: number(data[field][index]) for field, label in fields.items() if field in data}
        if any(row.get(key) is not None for key in ("visibility_m", "code", "humidity", "dew_f")):
            rows[hour] = row
    if not rows:
        raise ValueError("No usable hours in forecast window")
    return rows


def intervals(values, hours):
    for item in values:
        since, duration = item["validTime"].split("/")
        parts = re.fullmatch(r"P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?", duration)
        if parts:
            days, hrs, minutes, seconds = (int(value or 0) for value in parts.groups())
            start = stamp(since)
            end = start + timedelta(days=days, hours=hrs, minutes=minutes, seconds=seconds)
            for hour in hours:
                if start <= hour < end:
                    yield hour, item["value"]


def nws_forecast(hours, now):
    point = json.loads(request(f"{NWS}/points/{LAT},{LON}"))["properties"]
    with ThreadPoolExecutor(max_workers=2) as pool:
        feeds = {key: pool.submit(request, point[key]) for key in ("forecastHourly", "forecastGridData")}
        properties = {}
        for key, future in feeds.items():
            try:
                properties[key] = json.loads(future.result())["properties"]
            except (URLError, TimeoutError, ValueError, KeyError) as error:
                print(f"NWS {key}: {error}")
    rows = {}
    wanted = set(hours)
    hourly = properties.get("forecastHourly", {})
    if hourly.get("updateTime") and now - stamp(hourly["updateTime"]) > timedelta(hours=24):
        hourly = {}
    for period in hourly.get("periods", []):
        hour = stamp(period["startTime"])
        if hour in wanted:
            wind = re.match(r"\d+", period.get("windSpeed") or "")
            rows[hour] = {
                "temp_f": number(period.get("temperature")),
                "humidity": number((period.get("relativeHumidity") or {}).get("value")),
                "wind_mph": int(wind[0]) if wind else None,
                "fog_text": period.get("shortForecast", ""),
            }
    grid = properties.get("forecastGridData", {})
    if grid.get("updateTime") and now - stamp(grid["updateTime"]) > timedelta(hours=24):
        grid = {}
    for hour, values in intervals(grid.get("weather", {}).get("values", []), hours):
        conditions = [value for value in values or [] if value.get("weather") in {"fog", "freezing_fog"}]
        if not conditions:
            if values and re.search(r"\bfog\b", rows.get(hour, {}).get("fog_text", ""), re.I) is None:
                rows.setdefault(hour, {})["fog_text"] = "No fog specified"
            continue
        fog = conditions[0]
        labels = [str(fog.get("coverage") or "").replace("_", " ").title(),
                  "Freezing fog" if fog["weather"] == "freezing_fog" else "Fog"]
        desc = " ".join(filter(None, labels))
        if "dense_fog" in (fog.get("attributes") or []):
            desc = "Dense fog"
        rows.setdefault(hour, {})["fog_text"] = desc
    if not rows:
        raise ValueError("No usable NWS periods")
    return rows


def metars(now):
    url = AWC + "?" + urlencode({"ids": ",".join(STATIONS), "format": "json", "hours": 3})
    latest = {}
    for row in json.loads(request(url)):
        station = row["icaoId"]
        observed = datetime.fromtimestamp(row["obsTime"], timezone.utc)
        if station in STATIONS and now - timedelta(hours=3) <= observed <= now + timedelta(minutes=5):
            if station in latest and stamp(latest[station]["observed_at"]) >= observed:
                continue
            weather = row.get("wxString") or ""
            latest[station] = {
                "station": station,
                "name": STATIONS[station],
                "observed_at": iso(observed),
                "visibility": str(row["visib"]) if row.get("visib") is not None else None,
                "weather": weather,
                "fog": any(re.fullmatch(r"(?:FZ|MI|BC|PR)?FG", code) for code in weather.split()),
                "mist": "BR" in weather.split(),
            }
    if not latest:
        raise ValueError("No recent airport reports")
    return [latest[station] for station in STATIONS if station in latest]


def buoy(now):
    lines = request(NDBC).splitlines()
    names = lines[0].lstrip("#").split()
    partial = None
    for line in lines[2:25]:
        fields = dict(zip(names, line.split()))
        observed = datetime(*(int(fields[key]) for key in ("YY", "MM", "DD", "hh", "mm")), tzinfo=timezone.utc)
        water = number(fields.get("WTMP"))
        wind = number(fields.get("WSPD"))
        if now - timedelta(hours=4) <= observed <= now + timedelta(minutes=5) and (water is not None or wind is not None):
            report = {
                "observed_at": iso(observed),
                "water_f": round(water * 1.8 + 32) if water is not None else None,
                "wind_mph": round(wind * 2.23694) if wind is not None else None,
                "wind_deg": number(fields.get("WDIR")),
            }
            if water is not None and wind is not None:
                return report
            if partial is None:
                partial = report
    if partial is not None:
        return partial
    raise ValueError("No recent buoy readings")


def alerts():
    data = json.loads(request(SOURCES["alerts"][2]))
    results = []
    for feature in data["features"]:
        row = feature["properties"]
        if "fog" in row.get("event", "").lower():
            ends = row.get("ends") or row.get("expires")
            results.append({"event": row["event"], "headline": row.get("headline"), "ends": ends})
    return results


def model_score(row):
    visibility = row.get("visibility_m")
    humidity = row.get("humidity")
    temp, dew = row.get("temp_f"), row.get("dew_f")
    spread = max(0, temp - dew) if temp is not None and dew is not None else None
    fog_code = row.get("code") in {45, 48}
    dry_precip = (row.get("precip_mm") or 0) < 0.8
    if fog_code or (visibility is not None and visibility <= 1000 and dry_precip):
        return 88, "Model indicates fog or visibility near ½ mile."
    if visibility is not None and visibility <= 3200 and dry_precip:
        return 64, "Model indicates reduced surface visibility."
    saturated = (humidity is not None and humidity >= 95) or (spread is not None and spread <= 2)
    moist = (humidity is not None and humidity >= 90) or (spread is not None and spread <= 4)
    low_cloud = (row.get("low_cloud") or 0) >= 65
    if saturated and low_cloud:
        return 43, "Near-saturated air and low cloud favor patchy fog."
    if moist and (low_cloud or (row.get("wind_mph") is not None and row["wind_mph"] < 6)):
        return 33, "Moist air near the surface favors patchy fog."
    if visibility is not None or humidity is not None or spread is not None or row.get("code") is not None:
        return 14, "Forecasts show few surface fog signals."
    return None


def risk(score):
    if score is None:
        return "unavailable"
    if score >= 70:
        return "high"
    if score >= 35:
        return "moderate"
    return "low"


def forecast_hour(hour, feeds, now):
    models = {name: feeds.get(name, {}).get(hour, {}) for name in ("hrrr", "rrfs", "gfs", "ifs")}
    local = feeds.get("nws", {}).get(hour, {})
    signals = []
    for name, weight in (("hrrr", 5), ("rrfs", 4), ("gfs", 2), ("ifs", 2)):
        signal = model_score(models[name])
        if signal:
            signals.append((weight, *signal, name))
    statement = local.get("fog_text") or ""
    nws_fog = re.search(r"\bfog\b", statement, re.I) and statement != "No fog specified"
    if nws_fog:
        local_score = 97 if "dense" in statement.lower() else 83
        if re.search(r"\b(patchy|isolated)\b", statement, re.I):
            local_score = 57
        signals.append((6, local_score, f"NWS forecasts {statement.lower()}.", "nws"))
    elif statement:
        # A lack of explicit fog in an hourly icon is weaker evidence than a fog forecast.
        signals.append((1, 18, "The NWS hourly forecast shows few fog signals.", "nws"))
    elif local.get("humidity") is not None:
        moist = local["humidity"] >= 95
        signals.append((1, 36 if moist else 16, "NWS forecasts near-saturated air." if moist else
                        "NWS forecasts drier air near the surface.", "nws"))
    score = None
    reason = "No usable forecast data for this hour."
    if signals:
        score = round(sum(weight * value for weight, value, _, _ in signals) /
                      sum(weight for weight, _, _, _ in signals))
        strongest = max(signals, key=lambda signal: signal[1])
        reason = strongest[2]
        if strongest[1] >= 60 and score < 55:
            reason = "Forecasts disagree on whether surface visibility will drop."
        if nws_fog:
            score = max(score, local_score)
            reason = f"NWS forecasts {statement.lower()}."
        # Nearby observations only influence the next three hours when forecasts already favor fog.
        near = timedelta(hours=2)
        observed = [report for report in feeds.get("metar", []) if report["station"] in {"KSFO", "KHAF"}
                    and report["fog"] and now - stamp(report["observed_at"]) <= near]
        if observed and 35 <= score < 90 and hour < now + timedelta(hours=3):
            score = min(95, score + 8)
            reason += f" Recent fog at {observed[0]['station']} supports the near-term outlook."

    report_order = [*models.values(), local]

    def first(field):
        return next((row[field] for row in report_order if row.get(field) is not None), None)

    visibility_model = next((name for name in models if models[name].get("visibility_m") is not None), None)
    visibility = first("visibility_m")
    return {
        "time": iso(hour), "score": score, "risk": risk(score), "reason": reason,
        "temp_f": first("temp_f"), "dew_f": first("dew_f"), "humidity": first("humidity"),
        "visibility_mi": round(visibility / MILE, 2) if visibility is not None else None,
        "visibility_model": visibility_model, "wind_mph": first("wind_mph"),
        "wind_deg": first("wind_deg"), "low_cloud": first("low_cloud"),
        "nws_forecast": statement if statement != "No fog specified" else None,
        "forecast_sources": [name for _, _, _, name in signals],
    }


def generate(now):
    start = now.replace(minute=0, second=0, microsecond=0)
    hours = [start + timedelta(hours=index) for index in range(48)]
    jobs = {
        "hrrr": (model, "gfs_hrrr", hours),
        "rrfs": (model, "ncep_rrfs_conus", hours),
        "gfs": (model, "gfs_global", hours),
        "ifs": (model, "ecmwf_ifs", hours),
        "nws": (nws_forecast, hours, now),
        "metar": (metars, now),
        "buoy": (buoy, now),
        "alerts": (alerts,),
    }
    feeds, sources = {}, {}
    with ThreadPoolExecutor(max_workers=len(jobs)) as pool:
        tasks = {key: pool.submit(job, *args) for key, (job, *args) in jobs.items()}
        for key, task in tasks.items():
            name, role, url = SOURCES[key]
            sources[key] = {"name": name, "role": role, "url": url, "available": False}
            try:
                feeds[key] = task.result()
            except (ValueError, KeyError, IndexError, TypeError, URLError, TimeoutError) as error:
                print(f"{name}: {error}")
            else:
                sources[key]["available"] = True
                if key in {"hrrr", "rrfs", "gfs", "ifs", "nws"}:
                    sources[key]["hours"] = len(feeds[key])

    hourly = [forecast_hour(hour, feeds, now) for hour in hours]
    if sum(hour["score"] is not None for hour in hourly) < 24 or not any(
        hour["score"] is not None for hour in hourly[:3]
    ):
        raise RuntimeError("Insufficient forecast coverage. The last published forecast is preserved.")

    return {
        "generated_at": iso(now),
        "location": {"zip": "94127", "latitude": LAT, "longitude": LON, "timezone": ZONE},
        "hours": hourly,
        "sources": sources,
        "airports": feeds.get("metar", []),
        "buoy": feeds.get("buoy"),
        "alerts": feeds.get("alerts", []),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path("site/forecast.json"))
    output = parser.parse_args().output
    forecast = generate(datetime.now(timezone.utc))
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_suffix(".tmp")
    temporary.write_text(json.dumps(forecast, separators=(",", ":"), allow_nan=False) + "\n")
    temporary.replace(output)
    print(f"Wrote {output} at {forecast['generated_at']}")
    for source in forecast["sources"].values():
        coverage = f" ({source['hours']} hours)" if "hours" in source else ""
        print(f"  {source['name']}: {'available' if source['available'] else 'unavailable'}{coverage}")


if __name__ == "__main__":
    main()
