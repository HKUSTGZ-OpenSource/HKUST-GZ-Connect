// Requests belong to one page lifetime; equal favorite intents share one promise.
export function createMutations({ request, getText, onFeedback, isActive }) {
  const pendingFavorites = new Map();
  let latest = 0, feedbackSequence = 0, disposed = false;
  const active = () => !disposed && isActive();
  const retired = () => ({ ok: false, code: 'WORKSPACE_MUTATION_RETIRED' });
  function mutate(name, payload = {}) {
    if (!active()) return Promise.resolve(retired());
    async function submit() {
      const sequence = ++latest;
      let result;
      try { result = await request(name, payload); } catch { result = null; }
      if (!active()) return retired();
      const text = getText();
      const fallback = result?.code === 'WORKSPACE_MUTATION_STALE'
        ? text.mutationStale : text.mutationFailed;
      if (sequence >= feedbackSequence) {
        feedbackSequence = sequence;
        onFeedback(result?.ok === true ? '' : result?.error || fallback);
      }
      return result || { ok: false, code: 'WORKSPACE_MUTATION_FAILED', error: fallback };
    }
    if (name !== 'toggle-favorite') return submit();
    const { resourceId } = payload;
    if (pendingFavorites.has(resourceId)) return pendingFavorites.get(resourceId);
    const result = submit().finally(() => {
      if (pendingFavorites.get(resourceId) === result) pendingFavorites.delete(resourceId);
    });
    pendingFavorites.set(resourceId, result);
    return result;
  }
  return Object.freeze({
    mutate,
    pendingFavorite: resourceId => pendingFavorites.get(resourceId),
    dispose() {
      if (disposed) return false;
      disposed = true;
      pendingFavorites.clear();
      return true;
    },
  });
}
