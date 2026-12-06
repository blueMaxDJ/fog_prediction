"use strict";

const places = new Map([
  ["San Francisco · 94127", [37.7360, -122.4572]],
  ["San Francisco", [37.7749, -122.4194]],
  ["Daly City", [37.6879, -122.4702]],
  ["South San Francisco", [37.6547, -122.4077]],
  ["Pacifica", [37.6138, -122.4869]],
  ["San Bruno", [37.6305, -122.4111]],
  ["Millbrae", [37.5985, -122.3872]],
  ["Burlingame", [37.5841, -122.3661]],
  ["San Mateo", [37.5630, -122.3255]],
  ["Half Moon Bay", [37.4636, -122.4286]],
  ["Foster City", [37.5585, -122.2711]],
  ["Belmont", [37.5202, -122.2758]],
  ["San Carlos", [37.5072, -122.2605]],
  ["Redwood City", [37.4852, -122.2364]],
  ["Menlo Park", [37.4530, -122.1817]],
  ["Palo Alto", [37.4419, -122.1430]],
  ["Mountain View", [37.3861, -122.0839]],
  ["Sunnyvale", [37.3688, -122.0363]],
  ["Cupertino", [37.3230, -122.0322]],
  ["Santa Clara", [37.3541, -121.9552]],
  ["San Jose", [37.3382, -121.8863]],
]);
const defaultLocation = places.values().next().value;

// An operational outline of the west shore, Coastside and San Jose area.
const coverage = [
  [37.817, -122.525], [37.817, -122.39], [37.788, -122.377],
  [37.715, -122.363], [37.674, -122.375], [37.657, -122.362],
  [37.62, -122.348], [37.609, -122.33], [37.59, -122.327],
  [37.577, -122.24], [37.533, -122.19], [37.502, -122.10],
  [37.477, -122.085], [37.461, -122.03], [37.472, -121.97],
  [37.457, -121.915], [37.465, -121.86], [37.412, -121.74],
  [37.32, -121.695], [37.215, -121.70], [37.165, -121.775],
  [37.19, -121.92], [37.22, -122.07], [37.24, -122.16],
  [37.18, -122.27], [37.16, -122.378], [37.26, -122.428],
  [37.36, -122.428], [37.45, -122.463], [37.495, -122.51],
  [37.54, -122.538], [37.615, -122.512], [37.68, -122.512],
];

function inCoverage(lat, lon) {
  let inside = false;
  for (let i = 0, j = coverage.length - 1; i < coverage.length; j = i++) {
    const [y1, x1] = coverage[i];
    const [y2, x2] = coverage[j];
    if ((y1 > lat) !== (y2 > lat) && lon < (x2 - x1) * (lat - y1) / (y2 - y1) + x1) {
      inside = !inside;
    }
  }
  return inside;
}

function initLocations(onSelect) {
  const map = L.map("map", {
    zoomSnap: 0.25, scrollWheelZoom: false, doubleClickZoom: false,
    maxBounds: [[37.05, -122.9], [38, -121.55]], maxBoundsViscosity: 1,
    minZoom: 8, maxZoom: 16,
  });
  map.zoomControl.setPosition("topright");
  const overview = [[37.149887, -122.82], [37.900112, -121.60]];
  const credit = '<a href="https://www.usgs.gov/programs/national-geospatial-program/national-map">USGS The National Map</a>';
  const basemap = L.imageOverlay("./assets/peninsula.jpg", overview, {
    attribution: credit, pane: "tilePane", zIndex: 3,
  }).addTo(map);
  L.tileLayer("https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}", {
    maxZoom: 16, zIndex: 2,
  }).addTo(map);
  L.polygon(coverage, {
    color: "#286765", weight: 1.5, dashArray: "5 4", fillColor: "#528a77", fillOpacity: 0.08,
    interactive: false,
  }).addTo(map);
  function showPeninsula() {
    map.fitBounds([[37.29, -122.52], [37.817, -121.84]], { padding: [18, 20] });
  }
  showPeninsula();
  const labels = L.layerGroup().addTo(map);
  for (const name of ["San Francisco", "Half Moon Bay", "San Mateo", "Palo Alto", "San Jose"]) {
    L.tooltip({ permanent: true, interactive: false, direction: "center", className: "town-label" })
      .setLatLng(places.get(name)).setContent(name).addTo(labels);
  }
  map.on("zoomend", () => {
    basemap.setZIndex(map.getZoom() < 11 ? 3 : 1);
    if (map.getZoom() < 11) labels.addTo(map);
    else map.removeLayer(labels);
  });

  const marker = L.circleMarker(defaultLocation, {
    radius: 8, weight: 3, color: "#fff", fillColor: "#105758", fillOpacity: 1, interactive: false,
  }).addTo(map);
  map.on("resize", () => {
    if (map.getZoom() < 11) showPeninsula();
    if (!map.getBounds().contains(marker.getLatLng())) map.panTo(marker.getLatLng());
  });
  const input = document.getElementById("location-input");
  const message = document.getElementById("location-error");
  const suggestions = document.getElementById("places");
  for (const name of places.keys()) suggestions.append(new Option(name, name));

  function choose(latitude, longitude) {
    const lat = Number(latitude.toFixed(4));
    const lon = Number(longitude.toFixed(4));
    if (!inCoverage(lat, lon)) {
      message.textContent = "Choose a point inside the outlined Peninsula area.";
      return;
    }
    const place = [...places].find(([, point]) => lat === point[0] && lon === point[1]);
    const label = place ? place[0] : "Selected point";
    message.textContent = "";
    input.value = "";
    marker.setLatLng([lat, lon]);
    if (!map.getBounds().pad(-0.08).contains([lat, lon])) map.panTo([lat, lon]);
    document.getElementById("place-name").textContent = label;
    document.getElementById("place-coordinates").textContent = lat.toFixed(4) + "° N, " + Math.abs(lon).toFixed(4) + "° W";
    const url = new URL(window.location.href);
    url.searchParams.set("lat", lat);
    url.searchParams.set("lon", lon);
    window.history.replaceState(null, "", url);
    onSelect(lat, lon, label);
  }
  map.on("click", ({ latlng }) => choose(latlng.lat, latlng.lng));
  document.getElementById("location-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const value = input.value.trim();
    if (value === "94127") return choose(...defaultLocation);
    const place = [...places].find(([name]) => name.toLowerCase() === value.toLowerCase());
    if (place) return choose(...place[1]);
    const coords = value.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (coords) return choose(Number(coords[1]), Number(coords[2]));
    message.textContent = "Pick a city from the list or enter coordinates like 37.44, -122.16.";
  });
  const params = new URLSearchParams(window.location.search);
  const point = [Number(params.get("lat")), Number(params.get("lon"))];
  choose(...(inCoverage(...point) ? point : defaultLocation));
}
