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
type HistoryEntry = HistoryState & HistoryAction;
type SavedHistoryEntry = HistoryState & Partial<HistoryAction> & {keywordAction?: true};
type SavedLogEntry = GameLogEntry & {cardAction: boolean};

function loadHistory(entries: SavedHistoryEntry[]): HistoryEntry[] {
  // Older saves could contain a replacement and card snapshots from before it.
  const boundary = entries.findLastIndex(entry => entry.keywordAction || entry.action?.includes(' replaced by ')
    || entry.action?.startsWith('replace “'));
  const available = entries.filter((entry, index) => 'region' in entry || index > boundary);
  return structuredClone(available).map(entry => ({
    ...entry,
    id: entry.id ?? randomUUID(),
    action: entry.action ?? 'Previous action'
  }));
}

function swapCards(challenges: Challenge[], deactivate: number, activate: number): boolean {
  const outgoing = challenges.find(c => c.id === deactivate);
  const incoming = challenges.find(c => c.id === activate);
  if (outgoing?.status !== 'ACTIVE' || incoming?.status !== 'INACTIVE') return false;
  outgoing.status = 'INACTIVE';
  incoming.status = 'ACTIVE';
  return true;
}

function updateHistoryAfterSwap(stack: HistoryEntry[], deactivate: number, activate: number): HistoryEntry[] {
  // Keep independent map moves even when an older deck cannot accept the replacement.
  let compatible = true;
  return stack.toReversed().filter(entry => {
    if ('region' in entry) return true;
    if (compatible) compatible = swapCards(entry.challenges, deactivate, activate);
    return compatible;
  }).reverse();
}

export interface SavedGame {
  data: GameState;
  undoStack?: SavedHistoryEntry[];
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
    private readonly defaultFile = DEFAULT_FILE,
    private readonly gameId?: string
  ) {
    this.data = structuredClone(savedGame.data);
    this.undoStack = loadHistory(savedGame.undoStack ?? []);
    this.redoStack = loadHistory(savedGame.redoStack ?? []);
    this.gameLog = structuredClone(savedGame.gameLog ?? []);
    this.challengesHidden = savedGame.challengesHidden ?? false;
  }

  public async loadFromFile(): Promise<void> {
    const savedGame = await this.reload();
    this.data = structuredClone(savedGame.data);
    this.undoStack = loadHistory(savedGame.undoStack ?? []);
    this.redoStack = loadHistory(savedGame.redoStack ?? []);
    this.gameLog = structuredClone(savedGame.gameLog ?? []);
    this.challengesHidden = savedGame.challengesHidden ?? false;
    this.reportCommand('Reloaded game from disk');
  }

  private reportCommand(message: string): void {
    console.log(this.gameId ? `[${this.gameId}] ${message}` : message);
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

  private clearPlayerHistory(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.gameLog = [];
  }

  public async initializeNewGame(): Promise<void> {
    const data = await fs.readFile(this.defaultFile, 'utf-8');
    this.data = JSON.parse(data);
    this.clearPlayerHistory();

    for (let i = 0; i < ACTIVE_DECK_SIZE; i++) {
      this.drawChallenge();
    }

    await this.saveToFile();
  }

  public async resetGame(): Promise<void> {
    await this.initializeNewGame();
    this.reportCommand('Game reset');
  }

  private displayAction(entry: SavedLogEntry): string {
    return this.challengesHidden && entry.cardAction ? 'Challenge action hidden' : entry.action;
  }

  public getLogSize(): number {
    return this.gameLog.length;
  }

  public getGameLog(): GameLogEntry[] {
    return this.gameLog.map(entry => ({
      timestamp: entry.timestamp,
      action: this.displayAction(entry)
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

  private async saveAction(entry: HistoryEntry, command?: 'Undo' | 'Redo'): Promise<void> {
    if (!command) {
      this.undoStack.push(entry);
      if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift();
      this.redoStack = [];
    }
    const record = {
      timestamp: new Date().toISOString(),
      action: command ? `${command} ${entry.action}` : entry.action,
      cardAction: !('region' in entry)
    };
    this.gameLog.push(record);
    await this.saveToFile();
    console.log(this.displayAction(record));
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
    this.reportCommand(this.challengesHidden ? 'Challenges hidden' : 'Challenges revealed');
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
      const previous = this.snapshot(`${challenge.id}. ${challenge.name} ${outcome}`);
      challenge.status = 'COMPLETED';
      challenge.team = team;
      this.drawChallenge();
      await this.saveAction(previous);
    }
  }

  public async startBattle(): Promise<Challenge | null> {
    if (this.challengesHidden) return null;
    const battle = this.pickInactiveCard(this.data.battles);
    if (!battle) return null;
    const previous = this.snapshot(`${battle.id}. ${battle.name} started`);
    battle.status = 'ACTIVE';
    await this.saveAction(previous);
    return battle;
  }

  public async completeBattle(id: number, team: Team): Promise<void> {
    const battle = this.data.battles.find(c => c.id === id);

    if (battle && battle.status === 'ACTIVE') {
      const previous = this.snapshot(`${battle.id}. ${battle.name} won by ${team}`);
      battle.status = 'COMPLETED';
      battle.team = team;
      await this.saveAction(previous);
    }
  }

  public async claimRegion(id: string, team: Team): Promise<void> {
    const region = Object.hasOwn(this.data.regions, id) ? this.data.regions[id] : undefined;

    if (region) {
      if (region.lock !== 'NONE' || region.team === team || !['RED', 'BLUE', 'NONE'].includes(team)) return;
      const action = team === 'NONE' ? `${region.name} reset` : `${region.name} claimed by ${team}`;
      const previous = this.snapshot(action, region);
      region.team = team;
      await this.saveAction(previous);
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
      const previous = this.snapshot(action, region);
      region.lock = lock;
      await this.saveAction(previous);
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
      destination.push(this.snapshot(entry.action));
      this.data.challenges = entry.challenges;
      this.data.battles = entry.battles;
    }
    source.pop();
    await this.saveAction(entry, command);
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
    if (!swapCards(this.data.challenges, deactivate, activate)) {
      this.reportCommand(`Challenge replacement rejected: ${deactivate} → ${activate}`);
      return;
    }
    this.undoStack = updateHistoryAfterSwap(this.undoStack, deactivate, activate);
    this.redoStack = updateHistoryAfterSwap(this.redoStack, deactivate, activate);
    await this.saveToFile();
    this.reportCommand(`Challenge ${deactivate} replaced by ${activate}`);
  }

  public async clearUndoStack(): Promise<void> {
    this.clearPlayerHistory();
    await this.saveToFile();
    this.reportCommand('Cleared undo, redo and website log');
  }
}
