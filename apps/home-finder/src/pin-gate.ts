export interface PinGate {
  send(lat: number, lon: number, canSend: boolean): void;
  finish(stillActive: boolean): void;
  reset(): void;
}

/**
 * Keeps at most one worker request in flight per draggable pin. While busy, the newest
 * position is queued and sent when the current request finishes.
 */
export function createPinGate(dispatch: (lat: number, lon: number) => void): PinGate {
  let busy = false;
  let queued: { lat: number; lon: number } | null = null;
  return {
    send(lat, lon, canSend) {
      if (!canSend || busy) {
        queued = { lat, lon };
        return;
      }
      busy = true;
      queued = null;
      dispatch(lat, lon);
    },
    finish(stillActive) {
      busy = false;
      if (queued && stillActive) {
        const next = queued;
        queued = null;
        busy = true;
        dispatch(next.lat, next.lon);
      }
    },
    reset() {
      busy = false;
      queued = null;
    },
  };
}
