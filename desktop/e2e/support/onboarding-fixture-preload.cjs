'use strict';

const { LEASE_ENV, registerOnboardingProcess } = require('./onboarding-fixture-lifecycle');

// Electron's renderer/utility processes are not Main entrypoints. The parent
// and app.relaunch successor both execute this guard before their Main script.
const mainProcess = (!process.type || process.type === 'browser') &&
  !process.argv.some(argument => argument.startsWith('--type='));
if (mainProcess && process.env[LEASE_ENV]) {
  try {
    const source = process.env[LEASE_ENV];
    if (Buffer.byteLength(source) > 32 * 1024) throw new Error('oversized fixture lease');
    const registration = registerOnboardingProcess(JSON.parse(source));
    if (registration.retired) process.exit(0);
    const observer = setInterval(() => {
      try { if (registration.shouldRetire()) process.exit(0); }
      catch (error) {
        process.stderr.write(`Onboarding fixture lease lost: ${error.message}\n`);
        process.exit(1);
      }
    }, 25);
    observer.unref();
  } catch (error) {
    process.stderr.write(`Onboarding fixture registration refused: ${error.message}\n`);
    process.exit(1);
  }
}
