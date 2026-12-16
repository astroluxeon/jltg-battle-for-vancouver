import {blobStorage, gameSnapshot} from '../serverless/game-store';
import {createLiveServer} from '../serverless/live-server';
import {receiveUpdates} from '../serverless/queues';

const {server} = createLiveServer(async id => {
  const game = await blobStorage.read(id);
  if (game) return gameSnapshot(game.record);
}, receiveUpdates);

export default server;
