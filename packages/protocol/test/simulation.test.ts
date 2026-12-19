// Five simulated browsers with 50–300 ms latency, jitter, skewed clocks and drifting players must stay
// within 0.8 s of each other (and of the room) through play, pause, seek, next and the end of a video.
import { describe, expect, it } from 'vitest';
import { DRIFT_TOLERANCE_SECONDS } from '../src/sync';
import { OPTIONS, VIDEO_A, VIDEO_C, runScenario } from './sim/scenario';
import { World } from './sim/world';

describe('sync simulation: 5 clients, 50–300 ms latency', () => {
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    it(`seed ${seed}: everyone stays within ${DRIFT_TOLERANCE_SECONDS} s through every change`, () => {
      const r = runScenario(seed);
      expect(r.samples).toBeGreaterThan(400);
      expect(r.wrongPhase).toEqual([]);
      // Corrective seeks cause brief buffering: under 2 % of all player samples.
      expect(r.bufferingSamples / (r.samples * 5)).toBeLessThan(0.02);
      expect(r.maxSpread).toBeLessThanOrEqual(DRIFT_TOLERANCE_SECONDS);
      expect(r.maxError).toBeLessThanOrEqual(DRIFT_TOLERANCE_SECONDS);
      // The two simultaneous plays: exactly one is refused as stale.
      expect(r.errors.filter((e) => e.endsWith('play: stale'))).toHaveLength(1);
      // The video ran out and the room moved on to the next one by itself.
      expect(r.final).toEqual({ videoId: VIDEO_C, status: 'playing' });
      // Allowed actions never produce "not allowed" notices.
      expect(r.notices.flat()).toEqual([]);
    });
  }

  it('stays in sync with heavier jitter and faster-drifting players', () => {
    const reports = [11, 12, 13].map((seed) => runScenario(seed, { jitter: 100, playerDrift: 0.01 }));
    const worst = Math.max(...reports.map((r) => r.maxSpread));
    // Harsher conditions: 100 ms jitter and players up to 1 % off speed still stay in sync,
    // with only a few corrective seeks per person over the whole session.
    expect(worst).toBeLessThanOrEqual(DRIFT_TOLERANCE_SECONDS);
    for (const r of reports) expect(Math.max(...r.corrections)).toBeLessThanOrEqual(6);
  });
});

describe('sync simulation: host-only control', () => {
  it('puts a member’s own pause and seek back, and tells them why', () => {
    const world = new World({ ...OPTIONS, seed: 21 });
    const member = world.clients[1];
    if (!member) throw new Error('no member');
    world.join();
    world.run(500);
    world.clients.forEach((cl) => cl.controller.activate());
    world.server.playNow(VIDEO_A);
    world.run(8_000);

    member.player.userPause();
    member.flushPlayerEvents();
    world.run(10_000);
    expect(member.player.phase).toBe('playing');

    member.player.userSeek(300);
    world.run(14_000);
    expect(Math.abs(member.player.position - world.truth())).toBeLessThanOrEqual(DRIFT_TOLERANCE_SECONDS);
    expect(member.notices.length).toBeGreaterThanOrEqual(2);
    expect(world.server.state.status).toBe('playing');
    expect(world.server.errors).toEqual([]); // Nothing was sent: the controller knew it wasn't allowed.
  });
});
