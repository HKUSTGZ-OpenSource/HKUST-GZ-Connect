// One controller owns only the effects it creates. Captured callbacks remain
// inert after disposal even if the platform has already queued their delivery.
export function createLifetime(window) {
  let disposed = false;
  const cleanups = new Set(), frames = new Set(), timers = new Set(), animations = new Set();
  const active = () => !disposed;

  function listen(target, type, callback, options) {
    if (disposed || !target?.addEventListener) return () => {};
    let removed = false;
    const guarded = (...args) => { if (!disposed && !removed) return callback(...args); };
    target.addEventListener(type, guarded, options);
    const remove = () => {
      if (!cleanups.delete(remove)) return;
      removed = true;
      target.removeEventListener(type, guarded, options);
    };
    cleanups.add(remove);
    return remove;
  }

  function frame(callback) {
    if (disposed || typeof window?.requestAnimationFrame !== 'function') return null;
    let id = null, delivered = false;
    id = window.requestAnimationFrame((...args) => {
      delivered = true; frames.delete(id);
      if (!disposed) return callback(...args);
    });
    if (!delivered) frames.add(id);
    return id;
  }

  function timer(callback, delay) {
    if (disposed || typeof window?.setTimeout !== 'function') return null;
    let id = null, delivered = false;
    id = window.setTimeout((...args) => {
      delivered = true; timers.delete(id);
      if (!disposed) return callback(...args);
    }, delay);
    if (!delivered) timers.add(id);
    return id;
  }

  function ownAnimation(animation) {
    if (!animation) return null;
    if (disposed) { animation.cancel(); return animation; }
    animations.add(animation);
    Promise.resolve(animation.finished).then(
      () => animations.delete(animation), () => animations.delete(animation),
    );
    return animation;
  }

  function animate(element, frames, options) {
    if (disposed || typeof element?.animate !== 'function') return null;
    return ownAnimation(element.animate(frames, options));
  }

  function dispose() {
    if (disposed) return false;
    disposed = true;
    const errors = [], clean = callback => { try { callback(); } catch (error) { errors.push(error); } };
    for (const remove of [...cleanups]) clean(remove);
    for (const id of frames) clean(() => window.cancelAnimationFrame(id));
    for (const id of timers) clean(() => window.clearTimeout(id));
    for (const animation of animations) clean(() => animation.cancel());
    cleanups.clear(); frames.clear(); timers.clear(); animations.clear();
    if (errors.length) throw new AggregateError(errors, 'card board effects cleanup failed');
    return true;
  }

  return Object.freeze({ active, listen, frame, timer, animate, ownAnimation, dispose });
}
