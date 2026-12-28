'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { createLifetime } = require('../../../../renderer/components/card-board/lifetime.mjs');

function fixture() {
  const frames = new Map(), timers = new Map(), listeners = new Map();
  let next = 0;
  const window = {
    requestAnimationFrame(callback) { frames.set(++next, callback); return next; },
    cancelAnimationFrame(id) { frames.delete(id); },
    setTimeout(callback) { timers.set(++next, callback); return next; },
    clearTimeout(id) { timers.delete(id); },
  };
  const target = {
    addEventListener(type, callback) { listeners.set(type, callback); },
    removeEventListener(type, callback) { if (listeners.get(type) === callback) listeners.delete(type); },
  };
  return { owner: createLifetime(window), window, target, frames, timers, listeners };
}

test('retired listeners, queued frames and highlight timers cannot touch a new board', () => {
  const f = fixture(), calls = [];
  f.owner.listen(f.target, 'click', () => calls.push('click'));
  f.owner.frame(() => calls.push('frame'));
  f.owner.timer(() => calls.push('timer'), 1200);
  const captured = [...f.listeners.values(), ...f.frames.values(), ...f.timers.values()];
  assert.equal(f.owner.dispose(), true);
  assert.equal(f.owner.dispose(), false);
  for (const callback of captured) callback();
  assert.deepEqual(calls, []);
  assert.equal(f.listeners.size + f.frames.size + f.timers.size, 0);
  f.owner.frame(() => calls.push('new frame'));
  f.owner.timer(() => calls.push('new timer'), 0);
  f.owner.listen(f.target, 'click', () => calls.push('new click'));
  assert.equal(f.listeners.size + f.frames.size + f.timers.size, 0);
});

test('disposal cancels only animations created by this owner, never foreign animations', async () => {
  const f = fixture(), pending = Promise.withResolvers();
  const own = { finished: pending.promise, cancelled: 0, cancel() { this.cancelled += 1; pending.reject(new Error('cancelled')); } };
  const foreign = { cancelled: 0, cancel() { this.cancelled += 1; } };
  const element = { animate: () => own, getAnimations: () => [own, foreign] };
  f.owner.animate(element, [{ opacity: 0 }, { opacity: 1 }], { duration: 240 });
  f.owner.dispose();
  await Promise.resolve();
  assert.equal(own.cancelled, 1);
  assert.equal(foreign.cancelled, 0);
});

test('one platform cleanup failure cannot retain other owned effects', () => {
  const f = fixture();
  f.target.removeEventListener = () => { throw new Error('synthetic remove failure'); };
  let callbacks = 0, cancelled = 0;
  f.owner.listen(f.target, 'click', () => callbacks++);
  const captured = f.listeners.get('click');
  f.owner.frame(() => callbacks++);
  f.owner.timer(() => callbacks++, 1200);
  f.owner.ownAnimation({ finished: new Promise(() => {}), cancel() { cancelled++; } });
  assert.throws(() => f.owner.dispose(), AggregateError);
  captured();
  assert.equal(callbacks, 0);
  assert.equal(cancelled, 1);
  assert.equal(f.frames.size + f.timers.size, 0);
});

test('individually removed DOM listeners remain inert when already captured', () => {
  const f = fixture(); let calls = 0;
  const remove = f.owner.listen(f.target, 'click', () => calls++);
  const captured = f.listeners.get('click');
  remove(); captured();
  assert.equal(calls, 0);
  assert.equal(f.listeners.size, 0);
});
