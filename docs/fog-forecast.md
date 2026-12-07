# Peninsula Fog Forecast Technical Guide

Bay Area Fog shows up to 48 hours of surface fog forecasts for a selected location between San Francisco and San Jose, including the Coastside. It reads public weather forecasts and applies rules that give the most weight to evidence of poor surface visibility. The result is a **0–100 fog index**. An 88 means strong fog signals under these rules. The scores have yet to be calibrated against historical fog observations.

## How fog forms

Fog is a cloud at ground level. The **dew point** is the temperature at which the air becomes saturated if cooled without changing its moisture content. At 52°F with a 51°F dew point, the air is only 1°F away from saturation. Further cooling can produce tiny droplets, which scatter light and reduce visibility when they form near the ground. [NWS guide to fog formation](https://www.weather.gov/lmk/fog_tutorial)

```mermaid
flowchart TD
    A["Coast: moist air moves over colder ocean water"] --> C["Air cools toward its dew point"]
    B["Inland: the ground cools overnight and chills nearby air"] --> C
    C --> D["Water vapor condenses into droplets"]
    D --> E["Droplets at the surface reduce visibility → fog"]
    D --> F["Droplets above the surface → low cloud"]
```

The coastal process is called **advection fog**. Onshore winds can carry that fog inland through gaps in the terrain. The overnight process is called **radiation fog**. Both can produce sharply different conditions across short distances. Low cloud cover and near-saturated air are useful clues. Predicted surface visibility and an explicit fog forecast give more direct evidence. [NWS Bay Area explanation of coastal fog](https://www.weather.gov/mtr/ask_expert), [NWS guide to radiation fog](https://www.weather.gov/safety/fog-radiation)

## How a location gets a forecast

```mermaid
flowchart TD
    A["Map click, city, or coordinates"] --> B{"Default 94127 point with unexpired snapshot hours?"}
    B -->|Yes| C["Read scheduled forecast.json"]
    B -->|No| D["Request Open-Meteo hourly forecast for selected coordinates"]
    D -->|Available| E["Apply fog rules to each hour"]
    D -->|Unavailable| F["Request NWS hourly forecast and score its descriptions"]
    C --> G["Show hourly fog scores, visibility and nearby observations"]
    E --> G
    F --> G
    F -->|Unavailable| H["Show retry and official NWS forecast link"]
```

The mapped coverage is a polygon in the browser. The selected latitude and longitude are rounded to four decimal places and stored in the URL so the point can be shared. The default is 37.7360° N, 122.4572° W in ZIP 94127. For on-demand requests, Open-Meteo uses its default model selection and a land grid cell for the requested coordinates. The pin is more precise than the weather grid, so two nearby pins can return the same forecast. [Location picker](../site/assets/locations.js), [Point forecast implementation](../site/assets/point-forecast.js), [Open-Meteo forecast API](https://open-meteo.com/en/docs)

## Hourly model scoring

The model rules evaluate the table from top to bottom and use the first matching row. Humidity and the **dew-point spread** (air temperature minus dew point) are alternative ways to check how close the surface air is to saturation. Wind speed contributes to the weaker moisture rule.

| First matching condition | Score |
| --- | ---: |
| WMO weather code 45 or 48, or visibility at or below 1,000 m (0.62 mi) with less than 0.8 mm of precipitation | 88 |
| Visibility at or below 3,200 m (about 2 mi) with less than 0.8 mm of precipitation | 64 |
| Either humidity at least 95% or dew-point spread at most 2°F, combined with at least 65% low cloud cover | 43 |
| Either humidity at least 90% or dew-point spread at most 4°F, combined with either at least 65% low cloud cover or wind below 6 mph | 33 |
| Usable evidence is present and none of the preceding rules match | 14 |
| No usable evidence for these rules | Unavailable |

The precipitation check helps distinguish low visibility associated with fog from low visibility during wetter hours. When precipitation is missing, the visibility rules treat it as zero. A fog weather code qualifies on its own. An hour gets a low classification at 0–34, moderate at 35–69, and high at 70–100. [Scheduled scoring code](../scripts/update_forecast.py), [On-demand scoring code](../site/assets/point-forecast.js), [Open-Meteo variables and weather codes](https://open-meteo.com/en/docs)

**Worked example.** Suppose the forecast shows 52°F air, a 51°F dew point, 80% low cloud cover, no precipitation, and 5 miles of visibility. With no fog weather code, the 1°F spread and low cloud give the hour **43**. If the model instead predicts 800 m of visibility with the other inputs unchanged, the first row applies and the score is **88**.

## How the scheduled 94127 forecast combines evidence

The scheduled forecast averages available hourly signals using weights of **5 for HRRR**, **4 for RRFS**, **2 for GFS**, and **2 for ECMWF IFS**. It divides by the sum of the weights that reported a usable signal for that hour and rounds the result. The higher weights favor the regional models. The displayed visibility is the first available value in that model order. It can come from a different model than the one responsible for the strongest fog signal.

1. **NWS guidance.** An explicit fog forecast adds a signal with weight 6 and sets a floor after the weighted average. The floor is 57 for patchy or isolated fog, 83 for other fog, and 97 for dense fog. Patchy or isolated wording takes precedence on this path. Other NWS guidance receives weight 1 when it provides a usable signal.
2. **Airport confirmation.** A fog report from San Francisco International or Half Moon Bay in the past two hours adds 8 points, capped at 95, when the score is at least 35 and below 90 and the forecast hour starts less than three hours after generation.

For example, if the four model scores are 88, 43, 14, and 14 respectively, their weighted average rounds to **51**. If NWS also forecasts patchy fog, its weighted signal and floor bring the result to **57**. A qualifying airport report then raises it to **65**. [Scheduled forecast implementation](../scripts/update_forecast.py)

## Data sources and their roles

| Source | Data used | Role in the dashboard |
| --- | --- | --- |
| [Open-Meteo forecast API](https://open-meteo.com/en/docs) | Hourly visibility, weather code, temperature, dew point, humidity, low cloud, wind, and precipitation | Default on-demand forecast for map selections. Also delivers NOAA HRRR, RRFS, and GFS and ECMWF IFS for the scheduled 94127 calculation. [NOAA models](https://open-meteo.com/en/docs/gfs-api) · [ECMWF models](https://open-meteo.com/en/docs/ecmwf-api) |
| [National Weather Service API](https://www.weather.gov/documentation/services-web-api) | Hourly point forecasts, gridded weather guidance, and active fog alerts | Supplies scheduled guidance and the on-demand fallback. The fallback scores hourly text at 97 for dense fog, 57 for patchy or isolated fog, 83 for other fog, and 18 when a description has no fog mention. Alerts are shown separately. |
| [NOAA Aviation Weather Center](https://aviationweather.gov/data/api/) | METAR airport reports from San Francisco International, Oakland, San Carlos, and Half Moon Bay | Shows observed visibility and weather at each airport. The two qualifying stations can also influence the scheduled near-term score as described above. |
| [NOAA National Data Buoy Center](https://www.ndbc.noaa.gov/station_page.php?station=46026) | Offshore wind and water temperature from station 46026 | Regional conditions shown alongside the forecast. |
| [USGS The National Map](https://www.usgs.gov/programs/national-geospatial-program/national-map) | Topographic overview and map tiles | Geographic context for choosing a point. The bundled overview is served with the site. |

## Refreshes and missing data

- **Scheduled snapshot.** GitHub Actions generates and publishes `forecast.json` at 1:17 AM, 7:17 AM, 1:17 PM, and 7:17 PM Pacific time. The generator requires at least 24 scored hours and at least one scored hour in the first three slots. If coverage falls below that threshold, deployment stops and the previously published snapshot remains available. [GitHub Actions workflow](../.github/workflows/forecast.yml)
- **Forecast age.** The browser labels a scheduled snapshot overdue after nine hours, excludes expired hours, and uses the on-demand path when the snapshot has no unexpired hours. For on-demand Open-Meteo data, the displayed retrieval time is when the page fetched the results. NWS fallback data carries the NWS update time. [Dashboard loading code](../site/assets/app.js)
- **Missing feeds.** The sources panel shows which feeds were available. If both on-demand forecast providers fail, the dashboard offers a retry and links to the official NWS point forecast. The fallback can provide a fog score when a numeric visibility estimate is unavailable. [Point forecast implementation](../site/assets/point-forecast.js)

Read the **score** as a summary of the evidence for surface fog and the **visibility field** as a model estimate for the selected hour. The airport reports are observations at their own locations and timestamps. Near a coastline or ridge, the actual fog boundary can fall anywhere within the area represented by a forecast grid cell.
