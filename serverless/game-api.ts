import {createGame, gameSnapshot, type GameStorage} from './game-store';
import {allowsReset, isMoveId, parseGameId, parseMove, type QueuedMove} from './moves';

function json(data: unknown, status = 200) {
  return Response.json(data, {status, headers: {'Cache-Control': 'no-store'}});
}

export function createGameApi(
  storage: GameStorage,
  enqueue: (move: QueuedMove) => Promise<unknown>,
  resetKey: () => string | undefined = () => process.env.GAME_RESET_KEY,
) {
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const rawId = url.searchParams.get('gameId');
    const gameId = parseGameId(rawId);
    if (rawId !== null && !gameId) return json({error: 'Enter a valid six-character game ID.'}, 400);

    try {
      if (request.method === 'GET' && gameId) {
        const moveId = url.searchParams.get('moveId');
        if (moveId !== null && !isMoveId(moveId)) return json({error: 'Invalid action ID.'}, 400);
        const saved = await storage.read(gameId);
        if (!saved) return json({error: 'Game not found. Check the game ID and try again.'}, 404);
        const receipt = moveId ? saved.record.receipts[moveId]?.receipt : undefined;
        return json({snapshot: gameSnapshot(saved.record), receipt});
      }
      if (request.method === 'POST' && !gameId) {
        return json(await createGame(storage), 201);
      }
      if (request.method === 'POST' && gameId) {
        const input: unknown = await request.json().catch(() => undefined);
        if (!input || typeof input !== 'object' || !('moveId' in input) || !isMoveId(input.moveId) || !('move' in input)) {
          return json({error: 'Invalid game action.'}, 400);
        }
        const move = parseMove(input.move);
        if (!move) return json({error: 'Invalid game action.'}, 400);
        if (move.type === 'reset' && !allowsReset(request.headers.get('Reset-Key'), resetKey())) {
          return json({error: 'Incorrect organizer reset key, or reset is disabled.'}, 403);
        }
        await enqueue({gameId, moveId: input.moveId, move});
        return json({moveId: input.moveId}, 202);
      }
      return json({error: 'Unsupported game request.'}, 405);
    } catch (error) {
      console.error('Game request failed:', error);
      return json({error: 'Unable to load or save the game. Please try again.'}, 503);
    }
  };
}
