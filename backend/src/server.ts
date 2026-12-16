import express, {Request, Response, NextFunction} from 'express';
import http from 'http';
import {timingSafeEqual} from 'node:crypto';
import {access} from 'node:fs/promises';
import path from 'node:path';
import {Pool} from 'pg';
import {Server} from 'socket.io';
import cors from 'cors';
import {GameService} from './game-service';
import {GameRepository, GameStore} from './game-store';
import {PostgresGameStore} from './postgres-game-store';
import {Team, Lock} from "../../shared/types";
import {normalizeGameId} from '../../shared/game-id';

interface ServerOptions {
  frontendDirectory?: string | undefined;
  resetKey?: string | null;
}

function matchesResetKey(supplied: string | undefined, configured: string | null) {
  if (!supplied || !configured) return false;
  const actual = Buffer.from(supplied);
  const expected = Buffer.from(configured);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function createGameServer(gameStore: GameRepository, options: ServerOptions = {}) {
  const app = express();
  const server = http.createServer(app);
  const games = express.Router({mergeParams: true});

  const io = new Server(server, {
    cors: {
      origin: "*",
      methods: ["GET", "POST"]
    }
  });

  app.get('/health', (_req, res) => {
    res.set('Cache-Control', 'no-store').type('text/plain').send('bfv-health-ok\n');
  });

  app.use(cors());
  app.use(express.json());

  const getGameState = (gameService: GameService) => ({
    regions: gameService.getRegions(),
    challenges: gameService.getChallenges(),
    battles: gameService.getBattles()
  });

  const gameId = (req: Request) => normalizeGameId(req.params.gameId as string);
  const gameNotFound = (res: Response) =>
    res.status(404).json({error: 'Game not found. Check the game ID and try again.'});
  const updateGame = async (req: Request, res: Response, update: (game: GameService) => Promise<unknown>, status = 200) => {
    const id = gameId(req);
    const game = await gameStore.updateGame(id, update);
    if (!game) return gameNotFound(res);
    io.to(id).emit('gameStateUpdate', getGameState(game));
    return res.sendStatus(status);
  };

  io.use(async (socket, next) => {
    try {
      const id = socket.handshake.auth.gameId;
      if (typeof id !== 'string' || !await gameStore.loadGame(id)) {
        return next(new Error('Game not found.'));
      }
      socket.handshake.auth.gameId = normalizeGameId(id);
      next();
    } catch (error) {
      console.error('Unable to load game:', error);
      next(new Error('Unable to load the game. Please try again.'));
    }
  });

  io.on('connection', async socket => {
    const id = socket.handshake.auth.gameId as string;
    let sentUpdate = false;
    const trackUpdate = (event: string) => { if (event === 'gameStateUpdate') sentUpdate = true; };
    socket.onAnyOutgoing(trackUpdate);
    socket.join(id);
    try {
      const game = await gameStore.loadGame(id);
      // A broadcast during this read already sent the client an up-to-date state.
      if (game && socket.connected && !sentUpdate) socket.emit('gameStateUpdate', getGameState(game));
    } catch (error) {
      console.error('Unable to send initial game state:', error);
    } finally {
      socket.offAnyOutgoing(trackUpdate);
    }
  });

  app.post('/api/games', async (_req: Request, res: Response) => {
    const id = await gameStore.createGame();
    res.status(201).json({id});
  });

  games.use(async (req: Request, res: Response, next: NextFunction) => {
    res.set('Cache-Control', 'no-store');
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const gameService = await gameStore.loadGame(gameId(req));
    if (!gameService) return gameNotFound(res);
    res.locals.gameService = gameService;
    next();
  });

  games.get('/data', (req: Request, res: Response) => {
    const data = getGameState(res.locals.gameService);
    console.log(`Loaded game: ${normalizeGameId(req.params.gameId as string)}`);
    res.json(data);
  });
  games.get('/regions', (_req: Request, res: Response) => res.json(res.locals.gameService.getRegions()));
  games.get('/challenges', (_req: Request, res: Response) => res.json(res.locals.gameService.getChallenges()));
  games.get('/battles', (_req: Request, res: Response) => res.json(res.locals.gameService.getBattles()));

  games.post('/undo', (req: Request, res: Response) => updateGame(req, res, game => game.undo()));

  games.post('/battles/new', (req: Request, res: Response) => updateGame(req, res, game => game.startBattle()));

  games.post('/reset', async (req: Request, res: Response) => {
    const supplied = req.header('Reset-Key');
    if (options.resetKey !== undefined) {
      if (!matchesResetKey(supplied, options.resetKey)) return res.sendStatus(403);
      return updateGame(req, res, game => game.initializeNewGame());
    }
    const resetKey = supplied?.toLowerCase();
    if (resetKey === 'banana') {
      return updateGame(req, res, game => game.loadFromFile(), 403);
    } else if (resetKey?.startsWith('banana ')) {
      const swapChallenges = resetKey.match(/^banana\s+(\d+)\s+(\d+)$/);
      if (swapChallenges) {
        const deactivate = parseInt(swapChallenges[1]!, 10);
        const activate = parseInt(swapChallenges[2]!, 10);
        return updateGame(req, res, game => game.swapActiveChallenge(deactivate, activate), 403);
      }
    } else if (resetKey === 'peach') {
      return updateGame(req, res, game => game.clearUndoStack(), 403);
    } else if (resetKey === 'bloodorange') {
      return updateGame(req, res, game => game.initializeNewGame());
    }
    return res.sendStatus(403);
  });

  games.post('/challenges/:id', async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const team = parseTeam(req.query.team);
    if (!team || !Number.isSafeInteger(id)) return res.status(400).send('Invalid team or challenge ID.');
    return updateGame(req, res, game => game.completeChallenge(id, team));
  });

  games.post('/battles/:id', async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const team = parseTeam(req.query.team);
    if (!team || !Number.isSafeInteger(id)) return res.status(400).send('Invalid team or battle ID.');
    return updateGame(req, res, game => game.completeBattle(id, team));
  });

  games.post('/regions/:id/claim', async (req: Request, res: Response) => {
    const id = req.params.id as string;
    const team = parseTeam(req.query.team);
    if (!team) return res.status(400).send('Invalid team.');
    return updateGame(req, res, game => game.claimRegion(id, team));
  });

  games.post('/regions/:id/lock', async (req: Request, res: Response) => {
    const id = req.params.id as string;
    const lock = parseLock(req.query.lock);
    if (!lock) return res.status(400).send('Invalid lock state.');
    return updateGame(req, res, game => game.lockRegion(id, lock));
  });

  app.use('/api/games/:gameId', games);
  if (options.frontendDirectory) app.use(express.static(options.frontendDirectory));
  app.use((error: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Game request failed:', error);
    res.status(500).json({error: 'Unable to load or save the game. Please try again.'});
  });

  return {server, io};
}

function parseTeam(value: unknown): Team | undefined {
  const team = typeof value === 'string' ? value.toUpperCase() : undefined;
  if (team === 'RED' || team === 'BLUE' || team === 'NONE') return team;
}

function parseLock(value: unknown): Lock | undefined {
  const lock = typeof value === 'string' ? value.toUpperCase() : undefined;
  if (lock === 'NONE' || lock === 'LOCK' || lock === 'BATTLE') return lock;
}

async function startServer() {
  try {
    const {DATABASE_URL, GAME_DATA_FILE} = process.env;
    if (DATABASE_URL && GAME_DATA_FILE) throw new Error('Configure either DATABASE_URL or GAME_DATA_FILE.');
    if (process.env.RENDER === 'true' && !DATABASE_URL && !GAME_DATA_FILE) {
      throw new Error('Render requires DATABASE_URL or a persistent GAME_DATA_FILE.');
    }
    let gameStore: GameRepository;
    if (DATABASE_URL) {
      const pool = new Pool({connectionString: DATABASE_URL, max: 5, connectionTimeoutMillis: 5000});
      pool.on('error', error => console.error('Postgres connection lost:', error));
      gameStore = new PostgresGameStore(pool);
    } else {
      gameStore = new GameStore(GAME_DATA_FILE);
    }
    const render = process.env.RENDER === 'true' || process.env.SERVE_FRONTEND === 'true';
    const frontendDirectory = render ? path.resolve('../frontend/dist') : undefined;
    if (frontendDirectory) await access(path.join(frontendDirectory, 'index.html'));
    const {server} = createGameServer(gameStore, render
      ? {frontendDirectory, resetKey: process.env.GAME_RESET_KEY ?? null}
      : {});
    const port = Number(process.env.PORT ?? 8080);
    server.listen(port, '0.0.0.0', () => {
      console.log(`Server is running on port ${port}`);
    });
  } catch (error) {
    console.error("Failed to start server: ", error);
    process.exitCode = 1;
  }
}

if (require.main === module) void startServer();
