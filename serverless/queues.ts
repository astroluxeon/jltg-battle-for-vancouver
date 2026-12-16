import {PollingQueueClient, QueueClient, type VercelRegion} from '@vercel/queue';
import type {GameUpdate} from '../shared/game-events';
import type {QueuedMove} from './moves';
import {saveMove, type GameStorage} from './game-store';

export const movesTopic = 'game-moves';
const region = (process.env.VERCEL_REGION || 'pdx1') as VercelRegion;
export const moveQueue = new QueueClient({region});
// Game events can reach sockets that were opened just before a redeploy.
const eventQueue = new PollingQueueClient({region, deploymentId: null});

const eventTopic = (gameId: string) => `game-updates-${gameId}`;

export async function enqueueMove(command: QueuedMove) {
  await moveQueue.send(movesTopic, command, {
    idempotencyKey: `${command.gameId}-${command.moveId}`,
    retentionSeconds: 12 * 60 * 60,
  });
}

export function processMoves(
  storage: GameStorage,
  publish: (gameId: string, moveId: string, update: GameUpdate) => Promise<unknown>,
) {
  return async (command: QueuedMove) => {
    const update = await saveMove(storage, command.gameId, command.moveId, command.move);
    if (update) await publish(command.gameId, command.moveId, update);
  };
}

export function publishUpdate(gameId: string, moveId: string, update: GameUpdate) {
  return eventQueue.send(eventTopic(gameId), update, {idempotencyKey: moveId, retentionSeconds: 120});
}

export async function receiveUpdates(gameId: string, group: string, onUpdate: (update: GameUpdate) => void) {
  await eventQueue.receive<GameUpdate>(eventTopic(gameId), group, async update => {
    onUpdate(update);
  }, {limit: 10, visibilityTimeoutSeconds: 30});
}
