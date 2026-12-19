'use client';
// A stand-in for the YouTube player, for automated tests that can't reach YouTube. Only available under
// `next dev` with ?player=fake. Time runs on the browser clock; loads and seeks take a moment, like the real one.
import type { PlayerPhase, PlayerPort, PlayerSnapshot } from '@qnook-rooms/protocol';

const LOAD_MS = 300;
const SEEK_MS = 150;
const START_MS = 80;
export const FAKE_DURATION = 600;

export class FakePlayer implements PlayerPort {
  private videoId: string | null = null;
  private phase: PlayerPhase = 'unstarted';
  private time = 0;
  private updatedAt = performance.now();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly onPhase: (phase: PlayerPhase) => void) {}

  private advance(): void {
    const now = performance.now();
    if (this.phase === 'playing') this.time = Math.min(FAKE_DURATION, this.time + (now - this.updatedAt) / 1000);
    this.updatedAt = now;
    if (this.phase === 'playing' && this.time >= FAKE_DURATION) this.set('ended');
  }

  private set(phase: PlayerPhase): void {
    if (phase === this.phase) return;
    this.phase = phase;
    this.onPhase(phase);
  }

  private after(ms: number, phase: PlayerPhase): void {
    if (this.timer) clearTimeout(this.timer);
    this.set('buffering');
    this.timer = setTimeout(() => {
      this.timer = null;
      this.advance();
      this.set(phase);
    }, ms);
  }

  snapshot(): PlayerSnapshot {
    this.advance();
    return { videoId: this.videoId, phase: this.phase, time: this.time, duration: this.videoId ? FAKE_DURATION : null };
  }

  load(videoId: string, startSeconds: number, play: boolean): void {
    this.advance();
    this.videoId = videoId;
    this.time = startSeconds;
    if (play) this.after(LOAD_MS, 'playing');
    else this.set('cued');
  }

  seek(seconds: number): void {
    this.advance();
    this.time = seconds;
    if (this.phase === 'playing') this.after(SEEK_MS, 'playing');
  }

  play(): void {
    this.advance();
    if (this.phase !== 'playing') this.after(START_MS, 'playing');
  }

  pause(): void {
    this.advance();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.set('paused');
  }

  /** For tests: what a person would do in the player itself. */
  userPause(): void {
    this.pause();
  }

  /** For tests: the connection stalls for `ms`, as a slow network would. */
  stall(ms: number): void {
    this.advance();
    const resume = this.phase === 'playing' ? 'playing' : this.phase;
    this.after(ms, resume);
  }
}
