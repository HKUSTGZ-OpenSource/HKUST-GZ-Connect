'use strict';

const { spawn } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { StringDecoder } = require('node:string_decoder');
const { stripVTControlCharacters } = require('node:util');

const [executable, ...args] = process.argv.slice(2);
if (process.platform !== 'linux' || !executable) throw new Error('Expected a Linux launch command');

// A detached Linux child leads a new process group. Give Electron a chance to
// shut down its own helpers before considering group-wide cleanup on failure.
const app = spawn(executable, args, { detached: true, stdio: ['inherit', 'pipe', 'pipe'] });
const pid = app.pid;
let stopping = false;
let finished = false;
let outputClosed = false;
let groupRetired = false;
let deadline;
let poll;

// Keep the original output while recognizing explicit Electron Main fatal headers.
// This remains a bounded liveness smoke, not evidence that the UI became ready.
for (const [stream, destination] of [[app.stdout, process.stdout], [app.stderr, process.stderr]]) {
  const decoder = new StringDecoder('utf8');
  let tail = '\n';
  const observe = text => {
    const combined = tail + text;
    const diagnostic = stripVTControlCharacters(combined).match(
      /[\r\n][ \t]*(A JavaScript error occurred in the main process|Uncaught Exception)[ \t]*(?=[:\r\n])/u,
    );
    tail = combined.slice(-512);
    if (diagnostic) finish('fatal Main process diagnostic: ' + diagnostic[1]);
  };
  stream.pipe(destination, { end: false });
  stream.on('data', chunk => observe(decoder.write(chunk)));
  stream.once('end', () => observe(decoder.end() + '\n'));
  stream.once('error', () => finish('cannot read application diagnostics'));
}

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
  // Retain ownership until Node reaps the child and closes its diagnostic pipes.
  // SIGKILL delivery or pipe EOF alone must not let this wrapper exit first and
  // leave the still-unreaped direct child orphaned under PID 1.
}

function checkGroup() {
  try {
    process.kill(-pid, 0);
    poll = setTimeout(checkGroup, 25);
  } catch (error) {
    if (error.code !== 'ESRCH') return finish('cannot verify helper cleanup');
    groupRetired = true;
    if (outputClosed) finish(null);
  }
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.once(signal, () => finish('interrupted by ' + signal));
}
app.once('error', error => finish('launch failed: ' + error.code));
app.once('close', () => {
  outputClosed = true;
  if (groupRetired) finish(null);
});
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
