const storageKey = 'bfv.rememberedGame';
const rememberForMs = 12 * 60 * 60 * 1000;

function readSavedGame(): {gameId?: unknown; expiresAt?: unknown} | null {
  try {
    return JSON.parse(window.localStorage.getItem(storageKey) ?? 'null');
  } catch {
    return null;
  }
}

export function getRememberedGameId(): string | null {
  const saved = readSavedGame();
  if (typeof saved?.gameId !== 'string' || !/^[A-Z2-9]{6}$/.test(saved.gameId)) return null;
  if (typeof saved.expiresAt !== 'number' || !Number.isFinite(saved.expiresAt) || saved.expiresAt <= Date.now()) {
    return null;
  }
  return saved.gameId;
}

export function rememberGame(gameId: string): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify({gameId, expiresAt: Date.now() + rememberForMs}));
  } catch {
    // The game still works when browser storage is unavailable.
  }
}

export function forgetGame(gameId: string): void {
  if (readSavedGame()?.gameId !== gameId) return;
  try {
    window.localStorage.removeItem(storageKey);
  } catch {
    // The selection can still be cleared from the current tab.
  }
}
