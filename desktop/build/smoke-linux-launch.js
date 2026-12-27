'use strict';

const { spawn } = require('node:child_process');
const { readFileSync } = require('node:fs');

const [executable, ...args] = process.argv.slice(2);
if (process.platform !== 'linux' || !executable) throw new Error('Expected a Linux launch command');

// A detached Linux child leads a new process group. Give Electron a chance to
// shut down its own helpers before considering group-wide cleanup on failure.
const app = spawn(executable, args, { detached: true, stdio: 'inherit' });
const pid = app.pid;
let stopping = false;
let finished = false;
let deadline;
let poll;

function finish(error) {
  if (finished) return;
  finished = true;
  clearTimeout(deadline);
  clearTimeout(poll);
  if (!error) return;
  process.exitCode = 1;
  console.error('Linux launch smoke:', error);
  if (!(pid > 1)) return;
  try {
    process.kill(-pid, 'SIGKILL');
  } catch (failure) {
    if (failure.code !== 'ESRCH') console.error('Group cleanup failed:', failure.code);
  }
  app.unref();
}

function checkGroup() {
  try {
    process.kill(-pid, 0);
    poll = setTimeout(checkGroup, 25);
  } catch (error) {
    finish(error.code === 'ESRCH' ? null : 'cannot verify helper cleanup');
  }
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.once(signal, () => finish('interrupted by ' + signal));
}
app.once('error', error => finish('launch failed: ' + error.code));
app.once('exit', (code, signal) => {
  if (finished) return;
  if (!stopping) return finish('exited before 3s: ' + (signal || code));
  if (code !== 0 && signal !== 'SIGTERM') return finish('abnormal shutdown: ' + (signal || code));
  checkGroup();
});
app.once('spawn', () => {
  if (finished) return;
  deadline = setTimeout(() => {
    try {
      // A delayed exit callback can leave a zombie which still accepts kill(2).
      const status = readFileSync('/proc/' + pid + '/status', 'utf8');
      if (/^State:\s+[ZX]/m.test(status) || !app.kill('SIGTERM')) return finish('exited before shutdown');
    } catch {
      return finish('cannot verify and stop the application');
    }
    stopping = true;
    deadline = setTimeout(() => finish('cleanup timed out after 2s'), 2000);
  }, 3000);
});
