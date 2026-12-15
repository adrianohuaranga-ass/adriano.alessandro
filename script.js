const map = L.map("map", {
  zoomControl: false,
  scrollWheelZoom: true,
  preferCanvas: true,
}).setView([-13.5, -71.97], 6);

L.control.zoom({ position: "topright" }).addTo(map);

const baseMaps = {
  osm: L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }),
  light: L.tileLayer(
    "https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png",
    {
      maxZoom: 20,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
    },
  ),
};

let activeBaseMap = baseMaps.osm.addTo(map);
let cuscoLayer;
let districtsLayer;
let cuscoBounds;
let cuscoGeometries = [];

const status = document.getElementById("map-status-text");
const statusContainer = document.querySelector(".map-status");
const cuscoToggle = document.getElementById("cusco-toggle");
const districtsToggle = document.getElementById("districts-toggle");
const susceptibilityToggle = document.getElementById("susceptibility-toggle");
const settlementsToggle = document.getElementById("settlements-toggle");
const healthToggle = document.getElementById("health-toggle");
const schoolsToggle = document.getElementById("schools-toggle");
const lakesToggle = document.getElementById("lakes-toggle");
const firmsToggle = document.getElementById("firms-toggle");
const firmsSourceSelect = document.getElementById("firms-source");
const firmsDaysSelect = document.getElementById("firms-days");
const firmsConfidenceSelect = document.getElementById("firms-confidence");
const firmsRefreshButton = document.getElementById("firms-refresh");
const firmsStatus = document.getElementById("firms-status");
const coordinates = document.getElementById("coordinates");
const basemapSelect = document.getElementById("basemap-select");
const exportStatisticsButton = document.getElementById("export-statistics");
const singleYearButton = document.getElementById("show-single-year");
const yearComparisonButton = document.getElementById("show-year-comparison");
const layerLoadErrors = [];
const yearInputs = document.querySelectorAll('input[name="severity-year"]');
const localFirmsProxyUrl = ["localhost", "127.0.0.1"].includes(
  window.location.hostname,
)
  ? `${window.location.protocol}//${window.location.hostname}:8787`
  : "";
const firmsProxyUrl = String(
  window.CUSCO_FIRMS_PROXY_URL || localFirmsProxyUrl,
).replace(/\/+$/, "");
const firmsRefreshInterval = 15 * 60 * 1000;
const severityClasses = [
  { key: "no quemado", label: "No quemado", color: "#7a8c78" },
  { key: "severidad baja", label: "Severidad baja", color: "#d7a91c" },
  { key: "severidad moderada", label: "Severidad moderada", color: "#db6b24" },
  { key: "severidad alta", label: "Severidad alta", color: "#ad3d32" },
];
const hotspotIconSvg = `
  <svg viewBox="0 0 24 30" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
    <path
      d="M12 1C9.4 5.9 5 8.7 5 15.9c0 6.7 3.1 11.1 7 11.1s7-4.4 7-11.1C19 9 14.3 5.7 12 1Z"
      fill="#ed542f"
      stroke="#712b21"
      stroke-width="1.5"
      stroke-linejoin="round"
    />
    <path
      d="M12 14c-1.5 2-3 3.1-3 5.4 0 2.2 1.3 3.8 3 3.8s3-1.6 3-3.8c0-2.2-1.5-3.4-3-5.4Z"
      fill="#ffd166"
    />
  </svg>
`;
const severityYears = ["2019", "2022", "2024", "2026"];
const severityState = Object.fromEntries(
  severityYears.map((year) => [year, { stats: null, error: null }]),
);
const severitySummaryState = Object.fromEntries(
  severityYears.map((year) => [year, { stats: null, promise: null }]),
);
let activeSeverityYear = "2026";
let activeStatisticsView = "single";
let activeSeverityLayer;
let severityRequestController;
let severityLoadId = 0;
let comparisonLoadId = 0;
let firmsLayer;
let firmsRequestController;
let firmsRequestId = 0;
let firmsRefreshTimer;
let firmsLastRetrievedAt = 0;
let selectedDistrict;
let selectedDistrictLabel;
let cuscoDistrictKeys = new Set();
const cuscoDistrictProperties = new Map();
let susceptibilityLayer;
let susceptibilityRequestController;
let susceptibilityLoadId = 0;
let settlementsLayer;
let healthLayer;
let schoolsLayer;
let lakesLayer;
let resolveDistrictsReady;
const districtsReady = new Promise((resolve) => {
  resolveDistrictsReady = resolve;
});
let resolveCuscoReady;
const cuscoReady = new Promise((resolve) => {
  resolveCuscoReady = resolve;
});

function showFeatureDetails(properties, type) {
  const isDistrict = type === "district";
  document.getElementById("feature-type").textContent = isDistrict
    ? "DISTRITO"
    : "DEPARTAMENTO";
  document.getElementById("feature-name").textContent = isDistrict
    ? properties.DISTRITO || "Distrito"
    : properties.DEPARTAMEN || properties.name || "Cusco";
  document.getElementById("feature-detail-label").textContent = isDistrict
    ? "Provincia"
    : "Capital";
  document.getElementById("feature-capital").textContent = isDistrict
    ? properties.PROVINCIA || "No disponible"
    : properties.CAPITAL || "No disponible";
  document.getElementById("feature-source").textContent =
    properties.FUENTE || "No disponible";
}

function setStatus(message, isError) {
  status.textContent = message;
  statusContainer.classList.toggle("is-error", isError);
}

function refreshStatus() {
  if (layerLoadErrors.length > 0) {
    setStatus(layerLoadErrors.join(" · "), true);
    return;
  }

  if (!cuscoLayer || !districtsLayer) {
    setStatus("Cargando Cartografía Base…", false);
    return;
  }

  const activeState = activeSeverityYear
    ? severityState[activeSeverityYear]
    : null;
  if (activeState?.error) {
    setStatus(
      `No se pudo cargar el modelo de severidad ${activeSeverityYear}`,
      true,
    );
    return;
  }
  if (activeState && !activeState.stats) {
    setStatus(`Cargando Modelo de Severidad ${activeSeverityYear}…`, false);
    return;
  }

  const visibleLayers = [];
  if (cuscoToggle.checked) visibleLayers.push("Cusco");
  if (districtsToggle.checked) visibleLayers.push("Distritos");
  if (activeSeverityLayer) {
    visibleLayers.push(`Modelo ${activeSeverityYear}`);
  }
  if (firmsToggle.checked && firmsLayer) {
    visibleLayers.push("Focos FIRMS");
  }
  if (susceptibilityToggle.checked && susceptibilityLayer) {
    visibleLayers.push("Susceptibilidad");
  }
  if (settlementsToggle.checked && settlementsLayer) visibleLayers.push("Centros poblados");
  if (healthToggle.checked && healthLayer) visibleLayers.push("Centros de salud");
  if (schoolsToggle.checked && schoolsLayer) visibleLayers.push("Instituciones educativas");
  if (lakesToggle.checked && lakesLayer) visibleLayers.push("Lagos y lagunas");
  setStatus(
    visibleLayers.length > 0
      ? `Cartografía Base · ${visibleLayers.join(" + ")}`
      : "Cartografía Base oculta",
    false,
  );
}

function normalizeText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

function pointInRing(longitude, latitude, ring) {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const [currentLongitude, currentLatitude] = ring[index];
    const [previousLongitude, previousLatitude] = ring[previous];
    const crossesLatitude =
      (currentLatitude > latitude) !== (previousLatitude > latitude);
    if (
      crossesLatitude &&
      longitude <
        ((previousLongitude - currentLongitude) *
          (latitude - currentLatitude)) /
          (previousLatitude - currentLatitude) +
          currentLongitude
    ) {
      inside = !inside;
    }
  }
  return inside;
}

function pointInPolygon(longitude, latitude, rings) {
  return (
    rings.length > 0 &&
    pointInRing(longitude, latitude, rings[0]) &&
    !rings.slice(1).some((ring) => pointInRing(longitude, latitude, ring))
  );
}

function pointInCusco(longitude, latitude) {
  if (
    !cuscoBounds ||
    !cuscoBounds.contains([latitude, longitude])
  ) {
    return false;
  }

  return cuscoGeometries.some((geometry) => {
    if (geometry.type === "Polygon") {
      return pointInPolygon(longitude, latitude, geometry.coordinates);
    }
    if (geometry.type === "MultiPolygon") {
      return geometry.coordinates.some((polygon) =>
        pointInPolygon(longitude, latitude, polygon),
      );
    }
    return false;
  });
}

function getSusceptibilityStyle(properties) {
  const level = normalizeText(properties.Nivel_SCP);
  if (level.includes("muy alta")) {
    return { color: "#8f3028", fillColor: "#ad3d32" };
  }
  if (level.includes("alta")) {
    return { color: "#b8551c", fillColor: "#db6b24" };
  }
  if (level.includes("media")) {
    return { color: "#b28e14", fillColor: "#d7a91c" };
  }
  return { color: "#647663", fillColor: "#7a8c78" };
}

function getSeverityClass(properties) {
  const className =
    properties.Clasificac ||
    properties.Class_name ||
    properties.Clase ||
    properties.clase ||
    "";
  const normalized = normalizeText(className);
  return severityClasses.find((item) => item.key === normalized);
}

function getAreaHectares(properties) {
  const value = Number(properties.Area ?? properties.area_ha ?? properties.AREA_HA);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function getConfidenceCategory(confidence) {
  const value = String(confidence ?? "").trim().toLowerCase();
  if (["h", "high", "alta"].includes(value)) return "high";
  if (["n", "nominal"].includes(value)) return "nominal";
  if (["l", "low", "baja"].includes(value)) return "low";

  const numericConfidence = Number(value.replace(/%$/, ""));
  if (value && Number.isFinite(numericConfidence)) {
    if (numericConfidence >= 80) return "high";
    if (numericConfidence >= 30) return "nominal";
    return "low";
  }
  return "unknown";
}

function formatConfidence(confidence) {
  const labels = {
    high: "Alta",
    nominal: "Nominal",
    low: "Baja",
    unknown: "No disponible",
  };
  const category = getConfidenceCategory(confidence);
  const rawValue = String(confidence ?? "").trim();
  return category === "unknown"
    ? rawValue || labels.unknown
    : `${labels[category]}${rawValue ? ` (${rawValue})` : ""}`;
}

function buildDistrictStats(features) {
  const areas = new Map();
  const geometryFallbacks = new Set();
  for (const feature of features) {
    const properties = feature.properties || {};
    const districtKey = normalizeText(properties.DISTRITO);
    const severityClass = getSeverityClass(properties);
    if (!districtKey || !cuscoDistrictKeys.has(districtKey) || !severityClass) {
      continue;
    }

    if (!areas.has(districtKey)) {
      areas.set(districtKey, new Map());
    }
    const districtStats = areas.get(districtKey);
    districtStats.set(
      severityClass.key,
      (districtStats.get(severityClass.key) || 0) +
        getAreaHectares(properties),
    );
    if (properties.areaSource === "geometry") {
      geometryFallbacks.add(districtKey);
    }
  }
  return { areas, geometryFallbacks };
}

function formatArea(value) {
  return new Intl.NumberFormat("es-PE", {
    maximumFractionDigits: 2,
  }).format(value);
}

function updateSelectedDistrict(properties) {
  selectedDistrict = normalizeText(properties.DISTRITO);
  selectedDistrictLabel = properties.DISTRITO || "Distrito seleccionado";
  showFeatureDetails(
    cuscoDistrictProperties.get(selectedDistrict) || properties,
    "district",
  );
  if (activeStatisticsView === "comparison") {
    selectStatisticsView("comparison");
  } else {
    renderStatisticsView();
  }
}

function renderSeverityChart() {
  const chartMessage = document.getElementById("chart-message");
  const chartCard = document.getElementById("chart-card");
  exportStatisticsButton.disabled = true;
  const state = activeSeverityYear
    ? severityState[activeSeverityYear]
    : null;
  document.getElementById("chart-year").textContent =
    activeSeverityYear || "Sin año";

  if (!state) {
    chartCard.hidden = true;
    chartMessage.hidden = false;
    chartMessage.textContent =
      "Activa un año del modelo de severidad para ver sus estadísticas.";
    return;
  }

  if (!selectedDistrict) {
    chartCard.hidden = true;
    chartMessage.hidden = false;
    chartMessage.textContent =
      "Selecciona un distrito del mapa para ver el área por clase (ha).";
    return;
  }

  if (!state.stats) {
    chartCard.hidden = true;
    chartMessage.hidden = false;
    chartMessage.textContent = state.error
      ? `No se pudieron cargar las estadísticas de ${activeSeverityYear}.`
      : `Cargando estadísticas de ${activeSeverityYear}…`;
    return;
  }

  const districtStats = state.stats.areas.get(selectedDistrict);
  const values = severityClasses.map((item) => ({
    ...item,
    area: districtStats?.get(item.key) || 0,
  }));
  const total = values.reduce((sum, item) => sum + item.area, 0);

  if (total <= 0) {
    chartCard.hidden = true;
    chartMessage.hidden = false;
    chartMessage.textContent =
      `No hay áreas mayores que 0 ha para ${selectedDistrictLabel} en ${activeSeverityYear}.`;
    return;
  }

  chartCard.hidden = false;
  chartMessage.hidden = true;
  exportStatisticsButton.disabled = false;
  document.getElementById("chart-district").textContent =
    selectedDistrictLabel;
  document.getElementById("chart-total").textContent = formatArea(total);
  const chartNote = document.getElementById("chart-note");
  chartNote.hidden = !state.stats.geometryFallbacks.has(selectedDistrict);
  chartNote.textContent =
    "Algunas áreas se calcularon desde la geometría porque el campo del archivo estaba en cero.";

  const svg = document.getElementById("severity-chart");
  svg.replaceChildren();
  const title = document.createElementNS("http://www.w3.org/2000/svg", "title");
  title.textContent =
    `Área por clase de severidad para ${selectedDistrictLabel}, ${activeSeverityYear}`;
  svg.append(title);

  let startAngle = -Math.PI / 2;
  for (const item of values) {
    if (item.area <= 0) continue;

    const sliceAngle = (item.area / total) * Math.PI * 2;
    if (sliceAngle >= Math.PI * 2 - 0.0001) {
      const circle = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "circle",
      );
      circle.setAttribute("class", "chart-segment");
      circle.setAttribute("cx", "60");
      circle.setAttribute("cy", "60");
      circle.setAttribute("r", "52");
      circle.setAttribute("fill", item.color);
      svg.append(circle);
    } else {
      const endAngle = startAngle + sliceAngle;
      const startX = 60 + 52 * Math.cos(startAngle);
      const startY = 60 + 52 * Math.sin(startAngle);
      const endX = 60 + 52 * Math.cos(endAngle);
      const endY = 60 + 52 * Math.sin(endAngle);
      const largeArc = sliceAngle > Math.PI ? 1 : 0;
      const path = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "path",
      );
      path.setAttribute("class", "chart-segment");
      path.setAttribute(
        "d",
        `M 60 60 L ${startX} ${startY} A 52 52 0 ${largeArc} 1 ${endX} ${endY} Z`,
      );
      path.setAttribute("fill", item.color);
      svg.append(path);
      startAngle = endAngle;
    }
  }

  const legend = document.getElementById("chart-legend");
  legend.replaceChildren();
  for (const item of values) {
    const row = document.createElement("li");
    const swatch = document.createElement("i");
    swatch.style.backgroundColor = item.color;
    const label = document.createElement("span");
    label.textContent = item.label;
    const amount = document.createElement("strong");
    amount.textContent = `${formatArea(item.area)} ha`;
    row.append(swatch, label, amount);
    legend.append(row);
  }
}

function loadSeveritySummary(year) {
  const state = severitySummaryState[year];
  if (state.stats) return Promise.resolve(state.stats);
  if (state.promise) return state.promise;

  state.promise = fetchGeoJSON(
    `data/Modelos_de_Severidad/estadisticas/${year}.json`,
  )
    .then((summary) => {
      if (summary.year !== year || !summary.districts) {
        throw new Error(`El resumen de estadísticas de ${year} no es válido.`);
      }

      const areas = new Map();
      const geometryFallbacks = new Set();
      for (const [districtKey, district] of Object.entries(summary.districts)) {
        const districtAreas = new Map();
        for (const item of severityClasses) {
          const area = Number(district.areas?.[item.key] ?? 0);
          if (!Number.isFinite(area) || area < 0) {
            throw new Error(
              `Área no válida en el resumen de ${year} para ${district.name}.`,
            );
          }
          districtAreas.set(item.key, area);
        }
        areas.set(districtKey, districtAreas);
        if (district.geometryFallback) geometryFallbacks.add(districtKey);
      }

      state.stats = { areas, geometryFallbacks };
      return state.stats;
    })
    .catch((error) => {
      state.promise = null;
      throw error;
    });

  return state.promise;
}

function renderSeverityComparison() {
  const card = document.getElementById("comparison-card");
  const message = document.getElementById("comparison-message");
  const bars = document.getElementById("year-comparison-bars");
  const table = document.getElementById("comparison-table");
  const note = document.getElementById("comparison-note");
  exportStatisticsButton.disabled = true;
  document.getElementById("chart-card").hidden = true;
  document.getElementById("chart-message").hidden = true;

  if (!selectedDistrict) {
    card.hidden = false;
    message.hidden = false;
    message.textContent =
      "Selecciona un distrito del mapa para comparar los modelos por año.";
    return;
  }

  const missingYear = severityYears.find(
    (year) => !severitySummaryState[year].stats,
  );
  if (missingYear) {
    card.hidden = false;
    message.hidden = false;
    message.textContent = `Cargando estadísticas de ${missingYear}…`;
    return;
  }

  const yearlyValues = severityYears.map((year) => {
    const stats = severitySummaryState[year].stats;
    const districtStats = stats.areas.get(selectedDistrict);
    const values = severityClasses.map((item) => ({
      ...item,
      area: districtStats?.get(item.key) || 0,
    }));
    return {
      year,
      stats,
      values,
      total: values.reduce((sum, item) => sum + item.area, 0),
    };
  });
  if (yearlyValues.every((item) => item.total <= 0)) {
    card.hidden = false;
    message.hidden = false;
    message.textContent =
      `No hay áreas clasificadas para ${selectedDistrictLabel} en los modelos disponibles.`;
    return;
  }

  card.hidden = false;
  message.hidden = true;
  document.getElementById("comparison-district").textContent =
    selectedDistrictLabel;
  bars.replaceChildren();
  for (const yearData of yearlyValues) {
    const row = document.createElement("div");
    row.className = "year-comparison-row";

    const label = document.createElement("span");
    label.className = "year-comparison-label";
    label.textContent = yearData.year;

    const track = document.createElement("div");
    track.className = "year-comparison-track";
    track.setAttribute("role", "img");
    track.setAttribute(
      "aria-label",
      `${yearData.year}: ${formatArea(yearData.total)} hectáreas clasificadas`,
    );
    if (yearData.total > 0) {
      for (const item of yearData.values) {
        if (item.area <= 0) continue;
        const segment = document.createElement("span");
        segment.className = "year-comparison-segment";
        segment.style.width = `${(item.area / yearData.total) * 100}%`;
        segment.style.backgroundColor = item.color;
        segment.title =
          `${item.label}: ${formatArea(item.area)} ha ` +
          `(${((item.area / yearData.total) * 100).toFixed(1)}%)`;
        track.append(segment);
      }
    } else {
      track.classList.add("is-empty");
      track.textContent = "Sin datos";
    }

    const total = document.createElement("strong");
    total.className = "year-comparison-total";
    total.textContent = `${formatArea(yearData.total)} ha`;
    row.append(label, track, total);
    bars.append(row);
  }

  const header = document.createElement("thead");
  const headerRow = document.createElement("tr");
  const classHeader = document.createElement("th");
  classHeader.scope = "col";
  classHeader.textContent = "Clase";
  headerRow.append(classHeader);
  for (const { year } of yearlyValues) {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.textContent = year;
    headerRow.append(cell);
  }
  header.append(headerRow);

  const body = document.createElement("tbody");
  for (const item of severityClasses) {
    const row = document.createElement("tr");
    const label = document.createElement("th");
    label.scope = "row";
    label.textContent = item.label;
    row.append(label);
    for (const yearData of yearlyValues) {
      const cell = document.createElement("td");
      const value = yearData.values.find((entry) => entry.key === item.key);
      cell.textContent = formatArea(value?.area || 0);
      row.append(cell);
    }
    body.append(row);
  }

  const totalRow = document.createElement("tr");
  totalRow.className = "comparison-total-row";
  const totalLabel = document.createElement("th");
  totalLabel.scope = "row";
  totalLabel.textContent = "Total";
  totalRow.append(totalLabel);
  for (const yearData of yearlyValues) {
    const cell = document.createElement("td");
    cell.textContent = formatArea(yearData.total);
    totalRow.append(cell);
  }
  body.append(totalRow);
  table.replaceChildren(header, body);
  note.hidden = !yearlyValues.some((yearData) =>
    yearData.stats.geometryFallbacks.has(selectedDistrict),
  );
  note.textContent =
    "Algunas áreas se calcularon desde la geometría porque el campo del archivo estaba en cero.";
  message.hidden = true;
  exportStatisticsButton.disabled = false;
}

function renderStatisticsView() {
  const chartCard = document.getElementById("chart-card");
  const comparisonCard = document.getElementById("comparison-card");
  if (activeStatisticsView === "comparison") {
    chartCard.hidden = true;
    document.getElementById("chart-message").hidden = true;
    comparisonCard.hidden = false;
    renderSeverityComparison();
    return;
  }

  comparisonCard.hidden = true;
  document.getElementById("comparison-message").hidden = true;
  renderSeverityChart();
}

async function selectStatisticsView(view) {
  activeStatisticsView = view;
  singleYearButton.setAttribute(
    "aria-pressed",
    String(view === "single"),
  );
  yearComparisonButton.setAttribute(
    "aria-pressed",
    String(view === "comparison"),
  );
  renderStatisticsView();

  if (view !== "comparison" || !selectedDistrict) return;
  const requestId = ++comparisonLoadId;
  try {
    await Promise.all(severityYears.map(loadSeveritySummary));
    if (requestId === comparisonLoadId && activeStatisticsView === view) {
      renderSeverityComparison();
    }
  } catch (error) {
    if (requestId !== comparisonLoadId || activeStatisticsView !== view) return;
    console.error("Error al cargar la comparación de severidad:", error);
    const message = document.getElementById("comparison-message");
    message.hidden = false;
    message.textContent =
      "No se pudo cargar la comparación de años. Inténtalo nuevamente.";
    exportStatisticsButton.disabled = true;
  }
}

function csvCell(value) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

function exportSeverityStatistics() {
  if (!selectedDistrict) return;
  const years =
    activeStatisticsView === "comparison"
      ? severityYears
      : [activeSeverityYear];
  const rows = [
    ["Distrito", "Año", "Clase", "Área (ha)", "Porcentaje del total"],
  ];

  for (const year of years) {
    const stats =
      activeStatisticsView === "comparison"
        ? severitySummaryState[year].stats
        : severityState[year].stats;
    if (!stats) continue;
    const districtStats = stats.areas.get(selectedDistrict);
    const values = severityClasses.map((item) => ({
      ...item,
      area: districtStats?.get(item.key) || 0,
    }));
    const total = values.reduce((sum, item) => sum + item.area, 0);
    for (const item of values) {
      rows.push([
        selectedDistrictLabel,
        year,
        item.label,
        item.area.toFixed(2),
        total > 0 ? ((item.area / total) * 100).toFixed(2) : "0.00",
      ]);
    }
    rows.push([
      selectedDistrictLabel,
      year,
      "Total",
      total.toFixed(2),
      total > 0 ? "100.00" : "0.00",
    ]);
  }

  const csv = `\uFEFF${rows.map((row) => row.map(csvCell).join(";")).join("\r\n")}`;
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const districtSlug = normalizeText(selectedDistrictLabel).replace(/\s+/g, "-");
  link.href = url;
  link.download = `areas-severidad-${districtSlug}.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function createPopup(properties, type) {
  const isDistrict = type === "district";
  const popup = document.createElement("div");
  popup.className = "cusco-popup";

  const name = document.createElement("strong");
  name.textContent = isDistrict
    ? properties.DISTRITO || "Distrito"
    : properties.DEPARTAMEN || properties.name || "Cusco";
  popup.append(name);

  const capital = document.createElement("span");
  capital.textContent = isDistrict
    ? `Provincia: ${properties.PROVINCIA || "No disponible"}`
    : `Capital: ${properties.CAPITAL || "No disponible"}`;
  popup.append(capital);
  return popup;
}

function createSusceptibilityPopup(properties) {
  const popup = document.createElement("div");
  popup.className = "firms-popup";
  const title = document.createElement("strong");
  title.textContent =
    properties.Nivel_SCP || "Susceptibilidad a incendios";
  popup.append(title);

  const rows = [
    ["Combustible", properties.Combustibl],
    ["Vegetación", properties.Interpreta],
    ["Radiación", properties.Nivel_Radi],
    ["Zona", properties.Descripc_1],
    ["Valor SCP", properties.Valor_SCP],
  ];
  for (const [label, value] of rows) {
    const row = document.createElement("span");
    row.textContent = `${label}: ${value ?? "No disponible"}`;
    popup.append(row);
  }
  return popup;
}

function createExposedPopup(title, properties, rows) {
  const popup = document.createElement("div");
  popup.className = "firms-popup";
  const heading = document.createElement("strong");
  heading.textContent = title || "Elemento expuesto";
  popup.append(heading);
  for (const [label, value] of rows) {
    if (value == null || value === "") continue;
    const row = document.createElement("span");
    row.textContent = `${label}: ${value}`;
    popup.append(row);
  }
  return popup;
}

function createExposedIcon(key, color, radius) {
  const size = Math.max(18, radius * 3);
  let symbol = "";
  if (key === "settlements") {
    symbol = `
      <path d="M7 13.5 16 6l9 7.5v8.5h-6v-6h-6v6H7z" fill="${color}" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/>
      <path d="M10 22v-6h12v6" fill="#fff" opacity=".92"/>
    `;
  } else if (key === "health") {
    symbol = `
      <circle cx="16" cy="16" r="13" fill="${color}" stroke="#fff" stroke-width="2"/>
      <path d="M12.5 7.5h7v5h5v7h-5v5h-7v-5h-5v-7h5z" fill="#fff"/>
    `;
  } else if (key === "schools") {
    symbol = `
      <circle cx="16" cy="16" r="13" fill="${color}" stroke="#fff" stroke-width="2"/>
      <path d="M5 13 16 7l11 6-11 6z" fill="#fff"/>
      <path d="M8.5 16.5v5c4.5 3 10.5 3 15 0v-5l-7.5 4z" fill="#fff"/>
      <path d="M27 14v7" stroke="#fff" stroke-width="1.5" stroke-linecap="round"/>
    `;
  }
  return L.divIcon({
    className: "exposed-div-icon",
    html: `<svg class="exposed-marker" viewBox="0 0 32 32" aria-hidden="true">${symbol}</svg>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size],
    popupAnchor: [0, -size],
  });
}

function createHotspotPopup(properties) {
  const popup = document.createElement("div");
  popup.className = "firms-popup";

  const title = document.createElement("strong");
  title.textContent = "Detección térmica NASA FIRMS";
  popup.append(title);

  const acquisitionTime = String(properties.acq_time || "").padStart(4, "0");
  const timeLabel = acquisitionTime
    ? `${acquisitionTime.slice(0, 2)}:${acquisitionTime.slice(2, 4)} UTC`
    : "No disponible";
  const rows = [
    ["Fecha y hora", `${properties.acq_date || "No disponible"} ${timeLabel}`],
    ["Satélite", properties.satellite || "No disponible"],
    ["Confianza", formatConfidence(properties.confidence)],
    [
      "Potencia radiativa",
      properties.frp == null ? "No disponible" : `${properties.frp} MW`,
    ],
    [
      "Brillo",
      properties.brightness == null
        ? "No disponible"
        : `${properties.brightness} K`,
    ],
  ];

  for (const [label, value] of rows) {
    const row = document.createElement("span");
    row.textContent = `${label}: ${value}`;
    popup.append(row);
  }
  return popup;
}

function setFirmsStatus(message, isError = false) {
  firmsStatus.textContent = message;
  firmsStatus.classList.toggle("is-error", isError);
}

async function loadFirmsHotspots() {
  if (!firmsToggle.checked) return;
  if (!firmsProxyUrl) {
    setFirmsStatus(
      "Configura la URL del Cloudflare Worker en firms-config.js.",
      true,
    );
    return;
  }

  if (firmsRequestController) firmsRequestController.abort();
  const requestId = ++firmsRequestId;
  const controller = new AbortController();
  firmsRequestController = controller;
  firmsRefreshButton.disabled = true;
  setFirmsStatus("Consultando detecciones recientes de NASA FIRMS…");

  try {
    await cuscoReady;
    if (!cuscoBounds?.isValid()) {
      throw new Error("No se pudo cargar el límite del departamento de Cusco.");
    }
    const requestUrl = new URL("/api/hotspots", firmsProxyUrl);
    requestUrl.searchParams.set("source", firmsSourceSelect.value);
    requestUrl.searchParams.set("days", firmsDaysSelect.value);
    const response = await fetch(requestUrl, {
      signal: controller.signal,
      cache: "no-store",
    });

    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error("El proxy FIRMS devolvió una respuesta inválida.");
    }
    if (!response.ok) {
      throw new Error(data.error || `Error HTTP ${response.status}`);
    }
    if (requestId !== firmsRequestId) return;

    const featuresInCusco = (data.features || []).filter((feature) => {
      const coordinates = feature.geometry?.coordinates;
      return (
        feature.geometry?.type === "Point" &&
        Array.isArray(coordinates) &&
        pointInCusco(coordinates[0], coordinates[1])
      );
    });
    const confidenceFilter = firmsConfidenceSelect.value;
    const features = featuresInCusco.filter(
      (feature) =>
        confidenceFilter === "all" ||
        getConfidenceCategory(feature.properties?.confidence) ===
          confidenceFilter,
    );
    const nextLayer = L.geoJSON(
      { type: "FeatureCollection", features },
      {
        pointToLayer: (feature, latlng) => {
          const frp = Number(feature.properties?.frp);
          const size = Number.isFinite(frp)
            ? Math.min(28, Math.max(19, 17 + Math.sqrt(Math.max(frp, 0)) * 0.6))
            : 20;
          const width = Math.round(size * 0.8);
          return L.marker(latlng, {
            icon: L.divIcon({
              className: "hotspot-div-icon",
              html: `<span class="hotspot-marker">${hotspotIconSvg}</span>`,
              iconSize: [width, size],
              iconAnchor: [Math.round(width / 2), Math.round(size * 0.9)],
              popupAnchor: [0, -Math.round(size * 0.9)],
            }),
          });
        },
        onEachFeature: (feature, layer) => {
          layer.bindPopup(createHotspotPopup(feature.properties || {}));
        },
      },
    );

    if (requestId !== firmsRequestId) return;
    if (firmsLayer) map.removeLayer(firmsLayer);
    firmsLayer = nextLayer.addTo(map);
    reorderOverlays();

    const parsedRetrievedAt = Date.parse(data.metadata?.retrievedAt || "");
    firmsLastRetrievedAt = Number.isFinite(parsedRetrievedAt)
      ? parsedRetrievedAt
      : Date.now();
    const retrievedAt = new Date(firmsLastRetrievedAt);
    const formattedTime = new Intl.DateTimeFormat("es-PE", {
      dateStyle: "short",
      timeStyle: "short",
      timeZone: "UTC",
    }).format(retrievedAt);
    setFirmsStatus(
      `${features.length}${
        confidenceFilter === "all"
          ? ""
          : ` de ${featuresInCusco.length}`
      } detecciones dentro de Cusco. Consulta: ${formattedTime} UTC; actualización cada 15 min con la capa activa.`,
    );
    refreshStatus();
  } catch (error) {
    if (error.name === "AbortError" || requestId !== firmsRequestId) return;
    console.error("Error al consultar los focos de NASA FIRMS:", error);
    const message =
      error instanceof TypeError
        ? "No se pudo conectar con el proxy FIRMS. Comprueba que esté desplegado y que la URL esté configurada."
        : error instanceof Error
          ? error.message
          : "Error inesperado al consultar NASA FIRMS.";
    setFirmsStatus(
      `No se pudieron cargar las detecciones: ${message}`,
      true,
    );
  } finally {
    if (requestId === firmsRequestId) {
      firmsRefreshButton.disabled = false;
      firmsRequestController = null;
    }
  }
}

function reorderOverlays() {
  if (cuscoLayer) {
    cuscoLayer.eachLayer((layer) => layer.bringToBack());
  }
  if (susceptibilityLayer) {
    susceptibilityLayer.eachLayer((layer) => layer.bringToBack());
  }
  if (lakesLayer) {
    lakesLayer.eachLayer((layer) => layer.bringToBack());
  }
  if (districtsLayer) {
    districtsLayer.eachLayer((layer) => layer.bringToFront());
  }
  if (activeSeverityLayer) {
    activeSeverityLayer.eachLayer((layer) => layer.bringToFront());
  }
  for (const exposedLayer of [settlementsLayer, healthLayer, schoolsLayer]) {
    if (exposedLayer) {
      exposedLayer.eachLayer((layer) => {
        if (typeof layer.setZIndexOffset === "function") {
          layer.setZIndexOffset(500);
        } else if (typeof layer.bringToFront === "function") {
          layer.bringToFront();
        }
      });
    }
  }
  if (firmsLayer) {
    firmsLayer.eachLayer((layer) => layer.bringToFront());
  }
}

map.on("mousemove", (event) => {
  coordinates.textContent = `${event.latlng.lat.toFixed(4)}, ${event.latlng.lng.toFixed(4)}`;
});

document.getElementById("zoom-cusco").addEventListener("click", () => {
  if (cuscoBounds) {
    map.fitBounds(cuscoBounds, { padding: [28, 28] });
  }
});

document.getElementById("print-map").addEventListener("click", () => {
  window.print();
});

window.addEventListener("beforeprint", () => {
  map.invalidateSize();
});

window.addEventListener("afterprint", () => {
  map.invalidateSize();
});

function bindDistrictSelection(layer, properties) {
  const districtProperties =
    cuscoDistrictProperties.get(normalizeText(properties.DISTRITO)) ||
    properties;
  layer.bindPopup(createPopup(districtProperties, "district"));
  layer.on("click", () => updateSelectedDistrict(properties));
}

cuscoToggle.addEventListener("change", () => {
  if (cuscoLayer) {
    if (cuscoToggle.checked) {
      cuscoLayer.addTo(map);
    } else {
      map.removeLayer(cuscoLayer);
    }
  }
  reorderOverlays();
  refreshStatus();
});

districtsToggle.addEventListener("change", () => {
  if (districtsLayer) {
    if (districtsToggle.checked) {
      districtsLayer.addTo(map);
    } else {
      map.removeLayer(districtsLayer);
    }
  }
  reorderOverlays();
  refreshStatus();
});

basemapSelect.addEventListener("change", () => {
  map.removeLayer(activeBaseMap);
  activeBaseMap = baseMaps[basemapSelect.value];
  activeBaseMap.addTo(map);
});

function bindExposedToggle(toggle, key, loadLayer) {
  toggle.addEventListener("change", () => {
    if (toggle.checked) {
      loadLayer();
    } else {
      const layers = {
        settlements: ["settlements", () => settlementsLayer, (value) => { settlementsLayer = value; }],
        health: ["health", () => healthLayer, (value) => { healthLayer = value; }],
        schools: ["schools", () => schoolsLayer, (value) => { schoolsLayer = value; }],
        lakes: ["lakes", () => lakesLayer, (value) => { lakesLayer = value; }],
      };
      const entry = layers[key];
      if (!entry) return;
      const layer = entry[1]();
      if (layer) map.removeLayer(layer);
      entry[2](null);
      reorderOverlays();
      refreshStatus();
    }
  });
}

susceptibilityToggle.addEventListener("change", () => {
  if (susceptibilityToggle.checked) {
    loadSusceptibility();
  } else {
    susceptibilityLoadId += 1;
    if (susceptibilityRequestController) {
      susceptibilityRequestController.abort();
      susceptibilityRequestController = null;
    }
    if (susceptibilityLayer) {
      map.removeLayer(susceptibilityLayer);
      susceptibilityLayer = null;
    }
    reorderOverlays();
    refreshStatus();
  }
});

firmsToggle.addEventListener("change", () => {
  if (firmsToggle.checked) {
    firmsRefreshButton.disabled = false;
    loadFirmsHotspots();
    clearInterval(firmsRefreshTimer);
    firmsRefreshTimer = setInterval(() => {
      if (document.visibilityState === "visible") loadFirmsHotspots();
    }, firmsRefreshInterval);
  } else {
    firmsRequestId += 1;
    if (firmsRequestController) firmsRequestController.abort();
    firmsRequestController = null;
    firmsRefreshButton.disabled = true;
    clearInterval(firmsRefreshTimer);
    if (firmsLayer) map.removeLayer(firmsLayer);
    firmsLayer = null;
    setFirmsStatus("Activa la capa para consultar FIRMS.");
    reorderOverlays();
    refreshStatus();
  }
});

document.addEventListener("visibilitychange", () => {
  if (
    document.visibilityState === "visible" &&
    firmsToggle.checked &&
    !firmsRequestController &&
    Date.now() - firmsLastRetrievedAt >= firmsRefreshInterval
  ) {
    loadFirmsHotspots();
  }
});

firmsRefreshButton.addEventListener("click", loadFirmsHotspots);
firmsSourceSelect.addEventListener("change", () => {
  if (firmsToggle.checked) loadFirmsHotspots();
});
firmsDaysSelect.addEventListener("change", () => {
  if (firmsToggle.checked) loadFirmsHotspots();
});
firmsConfidenceSelect.addEventListener("change", () => {
  if (firmsToggle.checked) loadFirmsHotspots();
});

for (const input of yearInputs) {
  input.addEventListener("change", () => {
    if (input.checked) {
      for (const otherInput of yearInputs) {
        if (otherInput !== input) otherInput.checked = false;
      }
      loadSeverityYear(input.value);
      return;
    }

    if (input.value === activeSeverityYear) {
      ++severityLoadId;
      if (severityRequestController) {
        severityRequestController.abort();
        severityRequestController = null;
      }
      if (activeSeverityLayer) {
        map.removeLayer(activeSeverityLayer);
        activeSeverityLayer = null;
      }
      activeSeverityYear = null;
      renderStatisticsView();
      reorderOverlays();
      refreshStatus();
    }
  });
}

singleYearButton.addEventListener("click", () => {
  selectStatisticsView("single");
});
yearComparisonButton.addEventListener("click", () => {
  selectStatisticsView("comparison");
});
exportStatisticsButton.addEventListener("click", exportSeverityStatistics);

async function fetchGeoJSON(path, signal) {
  const response = await fetch(path, { signal });
  if (!response.ok) {
    throw new Error(`Error HTTP ${response.status}`);
  }
  return response.json();
}

async function loadCusco() {
  try {
    const geojson = await fetchGeoJSON(
      "data/Cartograf%C3%ADa_Base/Cusco/Cusco.geojson",
    );
    cuscoGeometries = geojson.features
      .map((feature) => feature.geometry)
      .filter(Boolean);
    cuscoLayer = L.geoJSON(geojson, {
      style: {
        color: "#39775c",
        weight: 2,
        opacity: 0.95,
        fillColor: "#71a982",
        fillOpacity: 0.3,
      },
      onEachFeature: (feature, layer) => {
        const properties = feature.properties || {};
        layer.bindPopup(createPopup(properties, "department"));
        layer.on("click", () => showFeatureDetails(properties, "department"));
      },
    });

    cuscoBounds = cuscoLayer.getBounds();
    if (!cuscoBounds.isValid()) {
      throw new Error("El GeoJSON de Cusco no contiene una geometría válida.");
    }

    if (cuscoToggle.checked) cuscoLayer.addTo(map);
    map.fitBounds(cuscoBounds, { padding: [28, 28] });
    showFeatureDetails(geojson.features[0]?.properties || {}, "department");
    reorderOverlays();
    refreshStatus();
  } catch (error) {
    console.error("Error al cargar la cartografía de Cusco:", error);
    cuscoToggle.disabled = true;
    layerLoadErrors.push("No se pudo cargar Cusco");
    refreshStatus();
  }
}

async function loadDistricts() {
  try {
    const geojson = await fetchGeoJSON(
      "data/Cartograf%C3%ADa_Base/Distritos/Distritos.geojson",
    );
    const cuscoDistricts = {
      ...geojson,
      features: geojson.features.filter(
        (feature) =>
          feature.properties?.DEPARTAMEN?.toUpperCase() === "CUSCO",
      ),
    };

    if (cuscoDistricts.features.length === 0) {
      throw new Error("El GeoJSON no contiene distritos de Cusco.");
    }

    document.getElementById("district-count").textContent =
      cuscoDistricts.features.length;
    districtsLayer = L.geoJSON(cuscoDistricts, {
      style: {
        color: "#9b794e",
        weight: 1.2,
        opacity: 0.9,
        fillColor: "#e3e1d8",
        fillOpacity: 1,
      },
      onEachFeature: (feature, layer) => {
        const properties = feature.properties || {};
        const districtKey = normalizeText(properties.DISTRITO);
        cuscoDistrictKeys.add(districtKey);
        cuscoDistrictProperties.set(districtKey, properties);
        bindDistrictSelection(layer, properties);
      },
    });

    if (districtsToggle.checked) districtsLayer.addTo(map);
    reorderOverlays();
    refreshStatus();
  } catch (error) {
    console.error("Error al cargar los distritos de Cusco:", error);
    districtsToggle.disabled = true;
    layerLoadErrors.push("No se pudieron cargar los distritos");
    refreshStatus();
  }
}

async function loadExposedLayer(key) {
  await cuscoReady;
  const configs = {
    settlements: {
      path: "data/Elementos%20Expuestos/Centros%20Poblados.geojson",
      color: "#6f3a9c",
      name: (properties) => properties.NOM_POBLAD || properties.N_BUSQDA || "Centro poblado",
      rows: (properties) => [
        ["Categoría", properties.CATEGORIA],
        ["Tipo", properties.CAT_POBLAD],
        ["Distrito", properties.DIST],
        ["Provincia", properties.PROV],
        ["Fuente", properties.FUENTE],
      ],
      filter: (properties) => {
        if (properties.DEP !== "CUSCO") return false;
        const category = String(properties.CATEGORIA || "").toUpperCase();
        const type = String(properties.CAT_POBLAD || "")
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toUpperCase();
        return (
          category === "CAPITAL DE DISTRITO" ||
          ["PUEBLO", "CIUDAD", "VILLA"].includes(type)
        );
      },
      style: (properties) =>
        String(properties.CATEGORIA || "").toUpperCase() ===
        "CAPITAL DE DISTRITO"
          ? { color: "#6f3a9c", radius: 6 }
          : { color: "#9b5dc4", radius: 5 },
    },
    health: {
      path: "data/Elementos%20Expuestos/Centros%20de%20Salud.geojson",
      color: "#dc3f54",
      name: (properties) => properties.nombre_d || "Centro de salud",
      rows: (properties) => [
        ["Categoría", properties.categori],
        ["Estado", properties.estabcon],
        ["Distrito", properties.distrito],
        ["Provincia", properties.provinci],
        ["Fuente", properties.fuente_d],
      ],
    },
    schools: {
      path: "data/Elementos%20Expuestos/Instituciones%20Educativas.geojson",
      color: "#e89e24",
      name: (properties) => properties.cenedu || "Institución educativa",
      rows: (properties) => [
        ["Distrito", properties.nombdist],
        ["Provincia", properties.nombprov],
        ["Nivel", properties.id_nivel],
        ["Alumnos", properties.talumno],
        ["Docentes", properties.tdocente],
        ["Fuente", properties.fuente],
      ],
      filter: (properties) =>
        properties.nombdep === "CUSCO" &&
        Number(properties.talumno || 0) >= 100,
      style: (properties) => {
        const studentCount = Number(properties.talumno || 0);
        if (studentCount >= 500) return { color: "#b96d16", radius: 6 };
        if (studentCount >= 250) return { color: "#df8f1f", radius: 5 };
        return { color: "#e9ad4a", radius: 5 };
      },
    },
  };

  if (key === "lakes") {
    try {
      const geojson = await fetchGeoJSON(
        "data/Elementos%20Expuestos/Lagos%20y%20Lagunas.geojson",
      );
      const features = (geojson.features || []).filter((feature) => {
        const geometry = feature.geometry;
        if (!geometry?.coordinates) return false;
        const findPoint = (coordinates) => {
          if (typeof coordinates[0] === "number") return coordinates;
          for (const item of coordinates) {
            const point = findPoint(item);
            if (point) return point;
          }
          return null;
        };
        const point = findPoint(geometry.coordinates);
        return point ? pointInCusco(point[0], point[1]) : false;
      });
      if (lakesLayer) map.removeLayer(lakesLayer);
      lakesLayer = L.geoJSON({ type: "FeatureCollection", features }, {
        style: {
          color: "#267b96",
          weight: 1,
          opacity: 0.95,
          fillColor: "#48a9c5",
          fillOpacity: 0.7,
        },
        onEachFeature: (feature, layer) => {
          const properties = feature.properties || {};
          layer.bindPopup(createExposedPopup(
            properties.NOMBRE || "Lago o laguna",
            properties,
            [
              ["Tipo", properties.RASGO_PRIN],
              ["Régimen", properties.RASGO_SECU],
              ["Distrito", properties.DISTRITO],
              ["Provincia", properties.PROVINCIA],
              ["Cuenca", properties.CUENCA],
              ["Altitud", properties.ALTITUD ? `${properties.ALTITUD} m s. n. m.` : null],
            ],
          ));
        },
      }).addTo(map);
      reorderOverlays();
      refreshStatus();
    } catch (error) {
      console.error("Error al cargar lagos y lagunas:", error);
      lakesToggle.checked = false;
      refreshStatus();
    }
    return;
  }

  const config = configs[key];
  if (!config) return;
  try {
    const geojson = await fetchGeoJSON(config.path);
    const features = (geojson.features || []).filter((feature) => {
      const [longitude, latitude] = feature.geometry?.coordinates || [];
      if (!pointInCusco(longitude, latitude)) return false;
      return config.filter ? config.filter(feature.properties || {}) : true;
    });
    const nextLayer = L.geoJSON({ type: "FeatureCollection", features }, {
      pointToLayer: (feature, latlng) => {
        const style = config.style
          ? config.style(feature.properties || {})
          : { color: config.color, radius: 5 };
        return L.marker(latlng, {
          icon: createExposedIcon(key, style.color, style.radius),
        });
      },
      onEachFeature: (feature, layer) => {
        const properties = feature.properties || {};
        layer.bindPopup(createExposedPopup(
          config.name(properties),
          properties,
          config.rows(properties),
        ));
      },
    });
    if (key === "settlements") {
      if (settlementsLayer) map.removeLayer(settlementsLayer);
      settlementsLayer = nextLayer.addTo(map);
    } else if (key === "health") {
      if (healthLayer) map.removeLayer(healthLayer);
      healthLayer = nextLayer.addTo(map);
    } else if (key === "schools") {
      if (schoolsLayer) map.removeLayer(schoolsLayer);
      schoolsLayer = nextLayer.addTo(map);
    }
    reorderOverlays();
    refreshStatus();
  } catch (error) {
    console.error(`Error al cargar capa expuesta ${key}:`, error);
    if (key === "settlements") settlementsToggle.checked = false;
    if (key === "health") healthToggle.checked = false;
    if (key === "schools") schoolsToggle.checked = false;
    refreshStatus();
  }
}

bindExposedToggle(settlementsToggle, "settlements", () => loadExposedLayer("settlements"));
bindExposedToggle(healthToggle, "health", () => loadExposedLayer("health"));
bindExposedToggle(schoolsToggle, "schools", () => loadExposedLayer("schools"));
bindExposedToggle(lakesToggle, "lakes", () => loadExposedLayer("lakes"));

async function loadSusceptibility() {
  const loadId = ++susceptibilityLoadId;
  if (susceptibilityRequestController) {
    susceptibilityRequestController.abort();
  }
  susceptibilityRequestController = new AbortController();
  susceptibilityToggle.disabled = true;

  try {
    await districtsReady;
    const geojson = await fetchGeoJSON(
      "data/Susceptibilidad/Susceptibilidad_web.geojson",
      susceptibilityRequestController.signal,
    );
    if (loadId !== susceptibilityLoadId || !susceptibilityToggle.checked) {
      return;
    }

    const nextLayer = L.geoJSON(geojson, {
      style: (feature) => {
        const style = getSusceptibilityStyle(feature.properties || {});
        return {
          color: style.color,
          weight: 0.35,
          opacity: 0.65,
          fillColor: style.fillColor,
          fillOpacity: 0.7,
        };
      },
      onEachFeature: (feature, layer) => {
        layer.bindPopup(
          createSusceptibilityPopup(feature.properties || {}),
        );
      },
    });

    if (loadId !== susceptibilityLoadId || !susceptibilityToggle.checked) {
      return;
    }
    if (susceptibilityLayer) {
      map.removeLayer(susceptibilityLayer);
    }
    susceptibilityLayer = nextLayer.addTo(map);
    reorderOverlays();
    refreshStatus();
  } catch (error) {
    if (error.name === "AbortError" || loadId !== susceptibilityLoadId) {
      return;
    }
    console.error("Error al cargar la susceptibilidad:", error);
    susceptibilityToggle.checked = false;
    layerLoadErrors.push("No se pudo cargar la susceptibilidad");
    refreshStatus();
  } finally {
    if (loadId === susceptibilityLoadId) {
      susceptibilityToggle.disabled = false;
      susceptibilityRequestController = null;
    }
  }
}

async function loadSeverityYear(year) {
  activeSeverityYear = year;
  const currentLoadId = ++severityLoadId;
  if (severityRequestController) {
    severityRequestController.abort();
  }
  if (activeSeverityLayer) {
    map.removeLayer(activeSeverityLayer);
    activeSeverityLayer = null;
  }

  const state = severityState[year];
  state.stats = null;
  state.error = null;
  severityRequestController = new AbortController();
  renderStatisticsView();
  refreshStatus();

  try {
    await districtsReady;
    if (currentLoadId !== severityLoadId) return;
    const geojson = await fetchGeoJSON(
      `data/Modelos_de_Severidad/${year}.geojson`,
      severityRequestController.signal,
    );
    if (currentLoadId !== severityLoadId) return;

    const stats = buildDistrictStats(geojson.features || []);
    const severityLayer = L.geoJSON(geojson, {
      filter: (feature) =>
        cuscoDistrictKeys.has(
          normalizeText(feature.properties?.DISTRITO),
        ),
      style: (feature) => {
        const severityClass = getSeverityClass(feature.properties || {});
        return {
          color: severityClass?.color || "#68766d",
          weight: 0.45,
          opacity: 0.9,
          fillColor: severityClass?.color || "#68766d",
          fillOpacity: 1,
        };
      },
      onEachFeature: (feature, layer) => {
        const properties = feature.properties || {};
        bindDistrictSelection(layer, properties);
      },
    });

    if (currentLoadId !== severityLoadId) return;
    state.stats = stats;
    activeSeverityLayer = severityLayer.addTo(map);
    reorderOverlays();
    renderStatisticsView();
    refreshStatus();
  } catch (error) {
    if (error.name === "AbortError" || currentLoadId !== severityLoadId) {
      return;
    }
    console.error(`Error al cargar el modelo de severidad ${year}:`, error);
    state.error = error;
    refreshStatus();
    renderStatisticsView();
  }
}

loadCusco().finally(() => {
  resolveCuscoReady();
});
loadDistricts().finally(() => {
  resolveDistrictsReady();
  loadSeverityYear(activeSeverityYear);
});