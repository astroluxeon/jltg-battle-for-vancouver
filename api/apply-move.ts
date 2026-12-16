import {blobStorage} from '../serverless/game-store';
import {moveQueue, processMoves, publishUpdate} from '../serverless/queues';

export default {fetch: moveQueue.handleCallback(processMoves(blobStorage, publishUpdate))};
