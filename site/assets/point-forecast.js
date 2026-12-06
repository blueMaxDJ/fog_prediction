"use strict";

async function fetchJson(url, signal) {
  const response = await fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]), cache: "no-cache",
  });
  if (!response.ok) throw new Error("Weather service returned HTTP " + response.status);
  return response.json();
}

function pointRisk(score) {
  if (score == null) return "unavailable";
  return score >= 70 ? "high" : score >= 35 ? "moderate" : "low";
}

// Apply the single-model signals used by the scheduled forecast.
function modelSignal(visibility, humidity, spread, cloud, wind, rain, code) {
  const reducedVisibility = visibility != null && (rain ?? 0) < 0.8;
  if ([45, 48].includes(code) || (reducedVisibility && visibility <= 1000)) {
    return [88, "The model indicates fog or visibility near ½ mile."];
  }
  if (reducedVisibility && visibility <= 3200) return [64, "The model indicates reduced surface visibility."];
  const saturated = humidity >= 95 || (spread != null && spread <= 2);
  const moist = humidity >= 90 || (spread != null && spread <= 4);
  if (saturated && cloud >= 65) return [43, "Near-saturated air and low cloud favor patchy fog."];
  if (moist && (cloud >= 65 || (wind != null && wind < 6))) return [33, "Moist air near the surface favors patchy fog."];
  if ([visibility, humidity, spread, code].every(value => value == null)) return [null, "No usable forecast data for this hour."];
  return [14, "The model shows few surface fog signals."];
}

async function modelPoint(lat, lon, signal) {
  const params = new URLSearchParams({
    latitude: lat, longitude: lon, timeformat: "unixtime", forecast_hours: 48,
    temperature_unit: "fahrenheit", wind_speed_unit: "mph", cell_selection: "land",
    hourly: "temperature_2m,dew_point_2m,relative_humidity_2m,cloud_cover_low,visibility,wind_speed_10m,wind_direction_10m,precipitation,weather_code",
  });
  const { hourly } = await fetchJson("https://api.open-meteo.com/v1/forecast?" + params, signal);
  const hours = hourly.time.map((epoch, i) => {
    const value = key => hourly[key]?.[i] ?? null;
    const temp = value("temperature_2m"), dew = value("dew_point_2m"), humidity = value("relative_humidity_2m");
    const meters = value("visibility"), cloud = value("cloud_cover_low"), wind = value("wind_speed_10m");
    const spread = temp != null && dew != null ? temp - dew : null;
    const [score, reason] = modelSignal(meters, humidity, spread, cloud, wind, value("precipitation"), value("weather_code"));
    return {
      time: new Date(epoch * 1000).toISOString(), score, risk: pointRisk(score), reason,
      visibility_mi: meters == null ? null : meters / 1609.344, visibility_model: meters == null ? null : "model",
      temp_f: temp, dew_f: dew, humidity, wind_mph: wind, wind_deg: value("wind_direction_10m"), low_cloud: cloud,
    };
  });
  if (!hours.some(hour => hour.score != null && Date.parse(hour.time) + hourMs > Date.now())) {
    throw new Error("No current model hours");
  }
  return {
    generated_at: new Date().toISOString(), hours, method: "model",
    sources: { model: { name: "Open-Meteo", role: "Hourly model forecast for the selected coordinates", url: "https://open-meteo.com/", available: true } },
  };
}

function nwsUrl(lat, lon) {
  return "https://forecast.weather.gov/MapClick.php?" + new URLSearchParams({ lat, lon });
}

async function nwsPoint(lat, lon, signal) {
  const { properties } = await fetchJson("https://api.weather.gov/points/" + lat + "," + lon, signal);
  const result = await fetchJson(properties.forecastHourly, signal);
  const hours = result.properties.periods.filter(p => Date.parse(p.endTime) > Date.now()).slice(0, 48).map(p => {
    const statement = p.shortForecast || "";
    const fog = /\bfog\b/i.test(statement);
    const score = !statement ? null : !fog ? 18 : /dense/i.test(statement) ? 97 : /patchy|isolated/i.test(statement) ? 57 : 83;
    const wind = (p.windSpeed || "").match(/^(\d+) mph$/);
    return {
      time: p.startTime, score, risk: pointRisk(score), nws_forecast: statement,
      reason: fog ? "NWS forecasts " + statement.toLowerCase() + "." :
        statement ? "The NWS hourly outlook shows few fog signals." : "Hourly guidance is unavailable.",
      temp_f: p.temperature == null ? null : p.temperatureUnit === "C" ? p.temperature * 1.8 + 32 : p.temperature,
      humidity: p.relativeHumidity?.value, wind_mph: wind ? Number(wind[1]) : null,
    };
  });
  if (!hours.some(hour => hour.score != null)) throw new Error("No current NWS periods");
  return {
    hours, method: "nws", generated_at: result.properties.updateTime,
    sources: { nws: { name: "National Weather Service", role: "Hourly point forecast", url: nwsUrl(lat, lon), available: true } },
  };
}

async function pointForecast(lat, lon, signal) {
  const alertUrl = "https://api.weather.gov/alerts/active?point=" + lat + "," + lon;
  const alertRequest = fetchJson(alertUrl, signal).then(({ features }) =>
    features.map(f => f.properties).filter(p => /fog/i.test(p.event))
      .map(p => ({ event: p.event, headline: p.headline, ends: p.ends || p.expires }))
  ).catch(() => null);
  let forecast;
  try {
    forecast = await modelPoint(lat, lon, signal);
  } catch (error) {
    if (signal.aborted) throw error;
    forecast = await nwsPoint(lat, lon, signal);
    forecast.sources.model = { name: "Open-Meteo", role: "Hourly model forecast", url: "https://open-meteo.com/", available: false };
  }
  const alerts = await alertRequest;
  forecast.alerts = alerts || [];
  forecast.sources.alerts = { name: "NWS weather alerts", role: "Official notices for this point", url: alertUrl, available: alerts != null };
  return forecast;
}
