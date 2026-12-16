import {createGameApi} from '../serverless/game-api';
import {blobStorage} from '../serverless/game-store';
import {enqueueMove} from '../serverless/queues';

export default {fetch: createGameApi(blobStorage, enqueueMove)};
