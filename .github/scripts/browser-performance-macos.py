#!/usr/bin/env python3
"""Temporary diagnostic branch only. Never merge into main or count as PR429 acceptance."""
from pathlib import Path
from datetime import datetime, timezone
import argparse, difflib, hashlib, json, math, os, platform, signal, subprocess, time

DRAFT_DISABLED = False
REPOSITORY = 'HKUSTGZ-OpenSource/HKUST-GZ-Connect'
BRANCH = 'diagnostic/browser-performance-20261231-once'
SOURCE_HEAD = '07320a0a47e97dec54d74a68243dc39d7391604b'
SOURCE_TREE = 'a8c241a0f383b1aa6cc0b02a06e2a1128517dce7'
CI_BLOB = '657644430a39d977758063d1b6347181e2c5d908'
SOURCE_PATH = 'desktop/e2e/browser-performance.electron.js'
SOURCE_SHA = '51d8072f92bd757464bc278080e7aa7f5787271969ae2bf3fad01ed2651419dc'
PUBLISHED_FILES = ['.github/workflows/browser-performance-diagnostic.yml', '.github/scripts/browser-performance-macos.py']
CONTROL = Path(__file__).resolve().parents[2]
PRODUCT = CONTROL.parent / 'product'
OVERRIDE_NAMES = ['HKUSTGZ_BROWSER_SOAK_CYCLES', 'HKUSTGZ_BROWSER_DISASTER_GATE_MS', 'HKUSTGZ_BROWSER_P95_GATE_MS']
COMMON_REPLACEMENTS = [('  const sample = { view: navigationSamples.length + 1, ms, processChanged: null };',
  '  const sample = { view: navigationSamples.length + 1, ms, processChanged: null,\n'
  '    events: [], omittedEvents: 0, localNavigationStarts: 0 };'),
 ('  const mark = name => { ms[name] ??= roundMilliseconds(performance.now() - start); };',
  '  const mark = name => {\n'
  '    const atMs = roundMilliseconds(performance.now() - start);\n'
  '    ms[name] ??= atMs;\n'
  "    if (name === 'local') sample.localNavigationStarts++;\n"
  '    if (sample.events.length < 12) sample.events.push({ event: name, atMs, pid: pid() });\n'
  '    else sample.omittedEvents++;\n'
  '  };'),
 ('  const pid = () => { try { return contents.getOSProcessId(); } catch { return 0; } };',
  '  const pid = () => { try { return contents.getOSProcessId(); } catch { return 0; } };\n'
  "  mark('created');"),
 ('      lastUnsettled: navigationSamples.findLast(row => row.ms.settled === undefined) || null,',
  '      lastUnsettled: navigationSamples.findLast(row => row.ms.settled === undefined) || null,\n'
  '      diagnosticViews: navigationSamples.map(({ view, localNavigationStarts, events, omittedEvents }) =>\n'
  '        ({ view, localNavigationStarts, events, omittedEvents })),'),
 ('    ...progress, stageMs, current, elapsedMs: roundMilliseconds(stageStarted - startedAt),',
  '    ...progress, stageMs, current, elapsedMs: roundMilliseconds(stageStarted - startedAt),\n'
  '    diagnosticRuntime: { mainPid: process.pid, platform: process.platform, arch: process.arch,\n'
  '      electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node,\n'
  '      availableParallelism: os.availableParallelism(), logicalCpus: os.cpus().length,\n'
  '      cpuModel: os.cpus()[0]?.model || null, totalMemoryBytes: os.totalmem(),\n'
  '      freeMemoryBytes: os.freemem(), mainRssBytes: process.memoryUsage().rss,\n'
  "      noSandboxFlag: app.commandLine.hasSwitch('no-sandbox'),\n"
  "      disableSetuidSandboxFlag: app.commandLine.hasSwitch('disable-setuid-sandbox') },")]
SERIAL_REPLACEMENT = ('  for (const url of urls.slice(1)) {\n'
 "    assert.ok(browser.createTab(url, 'campus'), `failed to create baseline tab for ${url}`);\n"
 '  }\n'
 '  assert.equal(browser.tabs.length, TAB_COUNT);\n'
 '  await Promise.all(browser.tabs.map((tab, index) => settleOnErrorPage(tab, urls[index])));\n',
 '  await settleOnErrorPage(browser.tabs[0], urls[0]);\n'
 '  for (const url of urls.slice(1)) {\n'
 "    const tab = browser.createTab(url, 'campus');\n"
 '    assert.ok(tab, `failed to create baseline tab for ${url}`);\n'
 '    await settleOnErrorPage(tab, url);\n'
 '  }\n'
 '  assert.equal(browser.tabs.length, TAB_COUNT);\n')
VARIANT_SHA = {'O': '6d56082138ed56fabeda5c5cfeb865a3460fd3dc30c6e4ff75c45a47a33cad50',
 'S': '0325169a1728de986e2c1b329a777d7abba5ae4a95ba595faa3964b3927ffa99'}

def utc():
    return datetime.now(timezone.utc).isoformat()

def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def git(root, *args):
    return subprocess.check_output(['git', '-C', str(root), *args], text=True, timeout=15).strip()

def write_json(path, data, exclusive=False):
    with path.open('x' if exclusive else 'w') as stream:
        stream.write(json.dumps(data, indent=2) + '\n')

def boundary():
    if DRAFT_DISABLED:
        raise RuntimeError('Disabled draft: root must review and activate both diagnostic files.')
    assert platform.system() == 'Darwin' and platform.machine() == 'x86_64'
    assert os.environ.get('GITHUB_EVENT_NAME') == 'push'
    assert os.environ.get('GITHUB_REPOSITORY') == REPOSITORY
    assert os.environ.get('GITHUB_REF') == 'refs/heads/' + BRANCH
    assert os.environ.get('GITHUB_RUN_ATTEMPT') == '1'
    event = json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text())
    assert event['before'] == SOURCE_HEAD and event['ref'] == 'refs/heads/' + BRANCH
    assert event['repository']['full_name'] == REPOSITORY and event['repository']['private'] is False
    assert not event.get('deleted') and event['after'] == os.environ['GITHUB_SHA']
    assert git(CONTROL, 'rev-parse', 'HEAD') == os.environ['GITHUB_SHA']
    assert git(CONTROL, 'rev-list', '--parents', '-n', '1', 'HEAD').split() == [os.environ['GITHUB_SHA'], SOURCE_HEAD]
    assert sorted(git(CONTROL, 'diff', '--name-status', SOURCE_HEAD, 'HEAD').splitlines()) == sorted('A\t' + p for p in PUBLISHED_FILES)
    assert git(PRODUCT, 'rev-parse', 'HEAD') == SOURCE_HEAD
    assert git(PRODUCT, 'rev-parse', 'HEAD^{tree}') == SOURCE_TREE
    assert git(PRODUCT, 'rev-parse', 'HEAD:.github/workflows/ci.yml') == CI_BLOB
    assert not git(CONTROL, 'status', '--porcelain')
    assert not git(PRODUCT, 'status', '--porcelain', '--untracked-files=no')
    assert sha(PRODUCT / SOURCE_PATH) == SOURCE_SHA
    return {'repository': REPOSITORY, 'branch': BRANCH, 'controlHead': os.environ['GITHUB_SHA'],
            'pushBefore': event['before'], 'productHead': SOURCE_HEAD, 'productTree': SOURCE_TREE,
            'originalTestSha256': SOURCE_SHA, 'originalCIBlob': CI_BLOB, 'driverSha256': sha(Path(__file__)),
            'runId': os.environ['GITHUB_RUN_ID'], 'runAttempt': 1}

def environment():
    env = dict(os.environ)
    overrides = {}
    for key in OVERRIDE_NAMES:
        try:
            number = float(env[key])
            number = number if math.isfinite(number) else None
        except (KeyError, ValueError):
            number = None
        overrides[key] = {'present': key in env, 'numericValue': number}
    for key in list(env):
        if key.startswith('HKUSTGZ_BROWSER_') or key in ['NODE_OPTIONS', 'NODE_PATH', 'ELECTRON_RUN_AS_NODE',
                'ELECTRON_OVERRIDE_DIST_PATH', 'ELECTRON_DISABLE_SANDBOX', 'CHROME_DEVEL_SANDBOX', 'GITHUB_TOKEN', 'GH_TOKEN']:
            env.pop(key, None)
    return env, overrides

def generate(source):
    original = source.decode('utf-8')
    observed = original
    assert len(COMMON_REPLACEMENTS) == 5 and set(VARIANT_SHA) == {'O', 'S'}
    for before, after in COMMON_REPLACEMENTS:
        assert observed.count(before) == 1
        observed = observed.replace(before, after)
    before, after = SERIAL_REPLACEMENT
    assert observed.count(before) == 1
    serial = observed.replace(before, after)
    assert serial.replace(after, before) == observed
    back = observed
    for before, after in reversed(COMMON_REPLACEMENTS):
        assert back.count(after) == 1
        back = back.replace(after, before)
    assert back == original
    outputs = {'O': observed.encode(), 'S': serial.encode()}
    for group, data in outputs.items():
        assert hashlib.sha256(data).hexdigest() == VARIANT_SHA[group]
    return outputs

def group_present(group):
    try:
        os.killpg(group, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return None

def pid_snapshot(pids, group):
    rows = []
    for pid in sorted(pids):
        try:
            rows.append({'pid': pid, 'present': True, 'sameGroup': os.getpgid(pid) == group})
        except ProcessLookupError:
            rows.append({'pid': pid, 'present': False, 'sameGroup': False})
        except PermissionError:
            rows.append({'pid': pid, 'present': None, 'sameGroup': None})
    return rows

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--check-only', action='store_true')
    args = parser.parse_args()
    binding = boundary()
    output = Path(os.environ['RUNNER_TEMP']) / 'browser-performance-diagnostic'
    output.mkdir(exist_ok=True)
    if args.check_only:
        write_json(output / 'preflight.json', {'status': 'BOUNDARY_VERIFIED_NO_TRIALS', 'at': utc(), **binding}, exclusive=True)
        print('Diagnostic boundary verified; no Electron trial executed.', flush=True)
        return
    before = json.loads((output / 'preflight.json').read_text())
    assert all(before[k] == v for k, v in binding.items())
    with (output / 'EXECUTION_STARTED_ONCE').open('x') as marker:
        marker.write(utc() + '\n')
    receipt_path = output / 'receipt.json'
    receipt = {'status': 'PREPARING', 'scope': 'MAC_MECHANISM_DIAGNOSTIC_ONLY_NOT_PR429_ACCEPTANCE',
               'binding': binding, 'startedAt': utc(), 'order': ['O1', 'S1', 'O2', 'S2'], 'retryCount': 0,
               'internalHardTimeoutMs': 30000, 'outerSafetySecondsPerRound': 90, 'rounds': [],
               'limits': ['Ordered two samples per variant; original prefix runs once, with cold/warm/order effects.',
                          'S reduces simultaneous startup coverage; never infer a regression fix from one passing S.',
                          'Per-view PID events and bounded post-exit probes only; no global process listing or args/environment/profile dump.',
                          'PID reuse is possible; presence snapshots are not proof of a process leak or system-wide absence of leaks.',
                          'Post-exit group probes can wait up to3s outside the harness timer; no per-renderer ps polling.']}
    write_json(receipt_path, receipt)
    generated = []
    try:
        env, overrides = environment()
        package = json.loads((PRODUCT / 'desktop/node_modules/electron/package.json').read_text())
        assert package['version'] == '43.8.1'
        variants = generate((PRODUCT / SOURCE_PATH).read_bytes())
        receipt['runtime'] = {'system': platform.system(), 'kernel': platform.release(), 'machine': platform.machine(),
            'macOSVersion': subprocess.check_output(['sw_vers', '-productVersion'], text=True, timeout=5).strip(),
            'macOSBuild': subprocess.check_output(['sw_vers', '-buildVersion'], text=True, timeout=5).strip(),
            'image': {k: os.environ.get(k) for k in ['ImageOS', 'ImageVersion', 'RUNNER_OS', 'RUNNER_ARCH', 'RUNNER_ENVIRONMENT']},
            'externalNodeVersion': subprocess.check_output(['node', '--version'], env=env, text=True, timeout=5).strip(),
            'electronPackageVersion': package['version'], 'sandboxBypassFlagsAdded': False,
            'inheritedBrowserOverrides': overrides, 'effectiveBrowserOverrides': {}}
        for group, data in variants.items():
            path = PRODUCT / 'desktop/e2e' / ('.browser-performance-diagnostic-' + group + '.electron.js')
            with path.open('xb') as stream:
                stream.write(data)
            generated.append(path)
            (output / (group + '-generated.electron.js')).write_bytes(data)
        original = (PRODUCT / SOURCE_PATH).read_text()
        for name, left, right in [('common-observation.diff', original, variants['O'].decode()),
                                  ('O-to-S-only.diff', variants['O'].decode(), variants['S'].decode())]:
            (output / name).write_text(''.join(difflib.unified_diff(left.splitlines(True), right.splitlines(True),
                                      fromfile='a/' + SOURCE_PATH, tofile='b/' + SOURCE_PATH)))
        receipt['variantSha256'] = VARIANT_SHA
        receipt['status'] = 'RUNNING_FIXED_FOUR'
        write_json(receipt_path, receipt)
        for name in receipt['order']:
            group = name[0]
            path = PRODUCT / 'desktop/e2e' / ('.browser-performance-diagnostic-' + group + '.electron.js')
            assert sha(path) == VARIANT_SHA[group] and sha(PRODUCT / SOURCE_PATH) == SOURCE_SHA
            log = output / (name + '.log')
            command = ['./node_modules/.bin/electron', str(path.relative_to(PRODUCT / 'desktop'))]
            row = {'name': name, 'startedAt': utc(), 'command': command, 'variantSha256': VARIANT_SHA[group]}
            receipt['rounds'].append(row)
            write_json(receipt_path, receipt)
            print('START ' + name, flush=True)
            started = time.monotonic()
            timeout = False
            with log.open('x') as stream:
                child = subprocess.Popen(command, cwd=PRODUCT / 'desktop', env=env,
                    stdout=stream, stderr=subprocess.STDOUT, start_new_session=True)
                row['launchedPid'] = child.pid
                try:
                    row['initialOwnedGroupVerified'] = os.getpgid(child.pid) == child.pid
                    assert row['initialOwnedGroupVerified']
                    child.wait(timeout=90)
                except subprocess.TimeoutExpired:
                    timeout = True
                finally:
                    if child.poll() is None:
                        try:
                            assert os.getpgid(child.pid) == child.pid
                            os.killpg(child.pid, signal.SIGKILL)
                        except ProcessLookupError:
                            pass
                        child.wait(timeout=5)
            ended = time.monotonic()
            raw = log.read_text(errors='replace')
            progress = [json.loads(line.split(': ', 1)[1]) for line in raw.splitlines()
                        if line.startswith('browser performance progress: ')]
            reports = [json.loads(line.split(' ', 1)[1]) for line in raw.splitlines()
                       if line.startswith('HKUSTGZ_DESKTOP_PERF_JSON ')]
            observed_pids = {child.pid}
            for record in progress:
                observed_pids.add(record['diagnosticRuntime']['mainPid'])
                for view in record['navigation']['diagnosticViews']:
                    observed_pids.update(event['pid'] for event in view['events'] if event['pid'] > 0)
            assert len(observed_pids) <= 602
            first_snapshot = pid_snapshot(observed_pids, child.pid)
            deadline = min(started + 90, ended + 3)
            while group_present(child.pid) is True and time.monotonic() < deadline:
                time.sleep(0.1)
            group_state = group_present(child.pid)
            row.update({'finishedAt': utc(), 'exitCode': child.returncode, 'outerTimeout': timeout,
                        'wallSeconds': round(ended - started, 3), 'logSha256': sha(log), 'progress': progress,
                        'performanceReports': reports, 'firstPostExitPIDSnapshot': first_snapshot,
                        'finalPostExitPIDSnapshot': pid_snapshot(observed_pids, child.pid),
                        'ownedGroupPresentAfterBoundedWait': group_state})
            write_json(receipt_path, receipt)
            print(json.dumps({'round': name, 'exitCode': child.returncode, 'outerTimeout': timeout,
                              'progressRecords': len(progress), 'seconds': row['wallSeconds']}), flush=True)
            if timeout or len(progress) != 1 or group_state is not False:
                raise RuntimeError('Execution boundary stopped; no rerun or additional trial: ' + name)
            actual = progress[0]['diagnosticRuntime']
            assert actual['electron'] == '43.8.1' and actual['platform'] == 'darwin' and actual['arch'] == 'x64'
            assert actual['noSandboxFlag'] is False and actual['disableSetuidSandboxFlag'] is False
            # Original watchdog/assertion failures are outcomes; continue the fixed order.
        assert [x['name'] for x in receipt['rounds']] == ['O1', 'S1', 'O2', 'S2']
        assert sha(PRODUCT / SOURCE_PATH) == SOURCE_SHA
        assert not git(PRODUCT, 'status', '--porcelain', '--untracked-files=no')
        receipt.update({'status': 'COMPLETED_FOUR_TRIALS_NOT_GATE_PASS', 'finishedAt': utc(),
                        'formalSourceModified': False, 'PR429AcceptanceClaimed': False, 'publicWrites': False})
        write_json(receipt_path, receipt)
    except BaseException as error:
        receipt.update({'status': 'STOPPED_EXECUTION_EXCEPTION', 'error': str(error), 'finishedAt': utc()})
        write_json(receipt_path, receipt)
        raise
    finally:
        for path in generated:
            group = 'O' if path.name.endswith('-O.electron.js') else 'S'
            if path.is_file() and sha(path) == VARIANT_SHA[group]:
                path.unlink()

if __name__ == '__main__':
    main()
