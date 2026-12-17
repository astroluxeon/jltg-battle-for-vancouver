# Jet Lag: The Game – Battle for Vancouver Dashboard

## Deploy to Render

In the [Render Dashboard](https://dashboard.render.com/), choose **New → Blueprint** and connect this GitHub repository. Set **Branch** to `deploy/render` and use the default Blueprint path, `render.yaml`. Render creates the `jetlagvancouver` web service in Oregon with a 1 GB persistent disk. [Render Blueprint setup](https://render.com/docs/infrastructure-as-code)

Open the web service's `.onrender.com` URL after the first deploy. Share that URL and the game ID with the players. The same service serves the dashboard, API, and Socket.IO connections. Render generates a `GAME_RESET_KEY` in the web service's **Environment** tab. Use that key when the dashboard prompts the organizer to reset a game.

The service stays running when idle and saves games to `/var/data/game-data.json` on the persistent disk. Saves survive restarts and redeploys. Apply changes between games because deploys with a persistent disk briefly interrupt the service. [Render persistent disks](https://render.com/docs/disks)

### Health check

The Blueprint configures Render to check `GET /health`. The endpoint returns HTTP 200 and the plain-text marker `bfv-health-ok` whenever the web process can respond. Before the match, create a test game, join from a second device, and claim a region. Confirm both devices update and that the claim survives a service restart. [Render health checks](https://render.com/docs/health-checks)

### Local development

Run `npm --prefix backend ci` and `npm --prefix frontend ci` from the repository root, then run `npm --prefix backend run dev` and `npm --prefix frontend run dev` in separate terminals. The frontend dev server uses `http://localhost:8080` for the API and Socket.IO by default. Set `VITE_SERVER_URL` when using a different backend URL.

Run `npm --prefix backend test` for the backend tests.
