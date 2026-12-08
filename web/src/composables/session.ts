// The page's one Session (app/session.ts, framework-free), with its state mirrored into Vue refs
// so components update by themselves. Session signals changes with 'state' and 'live' events.

import { shallowRef, type Ref } from 'vue';
import { Session, type SessionMode } from '../app/session';
import type { DeviceInfo, LiveReading } from '../hal/models';

export interface SessionState {
  readonly session: Session;
  readonly mode: Readonly<Ref<SessionMode>>;
  /** Identity of the logger; kept after a disconnect for display. */
  readonly info: Readonly<Ref<DeviceInfo | null>>;
  readonly connected: Readonly<Ref<boolean>>;
  /** Why the last connect or call failed; null while connected. */
  readonly lastError: Readonly<Ref<string | null>>;
  readonly live: Readonly<Ref<LiveReading | null>>;
}

function create(session: Session): SessionState {
  const mode = shallowRef(session.mode);
  const info = shallowRef(session.info);
  const connected = shallowRef(session.isConnected);
  const lastError = shallowRef(session.lastError);
  const live = shallowRef(session.lastLive);
  session.addEventListener('state', () => {
    mode.value = session.mode;
    info.value = session.info;
    connected.value = session.isConnected;
    lastError.value = session.lastError;
    live.value = session.lastLive;
  });
  session.addEventListener('live', () => (live.value = session.lastLive));
  return { session, mode, info, connected, lastError, live };
}

let state: SessionState | null = null;

export function useSession(): SessionState {
  return (state ??= create(new Session()));
}

/** Tests: start over with a fresh Session. */
export function resetSessionForTests() {
  state = null;
}
