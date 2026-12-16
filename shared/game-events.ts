import type {Challenge, Lock, Region, Team} from './types';

export interface GameSnapshot {
  regions: Region[];
  challenges: Challenge[];
  battles: Challenge[];
  revision: number;
}

export type Move =
  | {type: 'undo' | 'reset' | 'startBattle'}
  | {type: 'completeChallenge' | 'completeBattle'; id: number; team: Team}
  | {type: 'claimRegion'; id: string; team: Team}
  | {type: 'lockRegion'; id: string; lock: Lock};

export interface MoveReceipt {
  id: string;
  error?: string;
}

export interface GameUpdate {
  snapshot: GameSnapshot;
  receipt?: MoveReceipt;
}
