import type { OversightClock } from '../../src/application/project-oversight.js';

export class Clock implements OversightClock {
  now = 0;
  wall = '2026-09-14T00:00:00.000Z';
  next = 1;
  timers = new Map<number, { at: number; delay: number; callback: () => void }>();
  monotonicNow = () => this.now;
  wallNow = () => new Date(Date.parse(this.wall) + this.now).toISOString();
  setTimeout = (callback: () => void, delay: number) => {
    const id = this.next++;
    this.timers.set(id, { at: this.now + delay, delay, callback });
    return id;
  };
  clearTimeout = (id: unknown) => { this.timers.delete(id as number); };
  adjustWall(ms: number) { this.wall = new Date(Date.parse(this.wall) + ms).toISOString(); }
  advance(ms: number) { this.now += ms; this.dispatch(); }
  dispatch() {
    for (;;) {
      const due = [...this.timers].filter(([, timer]) => timer.at <= this.now).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) return;
      this.timers.delete(due[0]);
      due[1].callback();
    }
  }
}
