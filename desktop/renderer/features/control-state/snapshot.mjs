// Local publication ordering. Main still owns persistence and private context.
export function createSnapshotState({ active }) {
  let state = { connected:false, connecting:false, clientIp:null, dnsMode:'unknown', lastError:null };
  let settings = {}, context = Object.freeze({}), readSequence = 0, statusRevision = 0, settingsRevision = 0;
  const observed = {}, contextRevisions = {}, statusFields = new Map(), localSettings = new Map(), fieldIntents = new Map();
  const reads = new WeakSet(), writes = new WeakMap();
  let intentSequence = 0;

  function contextFields(snapshot, full = false) {
    const fields = {};
    if (full || Object.hasOwn(snapshot, 'schoolProfile')) fields.profileId = snapshot.schoolProfile?.profileId || null;
    if (full || Object.hasOwn(snapshot.settings || {}, 'username')) fields.username = snapshot.settings?.username || '';
    if (full || typeof snapshot.loggedIn === 'boolean') fields.loggedIn = snapshot.loggedIn === true;
    return fields;
  }

  function adoptContext(snapshot, full) {
    const fields = contextFields(snapshot, full);
    if (Object.entries(fields).every(([key, value]) => observed[key] === value)) return false;
    for (const [key, value] of Object.entries(fields)) {
      if (observed[key] !== value) contextRevisions[key] = (contextRevisions[key] || 0) + 1;
    }
    Object.assign(observed, fields);
    context = Object.freeze({}); localSettings.clear(); fieldIntents.clear();
    settings = {}; settingsRevision++;
    return true;
  }

  function receiveStatus(patch) {
    if (!active() || !patch || typeof patch !== 'object' || Array.isArray(patch)) return null;
    const changed = adoptContext(patch, false);
    if (changed && patch.settings && typeof patch.settings === 'object') settings = { ...patch.settings };
    const revision = ++statusRevision;
    for (const key of Object.keys(patch)) if (key !== 'settings') statusFields.set(key, revision);
    state = { ...state, ...patch, settings };
    return { changed, patch };
  }

  function captureRead() {
    if (!active()) return null;
    const ticket = Object.freeze({ sequence:++readSequence, observed:{ ...observed }, contextRevisions:{ ...contextRevisions }, statusRevision, settingsRevision });
    reads.add(ticket); return ticket;
  }

  function ownsRead(ticket) {
    return active() && reads.has(ticket) && ticket.sequence === readSequence;
  }

  function readCurrent(ticket, snapshot) {
    if (!ownsRead(ticket)) return false;
    if (Object.entries(ticket.observed).some(([key, value]) => observed[key] !== value ||
        ticket.contextRevisions[key] !== contextRevisions[key])) return false;
    // Unknown fields may be established once while the first read is pending.
    // A later generation cannot revive that read by returning to the same value.
    if (Object.keys(observed).some(key => !Object.hasOwn(ticket.observed, key) &&
        contextRevisions[key] !== (ticket.contextRevisions[key] || 0) + 1)) return false;
    if (snapshot === undefined) return true;
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return false;
    const mainFallback = snapshot.settings === null && snapshot.loggedIn === false;
    if (!mainFallback && (!snapshot.settings || typeof snapshot.settings !== 'object' || Array.isArray(snapshot.settings))) return false;
    const incoming = contextFields(snapshot, true);
    // A first read can establish an unknown context. Fields established by a
    // newer status must match that read; they cannot be relabeled as its own.
    return Object.entries(observed).every(([key, value]) =>
      Object.hasOwn(ticket.observed, key) || incoming[key] === value);
  }

  function commitRead(ticket, snapshot) {
    if (!readCurrent(ticket, snapshot)) return null;
    const sameContext = Object.entries(observed).every(([key, value]) => contextFields(snapshot, true)[key] === value);
    const changed = adoptContext(snapshot, true);
    const nextSettings = { ...(snapshot.settings ?? {}) };
    for (const [key, write] of localSettings) if (write.revision > ticket.settingsRevision) nextSettings[key] = write.value;
    settings = nextSettings;
    const newerStatus = {};
    for (const [key, revision] of statusFields) if (sameContext && revision > ticket.statusRevision) newerStatus[key] = state[key];
    state = { ...state, ...snapshot, ...newerStatus, settings };
    return { changed, snapshot:{ ...state, settings } };
  }

  function captureSettings(intent) {
    if (!active() || !intent || typeof intent !== 'object' || Array.isArray(intent) || !Object.keys(intent).length) return null;
    const fields = Object.keys(intent), versions = new Map();
    for (const field of fields) {
      const revision = ++intentSequence; fieldIntents.set(field, revision); versions.set(field, revision);
    }
    const ticket = Object.freeze({});
    writes.set(ticket, { context, intent:{ ...intent }, fields, versions });
    return ticket;
  }

  function isSettingsCurrent(ticket) {
    const write = ticket && writes.get(ticket);
    return Boolean(active() && write && write.context === context &&
      write.fields.every(field => fieldIntents.get(field) === write.versions.get(field)));
  }

  function publishSettings(ticket, result) {
    if (!isSettingsCurrent(ticket) || result?.ok !== true) return false;
    const write = writes.get(ticket), source = result.settings || {}, next = { ...settings };
    const revision = ++settingsRevision;
    for (const field of write.fields) {
      const value = Object.hasOwn(source, field) ? source[field] : write.intent[field];
      next[field] = value; localSettings.set(field, { value, revision });
    }
    settings = next; state = { ...state, settings };
    return true;
  }

  function dispose() {
    context = Object.freeze({}); readSequence++; settingsRevision++;
    settings = {}; state = {}; localSettings.clear(); fieldIntents.clear(); statusFields.clear();
    for (const key of Object.keys(observed)) delete observed[key];
    for (const key of Object.keys(contextRevisions)) delete contextRevisions[key];
  }

  return Object.freeze({ receiveStatus, captureRead, readCurrent, ownsRead, commitRead,
    captureSettings, isSettingsCurrent, publishSettings, dispose,
    localeForRead:(ticket, snapshot) => Object.entries(observed).every(([key, value]) => contextFields(snapshot, true)[key] === value) &&
      (statusFields.get('locale') || 0) > ticket.statusRevision ? state.locale : snapshot.locale,
    getState:() => state, getSettings:() => settings, context:() => context });
}
