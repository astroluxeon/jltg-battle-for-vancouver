import {useCallback, useEffect, useRef, useState} from 'react';
import type {GameUpdate, Move, MoveReceipt} from '../../shared/game-events';
import {readGame, sendMove, subscribeToGame, type GameSelection} from './game-api';

interface PendingMove {
  id: string;
  kind: Move['type'];
  timer?: ReturnType<typeof setTimeout>;
}

export function useGame(selection: GameSelection) {
  const [snapshot, setSnapshot] = useState(selection.snapshot);
  const [connected, setConnected] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{message: string; error: boolean}>();
  const current = useRef<PendingMove | undefined>(undefined);
  const active = useRef(false);

  const settle = useCallback((receipt: MoveReceipt) => {
    const move = current.current;
    if (!active.current || !move || receipt.id !== move.id) return;
    clearTimeout(move.timer);
    current.current = undefined;
    setPending(false);
    if (receipt.error) setNotice({message: receipt.error, error: true});
    else if (move.kind === 'reset') setNotice({message: 'Game reset.', error: false});
  }, []);

  const receive = useCallback((update: GameUpdate) => {
    if (!active.current) return;
    setSnapshot(previous => !previous || update.snapshot.revision >= previous.revision ? update.snapshot : previous);
    if (update.receipt) settle(update.receipt);
  }, [settle]);

  useEffect(() => {
    active.current = true;
    const disconnect = subscribeToGame(selection.id, receive, setConnected);
    return () => {
      active.current = false;
      disconnect();
      clearTimeout(current.current?.timer);
      current.current = undefined;
    };
  }, [selection.id, receive]);

  const submit = async (move: Move, resetKey?: string) => {
    if (!active.current || current.current) return;
    const pendingMove = {id: crypto.randomUUID?.() ?? 'local-action', kind: move.type} satisfies PendingMove;
    current.current = pendingMove;
    setPending(true);
    setNotice(undefined);

    const checkReceipt = (attempt: number) => {
      if (!active.current || current.current !== pendingMove) return;
      current.current.timer = setTimeout(async () => {
        try {
          receive(await readGame(selection.id, pendingMove.id));
        } catch {
          // A temporary network interruption can clear before the next check.
        }
        if (current.current !== pendingMove) return;
        if (attempt < 3) checkReceipt(attempt + 1);
        else settle({id: pendingMove.id, error: 'Could not confirm the action. Check the board before trying again.'});
      }, 3000);
    };

    try {
      const {queued} = await sendMove(selection.id, pendingMove.id, move, resetKey, AbortSignal.timeout(8000));
      if (queued) checkReceipt(1);
      else settle({id: pendingMove.id});
    } catch (error) {
      if (error instanceof TypeError || (error instanceof DOMException && error.name === 'TimeoutError')) {
        checkReceipt(1);
      } else {
        settle({id: pendingMove.id, error: error instanceof Error ? error.message : 'Unable to send the action.'});
      }
    }
  };

  return {snapshot, connected, pending, notice, submit};
}
