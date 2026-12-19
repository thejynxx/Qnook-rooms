// Decides what a browser's player must do to match the room. Pure: no clocks, no player calls.
import { positionAt, type PlaybackState } from '../playback';

/** What the player is doing. "ad" and "buffering" are never corrected. */
export type PlayerPhase = 'unstarted' | 'cued' | 'playing' | 'paused' | 'buffering' | 'ended' | 'ad';

export interface PlayerSnapshot {
  videoId: string | null;
  phase: PlayerPhase;
  /** Current position, in seconds. */
  time: number;
  /** Length of the video in seconds, when the player knows it. */
  duration: number | null;
}

export type SyncAction =
  | { type: 'load'; videoId: string; at: number; play: boolean }
  | { type: 'seek'; to: number }
  | { type: 'play' }
  | { type: 'pause' };

/** Seek when a playing player is further than this from the room, in seconds. */
export const DRIFT_TOLERANCE_SECONDS = 0.8;
/**
 * Right after a seek or load of ours has settled, the player is checked against this tighter limit:
 * seeks land a little off, and a retry or two lines the player up for the rest of the video.
 */
export const LANDING_TOLERANCE_SECONDS = 0.25;
/** A paused player about to start is lined up to within this before it plays. */
export const RESUME_TOLERANCE_SECONDS = 0.1;
/** While paused there is no playback cost to seeking, so line up more tightly. */
export const PAUSED_TOLERANCE_SECONDS = 0.15;
/** After any seek, wait this long before correcting again, so a seek can settle. */
export const SEEK_HOLD_OFF_MS = 2000;
/** Drift is checked this often. */
export const DRIFT_CHECK_INTERVAL_MS = 1000;

export interface Lead {
  seek: number;
  load: number;
  play: number;
}

export interface DriftInput {
  state: PlaybackState;
  /** The server's time now, as this browser estimates it (local time + clock offset). */
  serverNow: number;
  player: PlayerSnapshot;
  /**
   * True when applying a state the server just sent: the room changed on purpose, so the
   * player follows at once and the seek hold-off doesn't apply.
   */
  immediate: boolean;
  /** False while a recent seek settles (SEEK_HOLD_OFF_MS); ignored when `immediate`. */
  seekAllowed: boolean;
  /**
   * Seconds to aim ahead so the player lands where the room will be once it is playing again:
   * after a seek while playing, after loading a new video, and after starting from paused.
   */
  lead: Lead;
  /** Overrides DRIFT_TOLERANCE_SECONDS for this decision (used for the landing check). */
  tolerance?: number;
}

/** The expected position, in seconds, from the room state and the estimated server time. */
export function expectedPosition(state: PlaybackState, serverNow: number): number {
  return positionAt(state, serverNow);
}

export function decideSync(input: DriftInput): SyncAction[] {
  const { state, serverNow, player, immediate, seekAllowed, lead } = input;
  // A change the room just announced (play, seek, a new video) is a moment of change anyway, so the
  // player lines up tightly then; between changes it is left alone until it drifts past the limit.
  const tolerance = input.tolerance ?? (immediate ? LANDING_TOLERANCE_SECONDS : DRIFT_TOLERANCE_SECONDS);
  const playing = state.status === 'playing';

  if (state.videoId === null) return player.phase === 'playing' ? [{ type: 'pause' }] : [];

  const expected = expectedPosition(state, serverNow);
  if (player.videoId !== state.videoId) {
    return [{ type: 'load', videoId: state.videoId, at: playing ? expected + lead.load : expected, play: playing }];
  }

  // Never fight an ad or a buffering player: it catches up once it plays again.
  if (player.phase === 'ad' || player.phase === 'buffering') return [];

  const actions: SyncAction[] = [];
  const canSeek = immediate || seekAllowed;
  if (playing) {
    // A player that reached the end waits for the room to move on rather than replaying.
    if (player.phase === 'ended') return [];
    if (player.phase !== 'playing') {
      // A player about to start can be lined up for free, so it starts where the room will be.
      const target = expected + lead.play;
      if (Math.abs(player.time - target) > RESUME_TOLERANCE_SECONDS) actions.push({ type: 'seek', to: target });
      actions.push({ type: 'play' });
    } else if (canSeek && Math.abs(player.time - expected) > tolerance) {
      actions.push({ type: 'seek', to: expected + lead.seek });
    }
  } else {
    if (player.phase === 'playing') actions.push({ type: 'pause' });
    if (canSeek && Math.abs(player.time - expected) > PAUSED_TOLERANCE_SECONDS) {
      actions.push({ type: 'seek', to: expected });
    }
  }
  return actions;
}
