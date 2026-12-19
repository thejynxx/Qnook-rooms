'use client';
// The official YouTube IFrame Player API, wrapped as a PlayerPort for the sync controller.
// Privacy-enhanced mode (youtube-nocookie.com); no media is ever fetched or re-hosted by this site.
import type { PlayerPhase, PlayerPort, PlayerSnapshot } from '@qnook-rooms/protocol';

/** The parts of the IFrame API this app uses (https://developers.google.com/youtube/iframe_api_reference). */
interface YTPlayer {
  loadVideoById(args: { videoId: string; startSeconds?: number }): void;
  cueVideoById(args: { videoId: string; startSeconds?: number }): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  playVideo(): void;
  pauseVideo(): void;
  getCurrentTime(): number;
  getDuration(): number;
  destroy(): void;
}

interface YTNamespace {
  Player: new (
    element: HTMLElement,
    options: {
      host?: string;
      width?: string | number;
      height?: string | number;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: () => void;
        onStateChange?: (event: { data: number }) => void;
        onError?: (event: { data: number }) => void;
      };
    },
  ) => YTPlayer;
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiPromise: Promise<YTNamespace> | null = null;

/** Loads YouTube's player API script once. It must come from YouTube; the site's CSP allows exactly that. */
export function loadYouTubeApi(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  apiPromise ??= new Promise((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      if (window.YT) resolve(window.YT);
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = () => {
      apiPromise = null;
      reject(new Error('Could not load the YouTube player. Check your connection or ad blocker.'));
    };
    document.head.append(script);
  });
  return apiPromise;
}

/** IFrame API state codes. */
const PHASES: Record<number, PlayerPhase> = { [-1]: 'unstarted', 0: 'ended', 1: 'playing', 2: 'paused', 3: 'buffering', 5: 'cued' };

/** Player error codes and what to tell people. */
export function youtubeErrorText(code: number): string {
  switch (code) {
    case 2:
      return 'That video link isn’t valid.';
    case 5:
      return 'This browser can’t play that video.';
    case 100:
      return 'That video is private or was removed.';
    case 101:
    case 150:
      return 'The owner of this video doesn’t allow it to be played on other sites.';
    default:
      return `The player reported an error (${code}).`;
  }
}

export class YouTubeAdapter implements PlayerPort {
  private player: YTPlayer | null = null;
  private videoId: string | null = null;
  private phase: PlayerPhase = 'unstarted';
  /** Where a cued (not yet started) video will start; the API reports 0 until it plays. */
  private cuedAt = 0;

  constructor(
    private readonly onPhase: (phase: PlayerPhase) => void,
    private readonly onError: (code: number) => void,
  ) {}

  /** Creates the player inside `element`. Resolves once it is ready for commands. */
  async mount(element: HTMLElement): Promise<void> {
    const YT = await loadYouTubeApi();
    await new Promise<void>((resolve) => {
      this.player = new YT.Player(element, {
        host: 'https://www.youtube-nocookie.com',
        width: '100%',
        height: '100%',
        playerVars: { playsinline: 1, rel: 0, enablejsapi: 1, origin: window.location.origin },
        events: {
          onReady: () => resolve(),
          onStateChange: (event) => {
            const phase = PHASES[event.data];
            if (!phase) return;
            this.phase = phase;
            this.onPhase(phase);
          },
          onError: (event) => this.onError(event.data),
        },
      });
    });
  }

  destroy(): void {
    this.player?.destroy();
    this.player = null;
  }

  snapshot(): PlayerSnapshot {
    const p = this.player;
    if (!p) return { videoId: null, phase: 'unstarted', time: 0, duration: null };
    const notStarted = this.phase === 'cued' || this.phase === 'unstarted';
    const duration = p.getDuration();
    return {
      videoId: this.videoId,
      phase: this.phase,
      time: notStarted ? this.cuedAt : p.getCurrentTime(),
      duration: duration > 0 ? duration : null,
    };
  }

  load(videoId: string, startSeconds: number, play: boolean): void {
    if (!this.player) return;
    this.videoId = videoId;
    this.cuedAt = startSeconds;
    if (play) this.player.loadVideoById({ videoId, startSeconds });
    else this.player.cueVideoById({ videoId, startSeconds });
  }

  seek(seconds: number): void {
    if (!this.player || !this.videoId) return;
    // seekTo on a cued video starts playback, so a video that hasn't started is re-cued instead.
    if (this.phase === 'cued' || this.phase === 'unstarted') {
      this.cuedAt = seconds;
      this.player.cueVideoById({ videoId: this.videoId, startSeconds: seconds });
      return;
    }
    this.player.seekTo(seconds, true);
  }

  play(): void {
    this.player?.playVideo();
  }

  pause(): void {
    this.player?.pauseVideo();
  }
}
