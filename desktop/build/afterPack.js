'use strict';
// Check the staged resources in afterPack. The final mac.sign hook runs
// after electron-builder has written the ASAR integrity digest and fuses.
const { execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const {
  parseCodeSigningIdentities,
  selectLocalAppleIdentity,
} = require('./macos-signing');
const {
  assertExactNativeResources,
  assertMacAppIcon,
  assertNoTestOnlyEngineMarker,
  assertPackagedNetworkGuide,
  assertPackagedThirdPartyNotices,
  assertPackagedSchoolProfiles,
} = require('./verify-package');

function architectureName(arch) {
  return arch === 'arm64' || arch === 3 ? 'arm64' : 'amd64';
}

function requiredEngineName(platform, arch) {
  const platformName = platform === 'win32' ? 'windows' : platform === 'darwin' ? 'darwin' : 'linux';
  const extension = platformName === 'windows' ? '.exe' : '';
  return `ec-engine-${platformName}-${architectureName(arch)}${extension}`;
}

function requiredProxyCommandName(platform, arch) {
  const platformName = platform === 'win32' ? 'windows' : platform === 'darwin' ? 'darwin' : 'linux';
  const extension = platformName === 'windows' ? '.exe' : '';
  return `ec-proxy-command-${platformName}-${architectureName(arch)}${extension}`;
}

function requiredGatewayProbeName(platform, arch) {
  const platformName = platform === 'win32' ? 'windows' : platform === 'darwin' ? 'darwin' : 'linux';
  const extension = platformName === 'windows' ? '.exe' : '';
  return `ec-gateway-probe-${platformName}-${architectureName(arch)}${extension}`;
}

function assertEnginePresent(resourcesDir, platform, arch) {
  const name = requiredEngineName(platform, arch);
  const enginePath = path.join(resourcesDir, name);
  if (!fs.existsSync(enginePath) || !fs.statSync(enginePath).isFile() || fs.statSync(enginePath).size === 0) {
    throw new Error(`missing packaged engine: ${enginePath}`);
  }
  // Run the release tripwire inside electron-builder's hook as well as the
  // standalone verifier. This makes every supported packaging entry point
  // fail before signing when a test-feature Engine was staged accidentally.
  assertNoTestOnlyEngineMarker(enginePath);
  return enginePath;
}

function assertProxyCommandPresent(resourcesDir, platform, arch) {
  const name = requiredProxyCommandName(platform, arch);
  const helperPath = path.join(resourcesDir, name);
  if (!fs.existsSync(helperPath) || !fs.statSync(helperPath).isFile() || fs.statSync(helperPath).size === 0) {
    throw new Error(`missing packaged SSH proxy helper: ${helperPath}`);
  }
  return helperPath;
}

function assertGatewayProbePresent(resourcesDir, platform, arch) {
  const name = requiredGatewayProbeName(platform, arch);
  const probePath = path.join(resourcesDir, name);
  if (!fs.existsSync(probePath) || !fs.statSync(probePath).isFile() || fs.statSync(probePath).size === 0) {
    throw new Error(`missing packaged Gateway probe: ${probePath}`);
  }
  return probePath;
}

exports.architectureName = architectureName;
exports.requiredEngineName = requiredEngineName;
exports.assertEnginePresent = assertEnginePresent;
exports.requiredProxyCommandName = requiredProxyCommandName;
exports.assertProxyCommandPresent = assertProxyCommandPresent;
exports.requiredGatewayProbeName = requiredGatewayProbeName;
exports.assertGatewayProbePresent = assertGatewayProbePresent;

function discoverLocalAppleIdentity() {
  try {
    const output = execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return selectLocalAppleIdentity(parseCodeSigningIdentities(output));
  } catch {
    // An unsigned development machine remains usable, but this fallback is
    // deliberately visible in the package log and never masks a sign failure.
    return null;
  }
}

function runCodesign(args) {
  execFileSync('codesign', args, { stdio: 'inherit' });
}

function signMacPackage(appPath, executablePaths, identity, run = runCodesign) {
  const signer = identity ? identity.hash : '-';
  const timestamp = identity && identity.kind === 'developer-id' ? '--timestamp' : '--timestamp=none';

  // Sign the extra native executables first, then seal their containing app.
  // Do not catch these calls: silently falling back after a selected Apple
  // identity fails would produce a misleading package.
  for (const executablePath of [].concat(executablePaths)) {
    run(['--force', timestamp, '--sign', signer, executablePath]);
  }
  run(['--force', '--deep', timestamp, '--sign', signer, appPath]);
  run(['--verify', '--deep', '--strict', appPath]);
}

exports.discoverLocalAppleIdentity = discoverLocalAppleIdentity;
exports.signMacPackage = signMacPackage;

function checkedExecutables(resourcesDir, platform, arch) {
  assertPackagedNetworkGuide(resourcesDir);
  assertPackagedThirdPartyNotices(resourcesDir);
  const packagedEngineDirectory = path.join(resourcesDir, 'engine');
  const enginePath = assertEnginePresent(
    packagedEngineDirectory, platform, arch,
  );
  const proxyCommandPath = assertProxyCommandPresent(
    packagedEngineDirectory, platform, arch,
  );
  const gatewayProbePath = assertGatewayProbePresent(
    packagedEngineDirectory, platform, arch,
  );
  const profiles = assertPackagedSchoolProfiles(path.join(resourcesDir, 'app.asar'), packagedEngineDirectory);
  const files = [enginePath, proxyCommandPath, gatewayProbePath];
  if (platform === 'darwin') {
    assertExactNativeResources(packagedEngineDirectory, [
      ...files.map(file => path.basename(file)), ...profiles.map(profile => profile.profileId + '.json'),
    ]);
  }
  return files;
}

function signPreparedMacApp(appPath, identity) {
  const resources = path.resolve(appPath, 'Contents', 'Resources');
  const engines = ['arm64', 'x64'].filter(arch =>
    fs.existsSync(path.join(resources, 'engine', requiredEngineName('darwin', arch))));
  if (engines.length !== 1) throw new Error('expected a single staged macOS Engine architecture');
  const files = checkedExecutables(resources, 'darwin', engines[0]);
  signMacPackage(appPath, files, identity);
  console.log('[mac.sign] signed and verified', identity?.kind || 'ad-hoc', appPath);
}
exports.signPreparedMacApp = signPreparedMacApp;

exports.default = async function afterPack(context) {
  const appName = context.packager.appInfo.productFilename;
  const appPath = path.join(context.appOutDir, `${appName}${context.electronPlatformName === 'darwin' ? '.app' : ''}`);
  const resourcesDir = context.electronPlatformName === 'darwin'
    ? path.join(appPath, 'Contents', 'Resources')
    : path.join(context.appOutDir, 'resources');
  checkedExecutables(resourcesDir, context.electronPlatformName, context.arch);
  if (context.electronPlatformName === 'win32') {
    const helper = path.join(resourcesDir, 'engine',
      'ec-private-file-windows-' + architectureName(context.arch) + '.exe');
    if (!fs.existsSync(helper) || !fs.statSync(helper).isFile() || fs.statSync(helper).size === 0) {
      throw new Error('missing packaged Windows private-file helper: ' + helper);
    }
  }
  if (context.electronPlatformName === 'darwin') assertMacAppIcon(appPath);
};
