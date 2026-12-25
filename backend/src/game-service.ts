import fs from 'fs/promises';
import path from 'path';
import {randomUUID} from 'node:crypto';
import {GameState, Region, Challenge, Team, Lock, ChallengeState, HistoryAction, GameLogEntry} from '../../shared/types';

const DEFAULT_FILE = path.join(process.cwd(), 'game-default.json');
const ACTIVE_DECK_SIZE = 6;
const MAX_HISTORY = 20;
const lockNames = {NONE: 'unlocked', LOCK: 'locked', BATTLE: 'battle locked'};

function shuffle<T>(array: T[]): void {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j]!, array[i]!];
  }
}

type HistoryState = ChallengeState | {region: Region};
type HistoryEntry = HistoryState & HistoryAction & {keywordAction?: true};
type SavedHistoryEntry = HistoryState & Partial<HistoryAction> & {keywordAction?: true};
type SavedLogEntry = GameLogEntry & {cardAction: boolean};

function loadHistory(entries: SavedHistoryEntry[]): HistoryEntry[] {
  return structuredClone(entries).map(entry => ({
    ...entry,
    id: entry.id ?? randomUUID(),
    action: entry.action ?? 'Previous action'
  }));
}

export interface SavedGame {
  data: GameState;
  undoStack: SavedHistoryEntry[];
  redoStack?: SavedHistoryEntry[];
  gameLog?: SavedLogEntry[];
  challengesHidden?: boolean;
}

export class GameService {
  private data: GameState;
  private undoStack: HistoryEntry[];
  private redoStack: HistoryEntry[];
  private gameLog: SavedLogEntry[];
  private challengesHidden: boolean;

  constructor(
    savedGame: SavedGame,
    private readonly persist: (game: SavedGame) => Promise<void>,
    private readonly reload: () => Promise<SavedGame>,
    private readonly defaultFile = DEFAULT_FILE
  ) {
    this.data = structuredClone(savedGame.data);
    this.undoStack = loadHistory(savedGame.undoStack);
    this.redoStack = loadHistory(savedGame.redoStack ?? []);
    this.gameLog = structuredClone(savedGame.gameLog ?? []);
    this.challengesHidden = savedGame.challengesHidden ?? false;
  }

  public async loadFromFile(): Promise<void> {
    const savedGame = await this.reload();
    this.data = structuredClone(savedGame.data);
    this.undoStack = loadHistory(savedGame.undoStack);
    this.redoStack = loadHistory(savedGame.redoStack ?? []);
    this.gameLog = structuredClone(savedGame.gameLog ?? []);
    this.challengesHidden = savedGame.challengesHidden ?? false;
  }

  private async saveToFile(): Promise<void> {
    await this.persist({
      data: this.data,
      undoStack: this.undoStack,
      redoStack: this.redoStack,
      gameLog: this.gameLog,
      challengesHidden: this.challengesHidden
    });
  }

  private clearHistory(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.gameLog = [];
  }

  public async initializeNewGame(): Promise<void> {
    const data = await fs.readFile(this.defaultFile, 'utf-8');
    this.data = JSON.parse(data);
    this.clearHistory();

    for (let i = 0; i < ACTIVE_DECK_SIZE; i++) {
      this.drawChallenge();
    }

    await this.saveToFile();
  }

  private logAction(action: string, cardAction: boolean): void {
    this.gameLog.push({timestamp: new Date().toISOString(), action, cardAction});
  }

  public getLogSize(): number {
    return this.gameLog.length;
  }

  public getGameLog(): GameLogEntry[] {
    return this.gameLog.map(({timestamp, action, cardAction}) => ({
      timestamp,
      action: this.challengesHidden && cardAction ? 'Challenge action hidden' : action
    }));
  }

  private snapshot(action: string, region?: Region): HistoryEntry {
    const id = randomUUID();
    if (region) return {id, action, region: structuredClone(region)};
    return {
      id,
      action,
      challenges: structuredClone(this.data.challenges),
      battles: structuredClone(this.data.battles)
    };
  }

  private remember(entry: HistoryEntry): void {
    this.undoStack.push(entry);
    if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift();
    this.redoStack = [];
  }

  private saveGameState(action: string, region?: Region): void {
    this.remember(this.snapshot(action, region));
    this.logAction(action, !region);
  }

  public getChallenges(): Challenge[] {
    return this.challengesHidden ? [] : this.data.challenges;
  }

  public getBattles(): Challenge[] {
    return this.challengesHidden ? [] : this.data.battles;
  }

  public areChallengesHidden(): boolean {
    return this.challengesHidden;
  }

  public async toggleChallengeVisibility(): Promise<void> {
    this.challengesHidden = !this.challengesHidden;
    await this.saveToFile();
  }

  public getRegions(): Region[] {
    return Object.values(this.data.regions);
  }

  private pickInactiveCard(deck: Challenge[]): Challenge | undefined {
    const inactive = deck.filter(c => c.status === 'INACTIVE');
    shuffle(inactive);
    return inactive[0];
  }

  private drawChallenge(): void {
    const challenge = this.pickInactiveCard(this.data.challenges);
    if (challenge) challenge.status = 'ACTIVE';
  }

  public async completeChallenge(id: number, team: Team): Promise<void> {
    const challenge = this.data.challenges.find(c => c.id === id);

    if (challenge && challenge.status === 'ACTIVE') {
      const outcome = team === 'NONE' ? 'skipped' : `completed by ${team}`;
      this.saveGameState(`${challenge.id}. ${challenge.name} ${outcome}`);
      challenge.status = 'COMPLETED';
      challenge.team = team;
      this.drawChallenge();
      await this.saveToFile();
    }
  }

  public async startBattle(): Promise<Challenge | null> {
    if (this.challengesHidden) return null;
    const battle = this.pickInactiveCard(this.data.battles);
    if (!battle) return null;
    this.saveGameState(`${battle.id}. ${battle.name} started`);
    battle.status = 'ACTIVE';
    await this.saveToFile();
    return battle;
  }

  public async completeBattle(id: number, team: Team): Promise<void> {
    const battle = this.data.battles.find(c => c.id === id);

    if (battle && battle.status === 'ACTIVE') {
      this.saveGameState(`${battle.id}. ${battle.name} won by ${team}`);
      battle.status = 'COMPLETED';
      battle.team = team;
      await this.saveToFile();
    }
  }

  public async claimRegion(id: string, team: Team): Promise<void> {
    const region = Object.hasOwn(this.data.regions, id) ? this.data.regions[id] : undefined;

    if (region) {
      if (region.lock !== 'NONE' || region.team === team || !['RED', 'BLUE', 'NONE'].includes(team)) return;
      const action = team === 'NONE' ? `${region.name} reset` : `${region.name} claimed by ${team}`;
      this.saveGameState(action, region);
      region.team = team;
      await this.saveToFile();
      console.log(action);
    } else {
      console.log(`Region ${id} not found.`);
    }
  }

  public async lockRegion(id: string, lock: Lock): Promise<void> {
    const region = Object.hasOwn(this.data.regions, id) ? this.data.regions[id] : undefined;

    if (region) {
      if (region.lock === lock || !Object.hasOwn(lockNames, lock)) return;
      const owner = region.team === 'NONE' ? '' : ` by ${region.team}`;
      const action = `${region.name} ${lockNames[lock]}${owner}`;
      this.saveGameState(action, region);
      region.lock = lock;
      await this.saveToFile();

      console.log(action);
    }
  }

  public hasUndoHistory(): boolean {
    return this.undoStack.length > 0;
  }

  public getUndoAction(): HistoryAction | null {
    const entry = this.undoStack.at(-1);
    if (!entry) return null;
    const hidden = this.challengesHidden && !('region' in entry);
    return {id: entry.id, action: hidden ? 'Previous action' : entry.action};
  }

  public getRedoAction(): HistoryAction | null {
    const entry = this.redoStack.at(-1);
    if (!entry || (this.challengesHidden && !('region' in entry))) return null;
    return {id: entry.id, action: entry.action};
  }

  private async restore(command: 'Undo' | 'Redo', expectedId?: string): Promise<boolean> {
    const source = command === 'Undo' ? this.undoStack : this.redoStack;
    const destination = command === 'Undo' ? this.redoStack : this.undoStack;
    const entry = source.at(-1);
    if (!entry || (expectedId !== undefined && entry.id !== expectedId)) return false;
    if ('region' in entry) {
      const current = this.data.regions[entry.region.id];
      if (!current) return false;
      destination.push(this.snapshot(entry.action, current));
      this.data.regions[entry.region.id] = entry.region;
    } else {
      const inverse = this.snapshot(entry.action);
      if (entry.keywordAction) inverse.keywordAction = true;
      destination.push(inverse);
      this.data.challenges = entry.challenges;
      this.data.battles = entry.battles;
    }
    source.pop();
    if (!entry.keywordAction) this.logAction(`${command} ${entry.action}`, !('region' in entry));
    await this.saveToFile();
    return true;
  }

  public async undo(expectedId?: string): Promise<boolean> {
    return this.restore('Undo', expectedId);
  }

  public async redo(expectedId?: string): Promise<boolean> {
    if (!this.getRedoAction()) return false;
    return this.restore('Redo', expectedId);
  }

  public async swapActiveChallenge(deactivate: number, activate: number): Promise<void> {
    const challenge1 = this.data.challenges.find(c => c.id === deactivate);
    const challenge2 = this.data.challenges.find(c => c.id === activate);

    if (challenge1?.status === 'ACTIVE' && challenge2?.status === 'INACTIVE') {
      const action = `${challenge1.id}. ${challenge1.name} replaced by ${challenge2.id}. ${challenge2.name}`;
      this.remember({...this.snapshot(action), keywordAction: true});
      challenge1.status = 'INACTIVE';
      challenge2.status = 'ACTIVE';
    }

    await this.saveToFile();
  }

  public async clearUndoStack(): Promise<void> {
    this.clearHistory();
    await this.saveToFile();
  }
}
