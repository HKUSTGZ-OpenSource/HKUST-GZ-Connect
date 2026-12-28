'use strict';
const assert = require('node:assert/strict');

async function exerciseResourceContext(window) {
  const results = await window.webContents.executeJavaScript(`(async () => {
    const api = window.api, original = await api.getState(), results = [];
    const originalTab = document.getElementById('serviceTabPersonal').getAttribute('aria-selected') === 'true';
    const until = async predicate => {
      const deadline = Date.now() + 5000;
      while (!predicate() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
      if (!predicate()) throw new Error('resource context fixture did not settle');
    };
    for (const [kind, dialogId, fieldId] of [
      ['website','addWebsiteDialog','addWebsiteName'],
      ['category','groupDialog','groupName'],
      ['favorite','officialFavoriteDialog','officialFavoriteNewGroup'],
    ]) {
      document.querySelector('.nav[data-page="browser"]').click();
      document.getElementById(kind === 'favorite' ? 'serviceTabOfficial' : 'serviceTabPersonal').click();
      if (kind === 'favorite') {
        await until(() => document.querySelector('#appsList [data-favorite-entry]'));
        document.querySelector('#appsList [data-favorite-entry]').click();
      } else document.getElementById(kind === 'website' ? 'addWebsite' : 'createCategory').click();
      const dialog = document.getElementById(dialogId), field = document.getElementById(fieldId);
      if (!dialog.open) throw new Error(kind + ' did not open through the mounted product');
      field.value = 'Synthetic context draft';
      await api.save({ username:'synthetic-context-' + kind });
      await api.fixtureOpenSettings();
      results.push({ kind, closed:!dialog.open, cleared:field.value === '' });
    }
    await api.save({ username:original.settings.username });
    await api.fixtureOpenSettings();
    document.querySelector('.nav[data-page="browser"]').click();
    document.getElementById(originalTab ? 'serviceTabPersonal' : 'serviceTabOfficial').click();
    return results;
  })()`);
  assert.deepEqual(results, ['website','category','favorite'].map(kind => ({ kind, closed:true, cleared:true })));
  process.stdout.write('resource dialogs retire with the mounted visible context: PASS\n');
}

module.exports = { exerciseResourceContext };
