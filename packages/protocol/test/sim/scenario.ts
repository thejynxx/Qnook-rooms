// The scripted session the sync simulation runs: every kind of change, measured once players settle.
import { World, type WorldOptions } from './world';

export const VIDEO_A = 'videoAAAAAA';
export const VIDEO_B = 'videoBBBBBB';
export const VIDEO_C = 'videoCCCCCC';

/** After any change, players get this long to follow before they are measured. */
const SETTLE_MS = 3000;

export const OPTIONS: Omit<WorldOptions, 'seed'> = {
  clients: 5,
  latency: [50, 300],
  jitter: 60,
  clockSkew: 10_000,
  playerDrift: 0.004,
  seekDelay: [100, 500],
  loadDelay: [300, 900],
  videoLength: 600,
};

export interface Report {
  /** When the worst spread was seen, with each player's error from the room at that moment. */
  worstAt: { t: number; status: string; errors: number[] } | null;
  maxSpread: number;
  maxError: number;
  samples: number;
  /** Player samples caught buffering during a corrective seek while the room played. */
  bufferingSamples: number;
  wrongPhase: string[];
  corrections: number[];
  notices: string[][];
  errors: string[];
  final: { videoId: string | null; status: string };
}

export interface ScheduledStep {
  /** Simulation time, ms. */
  at: number;
  /** What happens, in plain words, for the demo's printout. */
  label: string;
  run: () => void;
}

/** The scripted session: every kind of change a room sees. */
export function scheduleFor(world: World): ScheduledStep[] {
  const [host, a, b, c, d] = world.clients;
  if (!host || !a || !b || !c || !d) throw new Error('need 5 clients');
  return [
    { at: 500, label: 'Everyone taps Join playback', run: () => world.clients.forEach((cl) => cl.controller.activate()) },
    { at: 1_000, label: 'Host starts video A', run: () => world.server.playNow(VIDEO_A) },
    { at: 12_000, label: 'Host pauses', run: () => host.controller.pause() },
    { at: 16_000, label: 'Host plays', run: () => host.controller.play() },
    { at: 24_000, label: 'Host seeks to 2:00', run: () => host.controller.seek(120) },
    { at: 30_000, label: 'Video B is queued', run: () => world.server.queue.push({ videoId: VIDEO_B, title: null, channel: null }) },
    { at: 32_000, label: 'Host skips to video B', run: () => host.controller.next() },
    { at: 42_000, label: 'Host lets everyone control', run: () => world.server.setControlMode('everyone') },
    { at: 45_000, label: 'Person 4 seeks to 0:30 with the room controls', run: () => c.controller.seek(30) },
    { at: 52_000, label: 'Person 3 pauses in the YouTube player itself', run: () => b.player.userPause() },
    { at: 56_000, label: 'Persons 2 and 5 press play at the same moment', run: () => (a.controller.play(), d.controller.play()) },
    { at: 64_000, label: 'Person 2 drags the YouTube scrub bar to 2:30', run: () => a.player.userSeek(150) },
    { at: 72_000, label: 'Video C is queued', run: () => world.server.queue.push({ videoId: VIDEO_C, title: null, channel: null }) },
    { at: 73_000, label: 'Host seeks near the end of video B', run: () => host.controller.seek(OPTIONS.videoLength - 6) },
  ];
}

/** Runs the full scenario for one seed and measures every 100 ms once players have settled. */
export function runScenario(seed: number, options: Partial<WorldOptions> = {}): Report {
  const world = new World({ ...OPTIONS, ...options, seed });
  const report: Report = {
    worstAt: null,
    maxSpread: 0,
    maxError: 0,
    samples: 0,
    bufferingSamples: 0,
    wrongPhase: [],
    corrections: [],
    notices: [],
    errors: [],
    final: { videoId: null, status: '' },
  };

  const schedule = scheduleFor(world);

  let nextIndex = 0;
  let lastAction = 0;
  world.join();
  world.run(90_000, () => {
    while (schedule[nextIndex] && schedule[nextIndex]!.at <= world.t) {
      schedule[nextIndex]!.run();
      nextIndex++;
      lastAction = world.t;
      for (const cl of world.clients) cl.flushPlayerEvents();
    }
    if (world.t % 100 !== 0 || world.t < 3_000) return;
    // Measure only once everyone has had time to follow the latest change: one the room announced,
    // something a person just did, or a video reaching its end (the room moves on when a player says so).
    const lastChange = world.server.changes.at(-1) ?? 0;
    if (world.serverNow - lastChange < SETTLE_MS || world.t - lastAction < SETTLE_MS) return;
    if (world.server.state.videoId === null || world.truth() > OPTIONS.videoLength - 1) return;

    const playing = world.server.state.status === 'playing';
    const truth = world.truth();
    const positions = world.clients.map((cl) => cl.player.position);
    for (const cl of world.clients) {
      const expected = playing ? 'playing' : 'paused';
      // A short buffer while a corrective seek lands is expected; anything else is out of step.
      if (playing && cl.player.phase === 'buffering') {
        report.bufferingSamples++;
        continue;
      }
      if (cl.player.phase !== expected && report.wrongPhase.length < 20) {
        report.wrongPhase.push(`${world.t} ${cl.userId} ${cl.player.phase} (room ${expected})`);
      }
    }
    report.samples++;
    const spread = Math.max(...positions) - Math.min(...positions);
    if (spread > report.maxSpread) {
      report.maxSpread = spread;
      report.worstAt = { t: world.t, status: world.server.state.status, errors: positions.map((p) => p - truth) };
    }
    report.maxError = Math.max(report.maxError, ...positions.map((p) => Math.abs(p - truth)));
  });

  report.corrections = world.clients.map((cl) => cl.controller.corrections);
  report.notices = world.clients.map((cl) => cl.notices);
  report.errors = world.server.errors;
  report.final = { videoId: world.server.state.videoId, status: world.server.state.status };
  return report;
}

