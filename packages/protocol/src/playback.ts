// The room's playback state and where the video should be at a given moment.
import { z } from 'zod';
import { VIDEO_ID_PATTERN } from './youtube';

export const controlModeSchema = z.enum(['host', 'everyone']);
export type ControlMode = z.infer<typeof controlModeSchema>;

export const playbackStateSchema = z.object({
  /** The current video, or null when nothing has been picked yet. */
  videoId: z.string().regex(VIDEO_ID_PATTERN).nullable(),
  title: z.string().nullable(),
  channel: z.string().nullable(),
  status: z.enum(['playing', 'paused']),
  /** Position in seconds at anchorServerTime. */
  anchorPosition: z.number().finite().nonnegative(),
  /** Server time (ms since epoch) when the video was at anchorPosition. */
  anchorServerTime: z.number().finite().nonnegative(),
  /** Playback speed. Always 1 in v1; kept so the maths is ready for more. */
  rate: z.number().positive().max(4),
  /** Goes up by one with every change, so stale intents can be refused. */
  version: z.number().int().nonnegative(),
  controlMode: controlModeSchema,
  /** User ID of the host, or null before anyone has joined. */
  hostId: z.string().nullable(),
});
export type PlaybackState = z.infer<typeof playbackStateSchema>;

/** A fresh room: nothing playing, host controls. */
export function initialPlaybackState(now: number): PlaybackState {
  return {
    videoId: null,
    title: null,
    channel: null,
    status: 'paused',
    anchorPosition: 0,
    anchorServerTime: now,
    rate: 1,
    version: 0,
    controlMode: 'host',
    hostId: null,
  };
}

/**
 * Where the video should be, in seconds, at server time `serverNow` (ms).
 * While paused it stays at the anchor; while playing it moves on at `rate`.
 */
export function positionAt(state: PlaybackState, serverNow: number): number {
  if (state.status !== 'playing' || state.videoId === null) return state.anchorPosition;
  const elapsed = Math.max(0, serverNow - state.anchorServerTime) / 1000;
  return state.anchorPosition + elapsed * state.rate;
}
