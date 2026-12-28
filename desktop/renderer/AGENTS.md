# Renderer instructions

- Inherit the root and Desktop `AGENTS.md` files.
- Renderer is presentation and interaction only. It never reads files, starts processes, opens raw
  sockets, stores credentials or interprets Engine protocol text.
- Do not add a new feature symbol to `window`/`globalThis`. Existing globals are migration debt, not
  precedent.
- `npm run check:architecture` checks `../scripts/renderer-feature-registry.json`: do not expand
  the frozen legacy export list to make failing code pass; remove retired exceptions instead.
- Native features import peers only through registered public entrypoints and declared dependency
  edges. Static Renderer HTML scripts may load only registered bootstrap or existing legacy owners.
- Use empty external script tags with quoted relative `src` and optional supported `type`.
  Classic scripts may use canonical `defer="defer"`; module scripts are already deferred.
  Async execution and other defer spellings are rejected. Startup order needs native regression.
  Inline/remote/encoded/duplicate script declarations, base-URL overrides and mixed loading modes
  are rejected. New script formats require a reviewed source-contract change, not an exception bypass.
- The static gate is not a security sandbox and does not replace review of dynamic code or runtime
  capabilities. Changes to its policy or exceptions require independent maintainer review.
- Each feature owns its model, controller, view, styles and one explicit public entrypoint.
- A feature may use shared UI/contracts or injected callbacks; it may not reach into sibling feature
  internals.
- Scope CSS beneath a feature root class. Shared tokens/components live in shared UI files; do not
  add broad selectors to solve one feature's layout.
- Keep DOM IDs stable unless all contracts and upgrade/UI tests are updated in the same PR.
- Preserve Chinese/English parity, keyboard operation, visible focus, reduced motion, zoom and text
  overflow behavior.
- GUI evidence covers narrow, standard and wide layouts and both official/personal workspace states
  when affected.

## Workspace and feature ownership

- The control window starts at `index.html` and `app.js`. Its service tabs and search live in
  `features/service-workspace/index.mjs`. Browser home starts at `campus-workspace.html`; its module bootstrap
  `campus-workspace.js` mounts `features/browser-home/index.mjs`. Changes to one document do not automatically reach the other.
- Browser chrome starts at `campus-browser.html`; `campus-browser.js` mounts the toolbar owner at
  `features/browser-toolbar/index.mjs`. Keep tab identity, bookmark rendering and localization
  inside that owner and its private modules; use the four existing bounded toolbar ports.
- Shared controls live in `components/workspace-glass.css`, scoped by `data-workspace-surface`.
  Keep deck geometry and draw behavior in `components/card-board/`. Use the reviewed profile
  identity for the crest. A matching school name alone cannot establish that identity.
- Both documents import Card Board through `components/card-board/index.mjs`. Its control adapter
  mounts through the feature host; its pure model, icons and view remain private modules. Retire
  only owned listeners, subscriptions, frames, timers and animations when a projection is disposed.
- For a feature migration, follow `features/category-dialog/index.mjs`. Inject capabilities at
  mount through `features/feature-host/index.mjs`. Start listeners once, dispose them and guard
  delayed callbacks after closure or replacement. Test a late completion against a reopened view.
- When retiring a classic script, check the HTML, bootstrap, registry and package verifier together.
  Check that public entrypoints resolve from the packaged ASAR and the retired global is gone.

## Minimum validation

- Relevant Node renderer/component tests.
- `npm run test:renderer-layout` and/or `npm run test:workspace-layout` for layout changes.
- Run the [Desktop checks](../AGENTS.md#minimum-validation) on the committed candidate.
- Browser/MFA E2E when a change affects popup, navigation, login, credentials or browser chrome.

For shared workspace changes, run from `desktop/` with a graphical session. Test the search
shortcut in both locales by setting `HKUSTGZ_E2E_LOCALE` to `zh` and `en` in separate runs.

| Surface | Command |
| --- | --- |
| Control window and inline organization | `npm run test:control-shell-layout` |
| Browser home and category dialog | `npm run test:workspace-layout` |
| Search, keyboard focus and material preferences | `npm run test:workspace-search-focus` |
| Browser home labels, overflow and focus return | `npx --no-install electron e2e/campus-workspace-labels.electron.js` |
| Zoom and locale changes | `npm run test:renderer-layout` |
| Feature loading and disposal in the archive | `npm run test:renderer-asar` |

Inspect both normal and reduced transparency, high contrast, reduced motion and stacked cards.
For visual review, set `HKUSTGZ_CONTROL_SCREENSHOT_DIR` or `HKUSTGZ_WORKSPACE_SCREENSHOT_DIR`
to a fresh directory outside Git. Capture only synthetic or public catalog data.
