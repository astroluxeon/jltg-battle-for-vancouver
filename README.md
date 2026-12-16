# Jet Lag: The Game – Battle for Vancouver Dashboard

## Deploy to Render

In the [Render Dashboard](https://dashboard.render.com/), choose **New → Blueprint** and connect this GitHub repository. Set **Branch** to `deploy/render` and use one of these Blueprint paths.

| Plan | Blueprint Path | What Render creates |
| --- | --- | --- |
| Free | `render.yaml` | One web service and one free Render Postgres database in Oregon |
| Paid | `render-paid.yaml` | One paid web service and a 1 GB persistent disk in Oregon |

Open the web service's `.onrender.com` URL after the first deploy. Share that URL and the game ID with the players. The same service serves the dashboard, API, and Socket.IO connections. Render generates a `GAME_RESET_KEY` in the web service's **Environment** tab. Use that key when the dashboard prompts the organizer to reset a game.

Free Postgres preserves the match through web service restarts and spin-downs. The database expires 30 days after creation. Free web services can spin down after 15 minutes without incoming traffic, and a cold start can take about a minute. The paid web service stays running when idle and saves to its mounted disk. Apply paid changes between games because deploys with a persistent disk briefly interrupt the service. The two Blueprints create independent services with separate saved games. [Render free limits](https://render.com/docs/free) · [Render persistent disks](https://render.com/docs/disks)

### Health check and UptimeRobot

Both Blueprints configure Render to check `GET /health`. The endpoint returns HTTP 200 and the plain-text marker `bfv-health-ok` whenever the app can respond. It checks the web process. To verify storage and live updates before the match, create a test game, join from a second device, and claim a region.

For optional monitoring, create a **Keyword** monitor in UptimeRobot with the URL `https://YOUR-SERVICE.onrender.com/health`, the expected keyword `bfv-health-ok`, and a five-minute interval. Run it before and during the match. Its incoming requests can help avoid idle spin-down. Restarts, platform maintenance, and free usage limits can still interrupt the service. [Render health checks](https://render.com/docs/health-checks) · [UptimeRobot free monitoring](https://uptimerobot.com/free-uptime-monitoring/)

### Local development

Run `npm --prefix backend ci` and `npm --prefix frontend ci` from the repository root, then run `npm --prefix backend run dev` and `npm --prefix frontend run dev` in separate terminals. The frontend dev server uses `http://localhost:8080` for the API and Socket.IO by default. Set `VITE_SERVER_URL` when using a different backend URL.

Run `npm --prefix backend test` for the backend tests. To include the Postgres integration test, set `TEST_DATABASE_URL` to the connection string of a disposable local Postgres database.
