// Prints the sync simulation as a timeline: once a second, where each of 5 simulated people's players
// is compared with the room, in milliseconds. Run with `npm run demo:sync`.
import { it } from 'vitest';
import { positionAt } from '../src';
import { OPTIONS, scheduleFor } from '../test/sim/scenario';
import { World } from '../test/sim/world';

const out = (line = '') => process.stdout.write(`${line}\n`);
const seed = Number(process.env.SEED ?? 1);

it('sync demo', () => {
  const world = new World({ ...OPTIONS, seed });
  const schedule = scheduleFor(world);
  let next = 0;

  out(`\nFive simulated people. Seed ${seed}.`);
  world.clients.forEach((cl, i) => {
    const skew = (cl.skew / 1000).toFixed(1);
    out(`  Person ${i + 1}${i === 0 ? ' (host)' : '       '}  clock off by ${skew.padStart(5)} s`);
  });
  out(`\nEach column shows how far that person's player is from where the room says the video is.`);
  out(`"·" = within 0.25 s, "~" = within 0.8 s, "!" = further. "buf" = buffering.\n`);
  out(`  time  room                 P1      P2      P3      P4      P5    spread`);

  world.join();
  world.run(90_000, () => {
    while (schedule[next] && schedule[next]!.at <= world.t) {
      schedule[next]!.run();
      for (const cl of world.clients) cl.flushPlayerEvents();
      out(`\x1b[1m  ── ${(world.t / 1000).toFixed(1)} s: ${schedule[next]!.label}\x1b[0m`);
      next++;
    }
    if (world.t % 1000 !== 0 || world.t < 2000) return;
    const state = world.server.state;
    const truth = positionAt(state, world.serverNow);
    const room = `${state.status === 'playing' ? '▶' : '❚❚'} ${state.videoId?.slice(-1) ?? '-'} ${truth.toFixed(1).padStart(6)} s`;
    const errors = world.clients.map((cl) => cl.player.position - truth);
    const cells = world.clients.map((cl, i) => {
      if (cl.player.phase === 'buffering') return '   buf';
      const ms = Math.round(errors[i]! * 1000);
      const mark = Math.abs(ms) <= 250 ? '·' : Math.abs(ms) <= 800 ? '~' : '!';
      return `${String(ms).padStart(5)}${mark}`;
    });
    const spread = Math.max(...errors) - Math.min(...errors);
    out(`  ${String(world.t / 1000).padStart(3)} s  ${room.padEnd(18)} ${cells.join('  ')}   ${spread.toFixed(2)} s`);
  });
  out(`\nCorrective seeks per person: ${world.clients.map((cl) => cl.controller.corrections).join(', ')}`);
  out(`Room server refusals: ${world.server.errors.join('; ') || 'none'}`);
  out(`Large numbers right after an event are players catching up; the tests measure once each change has settled (3 s).\n`);
});
