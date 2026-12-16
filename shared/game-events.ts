import type {Challenge, Lock, Region, Team} from './types';

export interface GameSnapshot {
  regions: Region[];
  challenges: Challenge[];
  battles: Challenge[];
  revision: number;
}

export type Move =
  | {type: 'undo' | 'reset' | 'startBattle'}
  | {type: 'completeChallenge' | 'completeBattle'; id: number; team: Exclude<Team, 'NONE'>}
  | {type: 'claimRegion'; id: string; team: Exclude<Team, 'NONE'>}
  | {type: 'lockRegion'; id: string; lock: Lock};

export interface MoveReceipt {
  id: string;
  error?: string;
}

export interface GameUpdate {
  snapshot: GameSnapshot;
  receipt?: MoveReceipt;
}
