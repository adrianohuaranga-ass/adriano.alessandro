import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import worker from "./worker.mjs";

const originalFetch = globalThis.fetch;
const originalCaches = globalThis.caches;
const csv = [
  "latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,bright_ti5,frp,daynight",
  "-13.5,-71.9,320.1,0.5,0.4,2026-12-08,0745,N,VIIRS,n,2.0,290.0,12.5,D",
].join("\n");

function request(path = "/api/hotspots?source=VIIRS_SNPP_NRT&days=1") {
  return new Request(`https://proxy.example${path}`, {
    headers: { Origin: "http://localhost:8765" },
  });
}

beforeEach(() => {
  const entries = new Map();
  globalThis.caches = {
    default: {
      async match(key) {
        return entries.get(key.url)?.clone() || null;
      },
      async put(key, response) {
        entries.set(key.url, response.clone());
      },
    },
  };
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalCaches === undefined) {
    delete globalThis.caches;
  } else {
    globalThis.caches = originalCaches;
  }
});

test("proxies FIRMS CSV as cached Cusco-bounds GeoJSON without exposing the key", async () => {
  let upstreamUrl;
  let upstreamCalls = 0;
  globalThis.fetch = async (url) => {
    upstreamCalls += 1;
    upstreamUrl = new URL(url);
    return new Response(csv, {
      headers: { "Content-Type": "text/csv" },
    });
  };
  const env = {
    FIRMS_MAP_KEY: "private-test-key",
    ALLOWED_ORIGINS: "http://localhost:8765",
  };

  const firstResponse = await worker.fetch(request(), env);
  const firstData = await firstResponse.json();
  const secondResponse = await worker.fetch(request(), env);

  assert.equal(firstResponse.status, 200);
  assert.equal(firstResponse.headers.get("Access-Control-Allow-Origin"), "http://localhost:8765");
  assert.equal(firstResponse.headers.get("Cache-Control"), "public, max-age=600");
  assert.equal(firstData.features.length, 1);
  assert.deepEqual(firstData.features[0].geometry.coordinates, [-71.9, -13.5]);
  assert.equal(firstData.features[0].properties.frp, 12.5);
  assert.ok(!JSON.stringify(firstData).includes("private-test-key"));
  assert.match(upstreamUrl.pathname, /\/private-test-key\/VIIRS_SNPP_NRT\//);
  assert.equal(await secondResponse.json().then((data) => data.features.length), 1);
  assert.equal(upstreamCalls, 1);
});

test("rejects unsupported sensor and day ranges before calling NASA", async () => {
  let upstreamCalls = 0;
  globalThis.fetch = async () => {
    upstreamCalls += 1;
    return new Response(csv);
  };
  const env = {
    FIRMS_MAP_KEY: "private-test-key",
    ALLOWED_ORIGINS: "http://localhost:8765",
  };

  const badSensor = await worker.fetch(
    request("/api/hotspots?source=world&days=1"),
    env,
  );
  const badPeriod = await worker.fetch(
    request("/api/hotspots?source=MODIS_NRT&days=6"),
    env,
  );

  assert.equal(badSensor.status, 400);
  assert.equal(badPeriod.status, 400);
  assert.equal(upstreamCalls, 0);
});

test("rejects browser origins not configured for the Worker", async () => {
  let upstreamCalls = 0;
  globalThis.fetch = async () => {
    upstreamCalls += 1;
    return new Response(csv);
  };
  const env = {
    FIRMS_MAP_KEY: "private-test-key",
    ALLOWED_ORIGINS: "https://adriano.github.io",
  };

  const response = await worker.fetch(
    new Request("https://proxy.example/api/hotspots", {
      headers: { Origin: "https://untrusted.example" },
    }),
    env,
  );

  assert.equal(response.status, 403);
  assert.equal(upstreamCalls, 0);
});
