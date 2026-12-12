'use strict';

const { shouldDelegateSigning } = require('./macos-signing');

function macSigningConfig(environment) {
  // Keep the builder's normal certificate and notarization path intact.
  if (shouldDelegateSigning(environment)) return {};
  return {
    mac: {
      // Never upload a local or ad-hoc build using inherited notary settings.
      notarize: false,
      sign({ app }) {
        const { discoverLocalAppleIdentity, signPreparedMacApp } = require('./afterPack');
        signPreparedMacApp(app, environment.CI ? null : discoverLocalAppleIdentity());
      },
    },
  };
}

module.exports = () => macSigningConfig(process.env);
module.exports.macSigningConfig = macSigningConfig;

if (require.main === module) {
  // The builder skips signing for PRs. This entry point only seals an
  // unpacked CI app ad hoc and never discovers a local signing identity.
  const app = process.argv[2];
  if (process.argv.length !== 3 || !/^release\/mac(?:-arm64)?\/hkustgzconnect\.app$/u.test(app)) {
    throw new Error('expected the unpacked CI macOS application');
  }
  require('./afterPack').signPreparedMacApp(app, null);
}
