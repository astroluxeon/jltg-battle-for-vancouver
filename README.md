# Jet Lag: The Game – Battle for Vancouver Dashboard

## Deploy on Vercel

1. Import this repository into Vercel and use the **repository root** as the project root. Select Node.js 24. The Vite build, Node Functions, queue trigger, and Portland region are configured in `vercel.json`.
2. In the production environment's **Branch Tracking** settings, select `deploy/vercel`. A preview of that branch also works if you connect storage to the Preview environment and provide players with a reachable URL. Deploy or redeploy `deploy/vercel` after selecting the environment and connecting storage.
3. Create a **private Vercel Blob** store and connect it to the same project and environment. Use the store's generated Vercel credentials and keep them server-side. The app uses Vercel Queues with the project's OIDC credentials. The move consumer is registered by `vercel.json`.
4. Set a server-side `GAME_RESET_KEY` if the organizer should be able to reset a hosted game. Set it separately from the six-character game ID. Leave `VITE_SERVER_URL` unset on Vercel so the dashboard uses the same deployment for the API and live updates.
5. Open the deployed dashboard on two devices, create one game, and load that same ID on the second device. Try claiming and clearing a region, starting a battle, and undoing an action. Verify the second screen catches up after disconnecting and that the same game ID survives a redeploy. Test at least one five-minute connection rollover before game day.

The hosted app stores each game and its undo history at `games/<ID>.json` in Blob. Game actions are queued and applied once. A versioned update goes to phones over Socket.IO after the save succeeds. The dashboard opens a replacement socket before Hobby's five-minute function limit and resynchronizes from Blob. Queue polling runs only for games with connected clients and does not read Blob on each tick.

### Import existing saves

Use a read/write token for the target private Blob store. Make `BLOB_READ_WRITE_TOKEN` available in the shell, or put it in the ignored `.env.local` and use the command below. Run from the repository root after `npm ci`.

```sh
node --env-file-if-exists=.env.local --import tsx serverless/import-saves.ts "path/to/game-data.json"
```

The importer keeps game IDs and undo history and skips IDs already present in Blob. For an old single-game save, load it on the local backend first so it is migrated to the format keyed by game ID.

## Run and check locally

With Node.js 24, run `npm ci` from the repository root. Run these commands in separate terminals to use the existing local server and its local JSON saves.

```sh
npm run dev --workspace backend
npm run dev --workspace frontend
```

The frontend dev server uses `http://localhost:8080` by default. Set `VITE_SERVER_URL` in `frontend/.env.local` to reach a different local backend.

```sh
npm run build
npm test
npm run lint --workspace frontend
```

- [Vercel branch tracking](https://vercel.com/docs/git#customizing-the-production-branch)
- [Private Blob storage](https://vercel.com/docs/vercel-blob/private-storage)
- [Vercel Queues](https://vercel.com/docs/queues)
