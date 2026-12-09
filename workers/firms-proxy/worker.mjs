const ALLOWED_SOURCES = new Set([
  "MODIS_NRT",
  "VIIRS_NOAA20_NRT",
  "VIIRS_NOAA21_NRT",
  "VIIRS_SNPP_NRT",
]);
const CUSCO_BOUNDS = "-73.974,-15.458,-70.345,-11.212";
const CACHE_SECONDS = 600;

function allowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

function responseHeaders(origin, env, contentType = "application/json; charset=utf-8") {
  const headers = new Headers({
    "Cache-Control": `public, max-age=${CACHE_SECONDS}`,
    "Content-Type": contentType,
    Vary: "Origin",
  });
  if (origin && allowedOrigins(env).includes(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
  }
  return headers;
}

function jsonResponse(data, status, origin, env) {
  return new Response(JSON.stringify(data), {
    status,
    headers: responseHeaders(origin, env),
  });
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        field += character;
      }
    } else if (character === '"') {
      quoted = true;
    } else if (character === ",") {
      row.push(field);
      field = "";
    } else if (character === "\n") {
      row.push(field.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += character;
    }
  }

  if (field || row.length > 0) {
    row.push(field.replace(/\r$/, ""));
    rows.push(row);
  }
  return rows;
}

function numberOrNull(value) {
  if (value === undefined || value === null || value.trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function csvToFeatureCollection(csv, source, days) {
  const rows = parseCsv(csv);
  const headerIndex = rows.findIndex((row) =>
    row.some((field) => field.replace(/^\uFEFF/, "").trim().toLowerCase() === "latitude"),
  );
  if (headerIndex < 0) {
    throw new Error("FIRMS devolvió un archivo sin encabezados reconocibles.");
  }

  const headers = rows[headerIndex].map((field) =>
    field.replace(/^\uFEFF/, "").trim().toLowerCase(),
  );
  const indexes = new Map(headers.map((header, index) => [header, index]));
  const value = (row, name) => {
    const index = indexes.get(name);
    return index === undefined ? "" : (row[index] || "").trim();
  };
  const indexOf = (...names) => names.find((name) => indexes.has(name));
  const latitudeColumn = indexOf("latitude");
  const longitudeColumn = indexOf("longitude");
  if (!latitudeColumn || !longitudeColumn) {
    throw new Error("La respuesta de FIRMS no contiene coordenadas.");
  }

  const features = [];
  for (const [rowNumber, row] of rows.slice(headerIndex + 1).entries()) {
    const latitude = numberOrNull(value(row, latitudeColumn));
    const longitude = numberOrNull(value(row, longitudeColumn));
    if (
      latitude === null ||
      longitude === null ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      continue;
    }

    const brightnessColumn = indexOf("bright_ti4", "brightness", "bright_t31");
    const properties = {
      acq_date: value(row, "acq_date"),
      acq_time: value(row, "acq_time"),
      satellite: value(row, "satellite") || source,
      instrument: value(row, "instrument"),
      confidence: value(row, "confidence"),
      frp: numberOrNull(value(row, "frp")),
      brightness: brightnessColumn
        ? numberOrNull(value(row, brightnessColumn))
        : null,
      daynight: value(row, "daynight"),
      source,
    };
    features.push({
      type: "Feature",
      id: `${source}-${properties.acq_date}-${properties.acq_time}-${rowNumber}`,
      properties,
      geometry: {
        type: "Point",
        coordinates: [longitude, latitude],
      },
    });
  }

  return {
    type: "FeatureCollection",
    features,
    metadata: {
      source,
      days,
      bounds: CUSCO_BOUNDS,
      retrievedAt: new Date().toISOString(),
    },
  };
}

function corsHeaders(origin, env, headers) {
  const result = new Headers(headers);
  result.set("Vary", "Origin");
  if (origin && allowedOrigins(env).includes(origin)) {
    result.set("Access-Control-Allow-Origin", origin);
    result.set("Access-Control-Allow-Methods", "GET, OPTIONS");
    result.set("Access-Control-Allow-Headers", "Content-Type");
    result.set("Access-Control-Max-Age", "86400");
  }
  return result;
}

export default {
  async fetch(request, env) {
    const requestUrl = new URL(request.url);
    const origin = request.headers.get("Origin");
    const origins = allowedOrigins(env);

    if (origin && !origins.includes(origin)) {
      return jsonResponse({ error: "Origen no autorizado." }, 403, null, env);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: corsHeaders(origin, env, responseHeaders(origin, env)),
      });
    }
    if (request.method !== "GET") {
      return jsonResponse({ error: "Método no permitido." }, 405, origin, env);
    }
    if (requestUrl.pathname !== "/api/hotspots") {
      return jsonResponse({ error: "Ruta no encontrada." }, 404, origin, env);
    }

    const source = requestUrl.searchParams.get("source") || "VIIRS_SNPP_NRT";
    const days = Number(requestUrl.searchParams.get("days") || "1");
    if (!ALLOWED_SOURCES.has(source)) {
      return jsonResponse({ error: "Sensor FIRMS no permitido." }, 400, origin, env);
    }
    if (!Number.isInteger(days) || days < 1 || days > 5) {
      return jsonResponse({ error: "El periodo debe estar entre 1 y 5 días." }, 400, origin, env);
    }
    if (!env.FIRMS_MAP_KEY) {
      return jsonResponse(
        { error: "El proxy aún no tiene configurada la clave FIRMS." },
        503,
        origin,
        env,
      );
    }

    const cacheKeyUrl = new URL("/_cache/firms", requestUrl.origin);
    cacheKeyUrl.searchParams.set("source", source);
    cacheKeyUrl.searchParams.set("days", String(days));
    const cacheKey = new Request(cacheKeyUrl);
    const cache = globalThis.caches?.default;
    const cachedResponse = cache ? await cache.match(cacheKey) : null;
    if (cachedResponse) {
      return new Response(cachedResponse.body, {
        status: cachedResponse.status,
        headers: corsHeaders(origin, env, cachedResponse.headers),
      });
    }

    const firmsUrl =
      `https://firms.modaps.eosdis.nasa.gov/api/area/csv/` +
      `${encodeURIComponent(env.FIRMS_MAP_KEY)}/${source}/${CUSCO_BOUNDS}/${days}`;
    let firmsResponse;
    try {
      firmsResponse = await fetch(firmsUrl, {
        headers: { Accept: "text/csv" },
      });
    } catch {
      return jsonResponse(
        { error: "No se pudo conectar con NASA FIRMS." },
        502,
        origin,
        env,
      );
    }
    if (!firmsResponse.ok) {
      return jsonResponse(
        { error: `NASA FIRMS respondió con HTTP ${firmsResponse.status}.` },
        502,
        origin,
        env,
      );
    }

    let collection;
    try {
      collection = csvToFeatureCollection(
        await firmsResponse.text(),
        source,
        days,
      );
    } catch (error) {
      return jsonResponse(
        { error: error instanceof Error ? error.message : "Respuesta FIRMS inválida." },
        502,
        origin,
        env,
      );
    }

    const result = new Response(JSON.stringify(collection), {
      headers: responseHeaders(origin, env),
    });
    if (cache) await cache.put(cacheKey, result.clone());
    return result;
  },
};
