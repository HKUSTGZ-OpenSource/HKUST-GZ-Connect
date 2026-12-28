'use strict';

const path = require('node:path');
const {
  createGenericExportCoordinator,
} = require('./generic-export-coordinator');
const {
  ACTIVE_INTEGRATION_ADAPTER_IDS,
  INTEGRATION_ACTIONS,
  createIntegrationAdapterView,
  validateIntegrationBinding,
  validateIntegrationRoutingMode,
} = require('./integration-schema');
const { createIntegrationRuntimeContext, createNetworkGuideSnapshot } = require('./integration-runtime-context');
const {
  AtomicExportFileTransaction,
} = require('./atomic-export-file-transaction');

const GENERIC = new Set(ACTIVE_INTEGRATION_ADAPTER_IDS);

function integrationError(code, cause = null) {
  const error = new Error(code, cause ? { cause } : undefined);
  error.code = code;
  return error;
}

class IntegrationCenterRuntime {
  #intent = 0;
  #confirming = null;
  constructor({
    getContext,
    selectTarget,
    genericCoordinator,
    guide,
    helperPath,
    credentialFile,
  } = {}) {
    if (typeof getContext !== 'function' || typeof selectTarget !== 'function' ||
        !genericCoordinator ||
        typeof helperPath !== 'string' || !path.isAbsolute(helperPath) ||
        typeof credentialFile !== 'string' || !path.isAbsolute(credentialFile)) {
      throw new TypeError('Integration Center runtime dependencies are invalid');
    }
    Object.assign(this, {
      getContext, selectTarget, genericCoordinator, guide,
      helperPath, credentialFile,
    });
    this.pending = null;
  }

  list() {
    return Object.freeze(ACTIVE_INTEGRATION_ADAPTER_IDS.map((adapterId) => {
      return createIntegrationAdapterView({
        adapterId,
        compatibilityState: GENERIC.has(adapterId) ? 'supported' : 'unavailable',
        bindingState: 'not-installed',
        updatedAt: null,
      });
    }));
  }

  async prepare({ adapterId, action, routingMode = 'rules-only' } = {}) {
    if (!ACTIVE_INTEGRATION_ADAPTER_IDS.includes(adapterId)) {
      throw integrationError('INTEGRATION_ADAPTER_UNAVAILABLE');
    }
    if (!GENERIC.has(adapterId) || !['copy', 'save'].includes(action) ||
        (adapterId === 'vscode_remote_ssh' && action !== 'copy')) {
      throw integrationError('INTEGRATION_ADAPTER_UNAVAILABLE');
    }
    validateIntegrationRoutingMode(adapterId, routingMode);
    const intent = ++this.#intent;
    const initialBinding = validateIntegrationBinding(this.getContext(adapterId).bindingFor(adapterId, 1));
    let preview;
    if (GENERIC.has(adapterId)) {
      const targetFile = action === 'save'
        ? await this.#target(adapterId, action, null)
        : null;
      const { context, binding } = this.#current(intent, adapterId, initialBinding);
      preview = this.genericCoordinator.prepare({
        adapterId,
        action,
        binding,
        networkRules: context.networkRules,
        port: context.port,
        credential: context.credential,
        helperPath: this.helperPath,
        credentialFile: this.credentialFile,
        targetFile,
        routingMode,
      });
      if (intent !== this.#intent) {
        this.genericCoordinator.cancel(preview.confirmationHandle);
        throw integrationError('INTEGRATION_TARGET_CHANGED');
      }
      this.pending = { kind: 'generic', adapterId, confirmationHandle: preview.confirmationHandle };
      return preview;
    }
    throw integrationError('INTEGRATION_ADAPTER_UNAVAILABLE');
  }

  async confirm({ confirmationHandle } = {}) {
    const pending = this.pending;
    if (!pending) throw integrationError('INTEGRATION_TARGET_CHANGED');
    this.pending = null;
    const intent = ++this.#intent;
    const accepted = { confirmationHandle: pending.confirmationHandle };
    this.#confirming = accepted;
    try {
      const context = this.getContext(pending.adapterId);
      const binding = validateIntegrationBinding(context.bindingFor(pending.adapterId, 1));
      if (intent !== this.#intent || this.#confirming !== accepted) throw integrationError('INTEGRATION_TARGET_CHANGED');
      return await this.genericCoordinator.confirm({ confirmationHandle, currentBinding: binding,
        assertCurrent: () => {
          if (this.#confirming !== accepted) throw integrationError('INTEGRATION_TARGET_CHANGED');
          this.#current(intent, pending.adapterId, binding);
        },
      });
    } catch (error) {
      // An older continuation has no authority over a replacement preview.
      this.genericCoordinator.cancel(pending.confirmationHandle);
      throw error;
    } finally {
      if (this.#confirming === accepted) this.#confirming = null;
    }
  }

  cancel(confirmationHandle) {
    if (confirmationHandle !== undefined) {
      // Revoking an older owned handle must not revoke a newer target-selection intent.
      if (typeof confirmationHandle !== 'string' || !confirmationHandle) return false;
      let cancelled = false;
      if (this.pending?.confirmationHandle === confirmationHandle) {
        this.pending = null;
        cancelled = this.genericCoordinator.cancel(confirmationHandle);
      }
      if (this.#confirming?.confirmationHandle === confirmationHandle) {
        this.#confirming = null;
        cancelled = true;
      }
      return cancelled;
    }
    this.#intent++;
    this.pending = null;
    this.#confirming = null;
    return this.genericCoordinator.cancel();
  }

  #current(intent, adapterId, expected) {
    if (intent !== this.#intent) throw integrationError('INTEGRATION_TARGET_CHANGED');
    let context, binding;
    try {
      context = this.getContext(adapterId);
      binding = validateIntegrationBinding(context.bindingFor(adapterId, 1));
    } catch (error) { throw integrationError('INTEGRATION_PROFILE_STALE', error); }
    if (intent !== this.#intent) throw integrationError('INTEGRATION_TARGET_CHANGED');
    if (binding.bindingDigest !== expected.bindingDigest) throw integrationError('INTEGRATION_PROFILE_STALE');
    return { context, binding };
  }

  async #target(adapterId, action, existingTarget) {
    const selected = await this.selectTarget({ adapterId, action, existingTarget });
    if (selected == null) throw integrationError('INTEGRATION_EXPORT_CANCELLED');
    if (typeof selected !== 'string' || !path.isAbsolute(selected)) {
      throw integrationError('INTEGRATION_EXPORT_TARGET_INVALID');
    }
    return selected;
  }
}

// A workspace-local, derived document. Only a user action can create one.
// After that, lifecycle and committed policy changes update the same path.
function createNetworkGuide({
  workspaceRoot, userData, resourceRoot, getListener, getDnsMode, getLocale, openPath,
  snapshot, writeClipboard, fileTransaction, runTransaction, privateStorageEffects: storage,
}) {
  const name = 'network-integration.md';
  const source = path.join(resourceRoot, name);
  const file = path.join(workspaceRoot, name);
  const fs = storage.fileSystem;
  const title = '# HKUST(GZ) Connect ·';
  let published, publishedOnline, lastListener, lastDnsMode, retired = false;

  function render(listener, dnsMode) {
    const stat = fs.lstatSync(source);
    if (!stat.isFile() || stat.size > 64 * 1024) throw integrationError('INTEGRATION_GUIDE_FAILED');
    const template = fs.readFileSync(source, 'utf8');
    if (!template.startsWith(title) || template.includes('\uFFFD')) {
      throw integrationError('INTEGRATION_GUIDE_FAILED');
    }
    const data = snapshot(listener, dnsMode);
    return { ready: data.listener !== null,
      text: [template.trimEnd(), '', '```json', JSON.stringify(data, null, 2), '```', ''].join('\n') };
  }

  function publish({ text, ready }, listener, dnsMode, allowCreate = false) {
    storage.verifyPrivateDirectoryChain(userData, workspaceRoot);
    const bytes = Buffer.from(text, 'utf8');
    const plan = fileTransaction.inspect(file, bytes);
    if (!plan.before.present && !allowCreate) {
      published = false;
      return;
    }
    if (plan.before.present) {
      const previous = storage.readPrivateFileBounded(file, { maxBytes: plan.before.bytes });
      if (previous.stat.nlink !== 1 || !previous.data.toString('utf8').startsWith(title)) {
        throw integrationError('INTEGRATION_GUIDE_FAILED');
      }
    }
    fileTransaction.apply(plan, bytes, value => value.equals(bytes));
    const readback = storage.readPrivateFileBounded(file, { maxBytes: bytes.length });
    if (readback.stat.nlink !== 1 || !readback.data.equals(bytes) ||
        (plan.change === 'unchanged' && storage.platform === 'win32' && !storage.windowsAcl.verify(file))) {
      throw integrationError('INTEGRATION_GUIDE_FAILED');
    }
    published = true;
    publishedOnline = ready;
    lastListener = listener;
    lastDnsMode = dnsMode;
  }

  function refresh(policyChanged = false) {
    if (retired) return;
    try {
      published ??= fs.existsSync(file);
      if (!published) return;
      const listener = getListener(), dnsMode = listener ? getDnsMode() : null;
      if (!policyChanged && listener === lastListener && dnsMode === lastDnsMode) return;
      // Do not hammer storage on every subsequent status event after a failure.
      lastListener = listener;
      lastDnsMode = dnsMode;
      publish(render(listener, dnsMode), listener, dnsMode);
    } catch {
      // A derived-file failure must never interfere with connection teardown
      // or policy commits. An explicit request always regenerates and verifies.
    }
  }

  function retire() {
    if (retired) return;
    retired = true;
    if (!published || publishedOnline === false) return;
    try { publish(render(null, null), null, null); } catch {}
  }

  function commit(action) {
    if (retired || !['prompt', 'open', 'copy'].includes(action)) throw integrationError('INTEGRATION_GUIDE_FAILED');
    const listener = getListener(), dnsMode = listener ? getDnsMode() : null;
    const document = render(listener, dnsMode);
    if (!document.ready && action !== 'open') throw integrationError('INTEGRATION_LISTENER_UNAVAILABLE');
    if (action !== 'copy') publish(document, listener, dnsMode, true);
    if (action === 'open') return;
    const request = getLocale() === 'zh'
      ? '请阅读下方本地文档，按我电脑现有环境配置校园网络。仅让校园网站、HPC 和其他校内服务器通过 HKUST(GZ) Connect，保留其余流量原有路径，让日常浏览器、SSH、VS Code 和 Codex 能访问校内资源。'
      : 'Read the local guide below. Route only campus sites, HPC and other campus servers through HKUST(GZ) Connect for my browser, SSH, VS Code and Codex. Preserve all other network paths.';
    try {
      if (writeClipboard(action === 'prompt' ? request + '\n' + file : document.text) === true) return;
    } catch {}
    throw integrationError('INTEGRATION_GUIDE_COPY_FAILED');
  }

  async function run(action) {
    await runTransaction({ commit: () => commit(action) });
    if (action !== 'open') return;
    // A stalled OS file association must not hold the settings queue.
    let timer;
    try {
      const timeout = new Promise(resolve => { timer = setTimeout(resolve, 5_000); });
      if (!retired && await Promise.race([openPath(file), timeout]) === '' && !retired) return;
    } catch {} finally { clearTimeout(timer); }
    throw integrationError('INTEGRATION_GUIDE_OPEN_FAILED');
  }
  return Object.freeze({ refresh, retire, run });
}

function createIntegrationCenterRuntime({
  enabled = true,
  workspaceRoot,
  guide,
  getContext,
  selectTarget,
  ensureSidecar,
  writeClipboard,
  helperPath,
  credentialFile,
  privateStorageEffects,
} = {}) {
  const fileTransaction = new AtomicExportFileTransaction({ privateStorageEffects });
  const guideRuntime = guide && createNetworkGuide({
    ...guide, workspaceRoot, writeClipboard, fileTransaction, privateStorageEffects,
  });
  if (!enabled) return createDisabledIntegrationCenterRuntime(guideRuntime);
  const genericCoordinator = createGenericExportCoordinator({
    fileTransaction, writeClipboard,
    beforePerform: ({ adapterId }) => {
      if (adapterId === 'vscode_remote_ssh') ensureSidecar();
    },
  });
  return new IntegrationCenterRuntime({
    getContext, selectTarget, genericCoordinator,
    guide: guideRuntime,
    helperPath, credentialFile,
  });
}

function createDisabledIntegrationCenterRuntime(guide) {
  return Object.freeze({
    guide,
    list: () => Object.freeze(ACTIVE_INTEGRATION_ADAPTER_IDS.map((adapterId) => (
      createIntegrationAdapterView({
        adapterId, compatibilityState: 'unavailable', bindingState: 'unavailable',
      })
    ))),
    prepare: async () => { throw integrationError('INTEGRATION_ADAPTER_UNAVAILABLE'); },
    confirm: () => { throw integrationError('INTEGRATION_ADAPTER_UNAVAILABLE'); },
    cancel: () => false,
  });
}

module.exports = {
  ACTIVE_INTEGRATION_ADAPTER_IDS,
  INTEGRATION_ACTIONS,
  IntegrationCenterRuntime,
  createDisabledIntegrationCenterRuntime,
  createIntegrationCenterRuntime,
  createIntegrationRuntimeContext,
  createNetworkGuideSnapshot,
  validateIntegrationRoutingMode,
};
