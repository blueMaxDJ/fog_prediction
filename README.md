# Bay Area Fog

[View the Peninsula fog forecast](https://bluemaxdj.github.io/fog_prediction/)

A static HTML dashboard with up to 48 hours of surface fog forecasts from San Francisco to San Jose, including the Coastside. Click anywhere inside the outlined coverage area, pick a listed city, or enter decimal coordinates. The URL preserves the selected point. The initial view opens at ZIP 94127 in southwest San Francisco.

The map uses Leaflet and USGS topographic maps. A bundled regional overview remains available while detailed tiles load. [USGS The National Map](https://www.usgs.gov/programs/national-geospatial-program/national-map)

The [fog forecast technical guide](docs/fog-forecast.md) explains how fog forms, how the dashboard scores an hour, and which feeds contribute to each forecast.

## Updates

GitHub Actions generates and publishes a weather snapshot at 1:17 AM, 7:17 AM, 1:17 PM and 7:17 PM Pacific time. GitHub may delay scheduled runs. The same workflow runs on pushes to `main` and supports manual runs from the Actions tab. In a fork, enable Actions and set **Settings → Pages → Source** to **GitHub Actions**.

For 94127 the site loads the public `forecast.json` snapshot from GitHub Pages. The last successful site stays published during upstream outages that leave too little forecast coverage to deploy. The page marks overdue updates and stops displaying expired hourly forecasts.

Other locations request an hourly Open-Meteo forecast for the selected coordinates and apply the single-model fog signals to the local land grid cell. If the model feed is unavailable, the page uses the NWS hourly point forecast. This on-demand path also covers 94127 when its snapshot is missing or expired. NWS alerts follow the selected point. Regional airport and buoy observations retain their original station and report times. [Open-Meteo forecast API](https://open-meteo.com/en/docs)

The first successful run each month records a forecast in `archive/forecast.json`. This keeps the repository active so [GitHub's 60-day inactivity rule](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows) does not pause the schedule.

## Scheduled 94127 forecast

- [NOAA HRRR, RRFS and GFS via Open-Meteo](https://open-meteo.com/en/docs/gfs-api) and [ECMWF IFS via Open-Meteo](https://open-meteo.com/en/docs/ecmwf-api) provide modeled visibility, humidity, dew point, low cloud, precipitation, wind and fog weather codes when available. The high-resolution HRRR and RRFS models carry more weight. GFS and IFS provide longer-range support.
- [NWS hourly and gridded forecasts](https://www.weather.gov/documentation/services-web-api) provide point forecast guidance. Explicit fog forecasts set a floor for the score, with lower values for patchy or isolated fog and higher values for dense fog.
- [NOAA Aviation Weather Center METAR](https://aviationweather.gov/data/api/) provides observations from San Francisco, Oakland, San Carlos and Half Moon Bay. Recent reported fog at San Francisco International or Half Moon Bay can increase a score that already indicates favorable conditions over the next three hours.
- [NOAA buoy 46026](https://www.ndbc.noaa.gov/station_page.php?station=46026) supplies offshore wind and water temperature for context. [NWS alerts](https://api.weather.gov/alerts/active?point=37.736,-122.4572) provide official fog notices for the forecast point.

The fog index rates fog potential as low at 0–34, moderate at 35–69 and high at 70–100. The index has no historical probability calibration. Low cloud and near-saturated air can indicate patchy fog, while a high score generally requires reduced modeled surface visibility, a fog weather code, or explicit NWS guidance. Modeled visibility in the dashboard comes from the first available model in HRRR, RRFS, GFS, IFS order.

## Run locally

Python 3.10 or newer is sufficient. The data generator uses the standard library and public endpoints.

```bash
python3 scripts/update_forecast.py
python3 -m http.server 8000 --directory site
```

Open [localhost:8000](http://localhost:8000/). The latest local JSON is generated on demand and ignored by Git.
