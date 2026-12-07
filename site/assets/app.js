"use strict";

const $ = (id) => document.getElementById(id);
const pacific = "America/Los_Angeles";
const hourMs = 60 * 60 * 1000;
const dateTime = new Intl.DateTimeFormat("en-US", {
  timeZone: pacific, weekday: "short", month: "short", day: "numeric",
  hour: "numeric", minute: "2-digit", timeZoneName: "short",
});
const axisTime = new Intl.DateTimeFormat("en-US", {
  timeZone: pacific, hour: "numeric",
});
const riskLabels = {
  low: "Low fog potential", moderate: "Moderate fog potential", high: "High fog potential",
  unavailable: "Forecast unavailable",
};
let data;
let hours;
let chartHours = [];
let range = 24;

function text(id, value) {
  $(id).textContent = value;
}

function element(tag, content, className) {
  const node = document.createElement(tag);
  if (content !== undefined) node.textContent = content;
  if (className) node.className = className;
  return node;
}

function timeLabel(value) {
  return dateTime.format(new Date(value));
}

function unit(value, suffix) {
  return value == null ? "—" : `${Math.round(value)}${suffix}`;
}

function visibility(value) {
  if (value == null) return "—";
  if (value < 0.1) return "<0.1 mi";
  return `${Number(value.toFixed(1))} mi`;
}

function wind(speed, degrees) {
  if (speed == null) return "—";
  if (speed === 0) return "Calm";
  const compass = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  const direction = degrees == null ? "" : ` ${compass[Math.round(degrees / 45) % 8]}`;
  return `${Math.round(speed)} mph${direction}`;
}

function riskText(hour) {
  return hour.score == null ? riskLabels.unavailable : `${riskLabels[hour.risk]} · ${hour.score}/100`;
}

function renderSummary() {
  const current = hours[0];
  $("summary").dataset.risk = current.risk;
  text("current-time", `CURRENT HOUR · ${timeLabel(current.time)}`);
  text("current-title", riskLabels[current.risk]);
  text("current-reason", current.reason);
  text("current-visibility", visibility(current.visibility_mi));
  const model = data.sources[current.visibility_model];
  text("current-vis-source", model ? model.name : "Model data unavailable");

  const available = hours.slice(0, 24).filter((hour) => hour.score != null);
  const peak = available.reduce((highest, hour) => !highest || hour.score > highest.score ? hour : highest, null);
  text("peak-risk", peak ? riskLabels[peak.risk] : "Unavailable");
  text("peak-time", peak ? `${timeLabel(peak.time)} · ${peak.score}/100` : "");
}

function renderSutro(hour) {
  const fog = hour?.risk === "moderate" || hour?.risk === "high";
  const photo = $("sutro-image");
  const src = fog ? "./assets/sutro-fog.webp" : "./assets/sutro-clear.webp";
  if (photo.getAttribute("src") !== src) {
    photo.src = src;
    photo.alt = fog ? "Sutro Tower rising above fog at dawn" : "Sutro Tower above San Francisco rooftops at dawn";
  }
  text("sutro-hour", hour ? `${timeLabel(hour.time)} · ${riskLabels[hour.risk]}` : "");
}

function selectHour(index, focus = false) {
  const hour = chartHours[index];
  [...$("bars").children].forEach((bar, position) => {
    const selected = index === position;
    bar.setAttribute("aria-pressed", selected);
    bar.tabIndex = selected ? 0 : -1;
    if (selected && focus) bar.focus();
  });
  text("selected-time", timeLabel(hour.time));
  text("selected-risk", riskText(hour));
  text("selected-reason", hour.reason);
  const nwsSummary = $("selected-nws");
  nwsSummary.hidden = !hour.nws_forecast || hour.reason.startsWith("NWS forecasts ");
  nwsSummary.textContent = hour.nws_forecast ? `NWS hourly outlook · ${hour.nws_forecast}` : "";
  text("selected-visibility", visibility(hour.visibility_mi));
  text("selected-humidity", unit(hour.humidity, "%"));
  text("selected-temp", unit(hour.temp_f, "°F"));
  text("selected-wind", wind(hour.wind_mph, hour.wind_deg));
  if (!$("sutro").hidden) renderSutro(hour);
}

function renderOutlook() {
  chartHours = hours.slice(0, range);
  const bars = $("bars");
  bars.style.setProperty("--count", chartHours.length);
  bars.replaceChildren(...chartHours.map((hour, index) => {
    const bar = element("button", undefined, `bar ${hour.risk}`);
    bar.type = "button";
    bar.dataset.hour = index;
    bar.setAttribute("aria-label", `${timeLabel(hour.time)}. ${riskText(hour)}`);
    bar.title = `${timeLabel(hour.time)} · ${riskText(hour)}`;
    bar.style.setProperty("--score", `${hour.score || 0}%`);
    bar.append(element("i"));
    return bar;
  }));
  const stops = Math.min(6, chartHours.length);
  $("axis-x").replaceChildren(...Array.from({ length: stops }, (_, index) => {
    const hour = chartHours[Math.round(index * (chartHours.length - 1) / Math.max(1, stops - 1))];
    return element("span", axisTime.format(new Date(hour.time)));
  }));
  $("hours").replaceChildren(...chartHours.map((hour) => {
    const row = element("tr");
    const heading = element("th", timeLabel(hour.time));
    heading.scope = "row";
    row.append(heading, ...[
      riskText(hour), visibility(hour.visibility_mi), unit(hour.humidity, "%"),
      `${unit(hour.temp_f, "°F")} / ${unit(hour.dew_f, "°F")}`, unit(hour.low_cloud, "%"),
    ].map((value) => element("td", value)));
    return row;
  }));
  selectHour(0);
}

function renderAlerts() {
  const alerts = data.alerts.filter((alert) => !alert.ends || Date.parse(alert.ends) > Date.now());
  const box = $("alerts");
  box.replaceChildren();
  box.hidden = true;
  if (!alerts.length) return;
  for (const alert of alerts) {
    const label = alert.headline || alert.event;
    box.append(element("p", label));
  }
  const link = element("a", "Check official NWS alerts");
  link.href = data.sources.alerts.url;
  box.append(link);
  box.hidden = false;
}

function reportTime(value) {
  const age = Date.now() - Date.parse(value);
  const time = element("time", `${timeLabel(value)}${age > 6 * hourMs ? " · older report" : ""}`);
  time.dateTime = value;
  return time;
}

function renderStations() {
  const cards = data.airports.map((airport) => {
    const card = element("article", undefined, "station");
    const conditions = airport.fog ? "Fog reported" : airport.mist ? "Mist reported" :
      airport.weather ? `METAR ${airport.weather}` : "No weather code";
    const measured = airport.visibility == null ? "Visibility unavailable" :
      `${airport.visibility.replace("P6", "6+")} mi visibility`;
    card.append(
      element("p", airport.station, "eyebrow"),
      element("h3", airport.name),
      element("p", measured, "value"),
      element("p", conditions, "caption"),
      reportTime(airport.observed_at),
    );
    return card;
  });
  if (!cards.length) cards.push(element("p", "Airport reports unavailable.", "station"));
  const card = element("article", undefined, "station");
  card.append(element("p", "NDBC 46026", "eyebrow"), element("h3", "Offshore buoy"));
  if (data.buoy) {
    const water = data.buoy.water_f == null ? "Water temperature unavailable" :
      `${unit(data.buoy.water_f, "°F")} water`;
    const windReport = data.buoy.wind_mph == null ? "Wind unavailable" :
      `Wind ${wind(data.buoy.wind_mph, data.buoy.wind_deg)}`;
    card.append(
      element("p", water, "value"),
      element("p", windReport, "caption"),
      reportTime(data.buoy.observed_at),
    );
  } else {
    card.append(element("p", "Buoy report unavailable.", "caption"));
  }
  $("station-grid").replaceChildren(...cards, card);
}

function renderSources() {
  $("source-list").replaceChildren(...Object.values(data.sources).map((source) => {
    const row = element("li");
    const description = element("div");
    const link = element("a", source.name);
    link.href = source.url;
    const status = source.available ? "Available" : "Unavailable";
    description.append(link, element("p", source.role));
    row.append(description, element("span", status, `source-status${source.available ? "" : " missing"}`));
    return row;
  }));
}

const snapshot = fetch("./forecast.json", { cache: "no-cache", signal: AbortSignal.timeout(10000) })
  .then(response => response.ok ? response.json() : null).catch(() => null);
let pending;

async function load(lat, lon, label) {
  pending?.abort();
  const request = new AbortController();
  pending = request;
  const atDefault = lat === defaultLocation[0] && lon === defaultLocation[1];
  $("dashboard").hidden = true;
  $("sutro").hidden = !atDefault;
  $("sutro-outlook").hidden = true;
  if (atDefault) renderSutro(null);
  $("status").classList.remove("warning");
  const location = label === "Selected point" ? lat + ", " + lon : label;
  text("status", "Loading the forecast for " + location + "…");
  try {
    const currentHours = forecast => forecast?.hours.filter(hour => Date.parse(hour.time) + hourMs > Date.now()) ?? [];
    const saved = atDefault ? await snapshot : null;
    if (request.signal.aborted) return;
    let forecast = saved;
    if (!currentHours(saved).length) {
      const [point, regional] = await Promise.all([pointForecast(lat, lon, request.signal), snapshot]);
      if (request.signal.aborted) return;
      forecast = point;
      forecast.airports = regional?.airports ?? [];
      forecast.buoy = regional?.buoy;
      for (const key of ["metar", "buoy"]) {
        if (regional?.sources?.[key]) forecast.sources[key] = regional.sources[key];
      }
    }
    hours = currentHours(forecast);
    if (!hours.length) throw new Error("Forecast has expired");
    data = forecast;
    const stale = Date.now() - Date.parse(data.generated_at) > (data.method === "nws" ? 24 : 9) * hourMs;
    const verb = data.method === "model" ? "Retrieved" : "Updated";
    const sources = Object.values(data.sources);
    const feeds = sources.filter(source => source.available).length + "/" + sources.length + " feeds available";
    text("status", location + " · " + (stale ? "Update overdue · " : "") + verb + " " + timeLabel(data.generated_at) + " · " + feeds);
    $("status").classList.toggle("warning", stale);
    text("update-method", data.method ? "Point forecast requested for the selected coordinates." :
      "Scheduled daily at 1:17, 7:17, 13:17 and 19:17 Pacific time.");
    const methods = {
      model: "Open-Meteo provides hourly model data for the land grid cell serving this point. The index uses visibility, fog weather codes, moisture, low cloud and wind.",
      nws: "The model feed is unavailable. This outlook uses the National Weather Service hourly forecast for this point, with higher scores for explicit fog forecasts.",
    };
    text("forecast-method", (methods[data.method] ||
      "The index combines modeled visibility, moisture, low cloud and wind with NWS fog forecasts. Recent fog at San Francisco International or Half Moon Bay can raise the near-term estimate.") +
      " Scores range from 0 to 100 and have no historical probability calibration.");
    renderSummary();
    renderOutlook();
    renderAlerts();
    renderStations();
    renderSources();
    $("dashboard").hidden = false;
    $("sutro-outlook").hidden = !atDefault;
  } catch (error) {
    if (request.signal.aborted) return;
    const link = element("a", "Check the NWS forecast");
    link.href = nwsUrl(lat, lon);
    const retry = element("button", "Try again", "retry");
    retry.type = "button";
    retry.onclick = () => load(lat, lon, label);
    $("status").replaceChildren("The forecast for " + location + " is unavailable. ", link, " or ", retry, ".");
    $("status").classList.add("warning");
  }
}

document.querySelector(".range").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-range]");
  if (!button || !hours || !hours.length) return;
  range = Number(button.dataset.range);
  for (const option of document.querySelectorAll(".range button")) {
    option.setAttribute("aria-pressed", option === button);
  }
  renderOutlook();
});

$("bars").addEventListener("click", (event) => {
  const bar = event.target.closest("button[data-hour]");
  if (bar) selectHour(Number(bar.dataset.hour));
});

$("bars").addEventListener("keydown", (event) => {
  const index = Number(event.target.dataset.hour);
  if (!Number.isInteger(index)) return;
  const next = {
    ArrowLeft: index - 1,
    ArrowRight: index + 1,
    Home: 0,
    End: chartHours.length - 1,
  }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  selectHour(Math.max(0, Math.min(chartHours.length - 1, next)), true);
});

initLocations(load);
