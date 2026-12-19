// The room's playback rules as one pure function. The room server applies them for real; the sync
// simulation applies the same function, so what it proves holds for the real server.
import { END_TOLERANCE_SECONDS } from './limits';
import type { ErrorCode } from './messages';
import { positionAt, type ControlMode, type PlaybackState } from './playback';

/** A video ready to load: from the queue, or looked up for playNow. */
export interface LoadableVideo {
  videoId: string;
  title: string | null;
  channel: string | null;
}

export type PlaybackIntent =
  | { type: 'play'; version: number }
  | { type: 'pause'; version: number }
  | { type: 'seek'; version: number; position: number }
  | { type: 'next'; version: number }
  | { type: 'playNow'; version: number; video: LoadableVideo }
  | { type: 'setControlMode'; version: number; mode: ControlMode };

export type RuleResult =
  | { ok: true; state: PlaybackState; changed: boolean }
  | { ok: false; code: ErrorCode; message: string };

/** What the rules need to know beyond the state: who is asking, the server's time, and the next queued video. */
export interface RuleContext {
  userId: string;
  now: number;
  /** The first video in the queue, or null when it's empty. Only `next` uses it. */
  upNext: LoadableVideo | null;
}

export function canControl(state: PlaybackState, userId: string): boolean {
  return state.controlMode === 'everyone' || state.hostId === userId;
}

const refuse = (code: ErrorCode, message: string): RuleResult => ({ ok: false, code, message });
const same = (state: PlaybackState): RuleResult => ({ ok: true, state, changed: false });

/** Applies a change and bumps the version. */
export function change(state: PlaybackState, patch: Partial<Omit<PlaybackState, 'version'>>): PlaybackState {
  return { ...state, ...patch, version: state.version + 1 };
}

/** Loads a video from the start. */
export function loadVideo(
  state: PlaybackState,
  video: LoadableVideo,
  status: PlaybackState['status'],
  now: number,
): PlaybackState {
  return change(state, { ...video, status, anchorPosition: 0, anchorServerTime: now });
}

export const RULE_MESSAGES = {
  forbiddenControl: 'Only the host controls playback right now',
  forbiddenHost: 'Only the host can do that',
  stale: 'The room changed before that arrived; here’s the latest',
  nothingPlaying: 'Add a video first',
  queueEmpty: 'The queue is empty',
} as const;

/**
 * Checks and applies a playback intent. Order of checks: permission, then version, then whether
 * there is anything to act on. Intents that change nothing succeed with `changed: false`.
 */
export function applyPlaybackIntent(state: PlaybackState, intent: PlaybackIntent, ctx: RuleContext): RuleResult {
  if (intent.type === 'setControlMode') {
    if (state.hostId !== ctx.userId) return refuse('forbidden', RULE_MESSAGES.forbiddenHost);
    if (state.controlMode === intent.mode) return same(state);
    return { ok: true, state: change(state, { controlMode: intent.mode }), changed: true };
  }

  if (!canControl(state, ctx.userId)) return refuse('forbidden', RULE_MESSAGES.forbiddenControl);
  if (intent.version !== state.version) return refuse('stale', RULE_MESSAGES.stale);

  switch (intent.type) {
    case 'next': {
      if (!ctx.upNext) return refuse('queue_empty', RULE_MESSAGES.queueEmpty);
      return { ok: true, state: loadVideo(state, ctx.upNext, 'playing', ctx.now), changed: true };
    }
    case 'playNow':
      return { ok: true, state: loadVideo(state, intent.video, 'playing', ctx.now), changed: true };
    default:
      break;
  }

  if (state.videoId === null) return refuse('nothing_playing', RULE_MESSAGES.nothingPlaying);
  switch (intent.type) {
    case 'play':
      if (state.status === 'playing') return same(state);
      return { ok: true, state: change(state, { status: 'playing', anchorServerTime: ctx.now }), changed: true };
    case 'pause':
      if (state.status === 'paused') return same(state);
      return {
        ok: true,
        state: change(state, { status: 'paused', anchorPosition: positionAt(state, ctx.now), anchorServerTime: ctx.now }),
        changed: true,
      };
    case 'seek':
      return {
        ok: true,
        state: change(state, { anchorPosition: intent.position, anchorServerTime: ctx.now }),
        changed: true,
      };
  }
}

export type EndedResult =
  | { action: 'ignore' }
  | { action: 'advance'; state: PlaybackState }
  | { action: 'stop'; state: PlaybackState };

/**
 * A player says the video ended. The room moves on only if its own clock agrees the video is within
 * END_TOLERANCE_SECONDS of the end, so one early or stale report can't skip for everyone. With an
 * empty queue it pauses at the end.
 */
export function applyEnded(
  state: PlaybackState,
  report: { version: number; duration: number | undefined },
  now: number,
  upNext: LoadableVideo | null,
): EndedResult {
  const { version, duration } = report;
  if (version !== state.version || state.status !== 'playing' || duration === undefined) return { action: 'ignore' };
  if (positionAt(state, now) < duration - END_TOLERANCE_SECONDS) return { action: 'ignore' };
  if (upNext) return { action: 'advance', state: loadVideo(state, upNext, 'playing', now) };
  return { action: 'stop', state: change(state, { status: 'paused', anchorPosition: duration, anchorServerTime: now }) };
}
