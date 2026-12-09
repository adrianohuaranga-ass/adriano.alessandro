# NASA FIRMS proxy

The static geovisor calls this Worker instead of contacting NASA with a key in
the browser. The Worker only allows supported FIRMS near-real-time sensors,
periods from 1 to 5 days, and the fixed Cusco bounding box. It caches each
sensor/period response for 10 minutes, shorter than the map's 15-minute refresh
interval so a scheduled refresh does not reuse an expiring cached response.

## Deploy to Cloudflare

From this directory:

```powershell
npx wrangler login
npx wrangler secret put FIRMS_MAP_KEY
npx wrangler deploy
```

Paste the free FIRMS `MAP_KEY` into Wrangler's secure prompt; do not put it in
JavaScript, `wrangler.toml`, or source control. The key can be requested from
the [NASA FIRMS Area API page](https://firms.modaps.eosdis.nasa.gov/api/area/).

Without Node.js/Wrangler, create a Worker named `cusco-firms-proxy` in the
Cloudflare dashboard and paste `worker.mjs` into its editor. Add `FIRMS_MAP_KEY`
as a **Secret** and `ALLOWED_ORIGINS` as a plain-text variable using the values
from `wrangler.toml`, then deploy.

After deployment, set `window.CUSCO_FIRMS_PROXY_URL` in the workspace-root
`firms-config.js` to the Worker URL printed by Wrangler, for example:

```js
window.CUSCO_FIRMS_PROXY_URL =
  "https://cusco-firms-proxy.your-account.workers.dev";
```

If the GitHub Pages site uses a different domain, add that exact origin to
`ALLOWED_ORIGINS` in `wrangler.toml` and redeploy the Worker.

## Local development

Copy `.dev.vars.example` to `.dev.vars`, replace the placeholder with the
private key, then run:

```powershell
npx wrangler dev --port 8787
```

The workspace-root config automatically uses `http://localhost:8787` when the
geovisor is opened on localhost. `.dev.vars` is excluded from Git.

FIRMS detections are satellite thermal anomalies, not confirmed fire
perimeters. Near-real-time availability depends on satellite overpasses. The
map filters the API's bounding-box response against the Cusco department
geometry and refreshes the selected sensor every 15 minutes while enabled.
Browsers may throttle background tabs, so the map also refreshes on return when
its last retrieved data is at least 15 minutes old.
