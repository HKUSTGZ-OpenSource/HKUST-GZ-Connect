'use strict';

// The target checkout is the working directory. Keep the same harness and
// preload across both runs, and let Chromium close before retiring its files.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { retire } = require('./renderer-module-asar');
const electron = require('electron');
if (typeof electron !== 'string') throw new Error('Run the performance fixture with Node');

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hkust-renderer-trial-')));
const identity = fs.lstatSync(root, { bigint: true });
const stage = path.join(__dirname, 'renderer-performance.electron.js');
const child = spawnSync(electron, [stage, ...process.argv.slice(2)], {
  env: { ...process.env, TMP: root, TEMP: root, TMPDIR: root },
  stdio: 'inherit',
});
if (child.error) throw child.error;
retire(root, identity);
if (child.signal) throw new Error(`Renderer performance fixture terminated with ${child.signal}`);
process.exitCode = child.status ?? 1;
