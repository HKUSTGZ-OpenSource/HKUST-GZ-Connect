# Module map coverage contract

- Status: Current mandatory path coverage and JavaScript/Rust source dependency contract
- Owner: architecture and repository maintainers
- Last verified: 2026-12-28 (Android ownership, JavaScript loaders and Rust source resolution)
- Applies to: `module-map.yml` schema 2, `desktop/scripts/module-map-coverage.js`,
  `desktop/scripts/check-architecture.js`, `desktop/scripts/javascript-module-analysis.js`
  `desktop/scripts/module-edge-debt.json` and `desktop/scripts/rust-module-analysis.js`
- Scope: path coverage, ownership uniqueness, schema, public-entrypoint existence and
  AST-derived Desktop JavaScript and two-crate Rust source edges with explicit unsupported-grammar rejection

## What is enforced

`npm run check:governance` parses the module map as YAML and checks its complete schema, not keyword
counts. Existing workflow/check names and permissions are unchanged. Run this locally before a
remote batch; this document does not authorize Actions usage, merging or release.

Coverage is fixed in the checker, so a map cannot declare a smaller scope to hide missing owners:

- all tracked files under `desktop/lib/`, `desktop/renderer/`, `desktop/assets/`;
- `desktop/main.js`, `desktop/preload.js`, `desktop/campus-preload.js` and the packaged `desktop/network-integration.md`;
- all tracked files under `android/app/src/main/` and `android/native/src/`, plus the packaged `android/network-integration.md`;
- all tracked files under `independent/src/` and `independent/config/`;
- the root `hkustgzconnect` script and `tools/mac-cli/`.

Every path in those scopes must match exactly one module. Other declared paths, such as docs and
build tooling, are also checked for pattern overlap and stale patterns, but this is not a claim of
complete ownership coverage for every repository document/test/configuration file.

`paths` supports exact repository-relative paths or a terminal `/**` subtree. General globs,
absolute paths, traversal and backslashes are rejected. Overlap is checked at the pattern level,
including overlaps that would only become visible when a future file is added. Each pattern must
match an existing tracked path. Public entrypoints must be tracked files within their declared
owner. Duplicate module IDs/paths, unknown dependency IDs, invalid risk/check fields, extra fields,
YAML duplicate keys, unsafe YAML tags and unsupported schema versions fail closed.

The check uses the Git tracked-path inventory and the current working module-map contents. It does
not replace the separate exact-tree secret/syntax gates or no-symlink governance rules.

## Static JavaScript edge ratchet

`npm run check:architecture` resolves the existing production JavaScript import/require graph and
maps each edge to the declared source and target module. Cross-module imports must point to a
declared allowed dependency and a target public entrypoint. At the reviewed
`main@381c5f29c6784615fa04b1ac9174f5763178c670` baseline, 124 existing edges did not meet
both conditions; their exact source, target and violation kind are frozen in
`desktop/scripts/module-edge-debt.json`. A new bypass, a missing owner, a malformed manifest or a
stale exception fails the architecture gate. Fixing an old edge removes its exact exception in the
same reviewable change; the debt list is not a blanket permission for another edge in its place.

The Routing-owned `campus-route.js` is an explicit **file-level** public entrypoint. Browser,
Resources and Integrations already consumed that same route/partition module; their eight existing
edges use only `ROUTE_CAMPUS`, `ROUTE_DIRECT`, `routeForUrl`, `CAMPUS_PARTITION` and
`NEUTRAL_CAMPUS_PARTITION`. The module map does not enforce a symbol-level allowlist: the whole
existing file, including other exported Routing helpers, is importable. This declares the actual
shared boundary rather than pretending those helpers have a curated façade. It changes no runtime
behavior. The rule store, host-safety logic and PAC files remain private. The debt inventory and
hard cap at that slice were 116 edges, down from the 124-edge baseline.

The follow-on [Routing coordinator](desktop-routing-policy-coordinator.md) removes Main's direct
private PAC-file import by placing derived publication in the existing public Routing owner.
Merged #184 reduced the inventory and hard cap to 115; no additional runtime module was introduced.

The merged #185 [Browser certificate entrypoint](browser-certificate-entrypoint.md) puts the
unchanged owned/main-frame dispatch helpers beside the existing consent controller and exposes
that file as Browser's certificate boundary. Main no longer imports the separate private
dispatch leaf or the private trust-store file; it constructs the unchanged store through the
public class re-export. Its inventory/cap fell to 113 and Main's direct dependencies to 30.
Later #210 credential access, #212 proxy composition and #215 App startup retire three,
two and three additional private edges respectively. At that checkpoint inventory/cap was 105;
Main had 24 direct / 39 effective / 170 transitive dependencies, not the older 169-module slice.
Its hard line cap was 730 and App composition member cap 16. Low-level trust
persistence stays private; consent is unchanged.

This is an explicit migration ratchet, not a claim that all current imports already respect the
module map. A reviewed policy change can alter the debt manifest, so its diff and the resulting
edge inventory must be inspected rather than treating a green check as self-authenticating proof.
The original textual ratchet included quoted and no-substitution template specifiers but omitted
computed targets. The JavaScript AST contract below now rejects those targets explicitly. The
map requires `dependencyEnforcement: javascript-and-rust-source-edges`. The Rust source contract
below provides the second language gate; the zero JavaScript exception list alone does not
establish that result. Missing, old inventory-only, disabled, skipped or language-only metadata
is invalid even when a producer supplies no edges. Both accepted/proposed statuses preserve policy.

## Rust source edge contract

The [Rust boundary contract](rust-module-boundaries.md) defines the locked AST producer, exact
two-crate source inventory, namespace/visibility resolver and schema-validated YAML bridge.
`npm run check:rust-boundaries` is mandatory in the existing `engine` job. External terminals retain
all local namespace and reexport hops, and only proved test-only effects are excluded. Literal
embedded assets receive the same owner/entrypoint decision. This source check does not replace
Rust compilation, external dependency audits, native installation or real-school validation.

## JavaScript module loading contract

The architecture graph uses the existing locked development dependency `acorn` to parse real
JavaScript syntax. Production files under Main, Preload, `lib/` and `renderer/` are checked in
`.js`, `.mjs` and `.cjs` form. The exact-tree Node syntax gate covers the same extensions. Comments,
quoted examples and regular-expression text do not create edges; escaped string literals are
decoded by the parser. Test/support files still contribute actual literal edges and cycles, while
synthetic test loaders do not receive production runtime permissions.

| Form | Boundary behavior |
| --- | --- |
| `require('./owner')`, literal `import()` and no-substitution template arguments | Resolve the target, then apply the same YAML allowed-dependency and public-entrypoint policy. |
| ESM imports and named/wildcard re-exports with a literal source | Record the source edge, including re-exports; another domain's private implementation stays private. |
| Computed arguments, interpolated paths, extra/spread call arguments, import attributes/options | Fail explicitly; no unresolved loader is treated as an empty dependency set. |
| Aliased, passed, rebound or shadowed `require`; loader member access | Fail explicitly. `require` is reserved for the direct one-literal form. |
| CommonJS `module.exports` and ordinary lexically bound business values named `module` | Keep their distinct meanings across functions, default parameters, classes, blocks, catches and `var` scopes. Other global CommonJS-module capabilities fail. |
| Node `module`, `vm`, `repl`, worker/cluster loaders, direct code generation or reflective constructor access | Unsupported in production; a future legitimate use needs a reviewed bounded analysis contract. |
| Unknown bare packages, package aliases, URLs, absolute paths, invalid characters or unresolved relative targets | Fail rather than silently escaping repository ownership. Node built-ins and Electron's `electron`/`original-fs` remain explicit external runtime capabilities. |

Node loader roots are followed through lexical aliases, local function arguments and returns.
Their export, mutable-member storage, container storage and opaque-call escape are rejected.
DOM `window`/`self` remains a valid injected UI/event target for the existing feature host;
literal or computed loader-member access on that target is still checked. The separate Renderer
registry, global-capability policy, Preload contract and sandbox configuration continue to apply.
This is a source dependency contract, not a JavaScript security sandbox or a proof about arbitrary
runtime effects performed by external/native dependencies.

The parser bounds each source and alias fixed point, reports parse/analysis failures, and returns
immutable cached facts. Negative fixtures exercise syntax decoys, escaped specifiers, CJS/ESM
edges, aliases, ambiguous targets, default-parameter and class-static scope, global-root escape,
missing targets and the actual YAML rejection of a private entrypoint. The dependency manifest
keeps zero exceptions and no budget changes. No application dependency, production file or
GitHub required context is added by this development-only gate.

## Platform public operations

Cross-domain private-file consumers now import the existing public `private-file.js` owner.
It exports the exact existing Windows protect/tighten/verify and atomic-write/directory-sync
functions by name. Their identities, arguments, injected filesystem/ACL effects and defaults
are unchanged; it does not copy their implementations or publish the private helper files.
Eighteen consumers retire 25 private storage edges. The public network-environment service
likewise exposes the original `PublicEgressProbe` class for the existing network-status monitor,
retiring one more private edge without changing when probes run.

The module map gains no public entrypoint or allowed direction for this change. Direct imports
of the Windows, atomic-file and egress leaves still fail the public-entrypoint contract.
Identity tests and the actual production graph check these boundaries. The exact legacy list
and hard cap fall from 87 to 61; all 26 Platform violations retire. Main's 20 direct / 35 effective /
170 transitive dependencies, module count and fan budgets remained unchanged at that checkpoint.
That receipt closed the Platform subset; later domain and language gates are recorded separately.

## Shared data contracts

The existing architecture domain checker already distinguishes `profile-core` and `resource-core`
from their runtime owners. The module map now makes the same distinction: `desktop-profile-core`
owns `profiles/schema/**`, and `desktop-resource-core` owns `resources/schema/**`. The runtime
owners retain their other existing subdirectories and switching/card-board paths. A new path
outside these declared subdirectories fails ownership coverage instead of inheriting a broad owner.

Three existing files are explicit file-level data APIs: `school-profile-schema.js`,
`campus-resource-contract.js` and `resource-activity-contract.js`. Their current exports validate,
normalize or construct data and display documents; they do not open stores, select workspaces,
start sessions or publish routing effects. No implementation, import, export, persisted schema or
function identity changes. This is a file-level contract, not a symbol allowlist. The activity
contract remains available to the resource runtime consumers that already used it.

Only actual consumer owners gain directions to these narrow core owners. Profile core can depend
on resource core, and resource core can depend on Routing for the existing pure route/host policy.
Neither gains access to profile or resource runtime effects; Persistence still cannot import the
public resource runtime. Future private files under either schema directory remain private.
Contract tests reject those directions and private siblings, and removing each public declaration
reveals its actual consumers. At this slice the private Routing host-safety edge remained in the
exact debt list; the Routing change below retires it.

This retires 21 existing schema exceptions, reducing the hard cap and inventory from 61 to 40.
The tracked production-path count and JavaScript graph are unchanged; the map has 26 owners and
56 explicit entrypoints at that checkpoint. Main and fan budgets remained unchanged. The remaining
exceptions and language boundaries at that stage are closed by the later source contracts above.

## Routing policy operations

The existing public `campus-route.js` now owns the unchanged bounded domain normalization that
settings and PAC generation share. The private PAC generator imports and re-exports that same
function and default-domain array; it does not retain a second implementation. The public route
module also exposes the original `isIsolatedNetworkHost` and `isUnsafeBrowserTargetUrl` functions
by name. Host classification, target rejection, fallback domains and route selection are unchanged.

The existing `domain-route-policy.js` exposes the original `normalizeRoutingRules`,
`normalizeRuleHost` and `normalizeRoutingTarget` operations for Browser, Integrations and IPC.
Rule-file reads/writes and directory synchronization are not added to its exports. Consumers use
the same function identities through these two public policy owners; the workspace validator
retains its lazy dependency loading. The map adds no entrypoint or allowed direction, and direct
imports of the host-safety, rule-store or PAC-generator implementation files still fail.

Identity, normalization, PAC/resolver agreement and actual-graph boundary tests cover this
change. Its nine exact private edges retire, reducing the inventory and cap from 40 to 31. No
route precedence, safety rule, persisted document, system-network setting or Main budget changes.

## Resource data and Card Board construction

The resource projection module contains data-only merge, selection, conflict and activity-alias
operations. It moves unchanged from `resources/runtime/campus-resources.js` to the explicit
`desktop-resource-core` entrypoint `resources/schema/campus-resource-projection.js`; its owning
unit suite moves with it, preserving all assertions. Profiles and resource runtimes now consume
that data API. Browser imports the existing normalizers directly from `campus-resource-contract.js`,
without a redundant runtime re-export. No schema, resource identity, visibility limit or persisted
document changes. Profiles still cannot import the resource runtime owner.

The existing public Card Board runtime explicitly re-exports the original `CardBoardStore`
constructor for App composition. Store implementation, injected filesystem/ACL behavior and
atomic-write policy stay private and unchanged. The App no longer imports the private store
file; identity and negative-boundary tests cover that contract.

These three exceptions retire, reducing the exact inventory and cap from 31 to 28. The move adds
no production file, and only the named pure projection becomes a new file-level public entrypoint.
The map now has 26 owners and 57 entrypoints; no runtime direction or Main budget is expanded.

## Persistence contracts and startup composition

Persistence has three additional explicit file-level contracts: the canonical opaque-key layout
builder, persisted document validators, and verified runtime authority loader. Profiles already
consume these exact interfaces for workspace provisioning, activation and candidate verification.
Declaring them does not change their exported helpers or allow a new dependency direction.
Authority loading still applies its existing bounded reads, no-follow/owner-only checks and
complete Profile/Account/Workspace binding validation. This is file-level visibility of existing
exports, not a symbol allowlist or a credential-storage bypass.

App startup now imports the original storage-path, pre-ready selection, startup runtime, relaunch
and fixture-marker operations through `desktop-persistence-runtime.js`. IPC imports the original
`applySettingsPatch` from that same public owner. Each is a named identity-preserving export;
arguments, injected effects, startup sequencing and defaults are unchanged. The public owner's
fan-out is 12, within the unchanged cap of 14, and the complete dependency graph has no cycle.

Direct imports of private credentials, migration journals, pre-ready selection, startup
implementation and settings-update leaves still fail. Tests cover those negative boundaries,
public declaration removal, the six original operation identities, and all actual Persistence
edges. Fourteen exact exceptions retire, reducing the inventory and cap from 28 to 14. Main
composition still has 16 members and 20 direct / 35 effective dependencies. No persisted schema,
credential scope, migration acceptance, permission or runtime algorithm changes.

## Profile lifecycle operations

The existing onboarding suite and Main profile-switch composition become explicit file-level
lifecycle entrypoints. They already own the complete bounded onboarding construction and
switch/recovery sequencing; journals, materializers, registry implementation and active-context
storage remain private. No new module or generic index is introduced.

App startup obtains the original provisioning class from the onboarding suite, the candidate
directory from the public profile controller, and the packaged registry from the public profile
runtime. IPC obtains the original deletion class from the controller. App switch composition
obtains the original lease, startup guard and development fixture-marker functions from the
switch composition entrypoint. These seven named exports retain their original identities;
existing factories, injected effects, callback arguments and lifecycle ordering are unchanged.

The public controller has seven direct module dependencies and switch composition has five;
the whole graph remains acyclic within existing fan and Main budgets. Entry removal, private
sibling rejection, operation identity and actual-graph tests cover the boundary. Nine exact
exceptions retire, reducing the inventory and cap from 14 to 5. This does not promote Custom
Profiles to reviewed support or change provisioning, deletion, recovery or credential policy.

## Integration request and context operations

IPC consumes the existing Integration Center public runtime for its original adapter/action
constants, routing-mode validator, runtime-context constructor and network-guide snapshot.
The runtime exports those five exact existing values by name; no export schema, confirmation
handle, clipboard/file effect, credential reference or integration authority changes. The private
schema and context files remain private, and there is no new public path or dependency direction.
Identity and actual-graph negative tests retire the two Integration exceptions, reducing the
inventory and cap from 5 to 3. The complete dependency graph stays acyclic.

## Browser resource editing

`browser/resources/campus-resource-store.js` is the explicit file-level Browser resource-editing
entrypoint. IPC already consumes all five of its exported operations: canonicalize a resource
URL, insert/update, delete, hide a reviewed resource, and reorder local resources. This declares
that existing bounded API without routing it through a session manager, which would create a
dependency cycle. No source implementation, export, call, persistent value or permission changes.
Private session, credential-vault and certificate-store files remain private. Entry removal and
sibling-negative tests retire the sole Browser exception, reducing inventory and cap from 3 to 2.

## Diagnostic enumeration service

The Diagnostics public telemetry entrypoint exports only the existing `AppConnectionEnumerator`
class. Its sole production consumer, Connection telemetry, already uses that class. Command,
parser, naming and limit helpers stay private in the same file; no generic command execution
helper becomes a public module operation. The class, injected runner, platform selection,
bounded output, timeouts, filtering and process-name caching keep their original implementation.

The previous parser/name test samples now run through the public `list()` method with injected
command output, preserving exact port/PID filtering, count, invalid-JSON and friendly-name
expectations. An export-surface negative test requires the class-only API. No file, dependency,
runtime import or Main budget is added. Entry removal and private-log rejection retire the single
Diagnostics exception, reducing inventory and cap from 2 to 1.

## App and IPC registration

Card Board's trusted registration belongs to the existing IPC feature owner. Main creates its
three-channel registrar through the public Control IPC suite and injects that function into App
composition. The same `assertTrustedIpcSender` still checks the exact Control and Campus Workspace
renderer files before any handler runs. The registrar captures a copy of that file authority and
accepts only `get-card-board-layout`, `commit-card-board-layout` and `reset-card-board-layout`.
It adds no Preload method, generic Renderer bridge or App-to-IPC dependency direction.

App requires the injected registrar and retains resource authority, store construction and
transaction composition. It no longer imports the private IPC guard or implements registration.
Tests cover both trusted windows, remote/wrong-file/missing senders, handler non-invocation after
rejection, unexpected channels, captured authority and missing registration injection. Layout
revision and request validation remain in the existing IPC handlers.

The final static-JS exception retires. Both the exact exception list and its hard cap are zero;
every currently resolved production edge is allowed and uses a public target entrypoint. The
negative graph still rejects App importing either the public Control suite or the private guard,
and a nonempty grandfathered exception list is invalid. Main retains 660 lines, 20 direct / 35
effective / 169 transitive dependencies at that source checkpoint with no raised budget. The
JavaScript AST and Rust source contracts now supply the mandatory two-language dependency mode.

## Main zero-exception contract

Main direct imports have a separate zero-private/undeclared-exception rule. The architecture
checker reports each Main violation even if the exact edge is added to a matching legacy
manifest. This per-root contract retired eight Main exceptions and reduced the global static-JS
debt and hard cap from 98 to 90. Main then had 662 lines and 20 direct / 35 effective / 170
transitive dependencies.

The eight consumed service/adapter files are declared as file-level public entrypoints based on
their actual API/lifecycle contracts, documented in the [Main boundary](desktop-main-composition-boundary.md).
This adds no runtime export, permission, dependency or generic barrel. It does not enforce a
symbol allowlist: other already-exported helpers in those files remain part of the file-level
interface. Consumers still need an allowed direction. Registry, health, credential, startup,
private-file and other implementation siblings remain private; negative tests cover these and
declaration removal for each reviewed entrypoint.

## Corrected ownership gaps

The previous map left 26 runtime source/entry paths unowned. Schema 2 assigns the IPC suite to
`desktop-ipc`, application assets to `desktop-assets`, root CLI helpers to `desktop-cli`, shipped
ProxyCommand/Gateway probes to `engine-helpers`, and the non-shipped synthetic auth fixture to
`engine-test-support`. Shared Rust protocol/configuration roots have explicit paths; the existing
`independent/src/lib.rs` public entrypoint now lies inside its owner. The default library exports
`tunnel` unconditionally. Its `SessionContext` is used by `config::TunnelBootstrap`, so
`engine-protocol` owns both modules and retains the secret scan. The five opt-in modules and CLI
targets in [ADR-0034](../adr/0034-compatibility-laboratory-feature-boundary.md) remain with
`compatibility-lab`.

`desktop-integrations` owns the packaged `network-integration.md` resource and the runtime that
reads it. The package verifier checks the shipped file. Coverage includes this exact path without
classifying ordinary documentation as runtime input.

The Android preview introduced a separate application and native adapter after this original
scope was fixed. Its 48 main/source/guide paths were previously omitted, so an unowned Android
source file could pass coverage. The fixed scope now includes those paths. `android-app` owns
the Java application, manifest, resources and packaged guide; its public entrypoints are the
manifest, Activity and VPN service. `android-engine` owns the Rust adapter and its process
entrypoint, with declared dependencies on the existing production Engine and protocol owners.
The app depends on that adapter and the reviewed Desktop asset authority, not a new campus
catalog. With this correction the reviewed inventory has 375 paths, 24 modules and 53 entrypoints.

Both Android owners require the existing `android-emulator` check from the
[Android workflow](../../.github/workflows/android.yml), plus the secret scan; the native owner
also requires the Engine check. This adds the real context to the checker's closed vocabulary,
not a new GitHub job or a change to the seven required main contexts. Android host/device test
directories and ordinary README files remain outside fixed production coverage. As with
`independent/src/`, co-located Rust test modules remain in the source-directory inventory.
Missing Android owners, guide coverage, overlapping paths and missing/foreign entrypoints are
rejected by contract fixtures. This is ownership coverage, not Java/Rust import enforcement,
physical-phone acceptance. That coverage correction alone did not change the static-JS exception cap.

These labels do not activate a protocol provider, alter Cargo feature selection, or prove that a
test-support/compatibility module is unreachable from production. Those require the separate Rust
visibility, feature and package gates.

The Electron composition root is now the exact-path `desktop-main` owner. Reusable
`desktop/lib/app/**` modules remain under `desktop-app`; only the root's inventory names IPC and
diagnostics as allowed dependencies. This prevents the map from treating every App module as a
composition root. It does not make private IPC implementation files public or switch full
dependency enforcement on.

## Scope and independent acceptance

`dependencyEnforcement: javascript-and-rust-source-edges` is the sole accepted schema value.
The path-coverage checker validates referenced module IDs, while the JavaScript and Rust gates
reject resolved source violations. The legacy list and exception cap are zero. The historical Browser route-command change retired
one private rule-store edge through the Session entrypoint, reducing the cap from 90 to 89.
Moving two Persistence consumers off a private profile schema reduced it to 87; the Platform
public-operation change above retires another 26 without adding a public path or allowed direction.
The narrow shared-data owners retire a further 21 without opening runtime access.
The public Routing policy operations retire nine more while keeping effectful leaves private.
Resource data ownership and Card Board construction retire three more without allowing Profiles
to access resource runtime effects.
Persistence contracts and startup composition retire fourteen more while retaining private
credential, journal and implementation boundaries.
Profile lifecycle entrypoints retire nine more without publishing registry, materializer or
active-context storage implementation files.
The existing Integration Center entrypoint retires two private schema/context imports.
The bounded Browser resource-editing entrypoint retires its sole remaining private edge.
The class-only diagnostic enumeration service retires one further private edge.
IPC-owned Card Board registration retires the final App exception; no grandfathered edges remain.
The JavaScript AST gate now rejects computed `require()`/`import()` targets and unsupported
loader aliases; it does not infer permission from an unresolvable expression. The Rust source
contract now enforces visibility, aliases, reexport routes, conditional modules and embedded-asset
dependencies through the same YAML policy. Accepted metadata describes this mandatory source
contract; it does not create native/release evidence. Renderer feature checks retain their policy.
The Main zero-exception subset is enforced independently; whole M3 semantic acceptance is a
separate receipt, not inferred from this map. M4's process-composition outcome is closed;
the Rust source graph does not claim compiler type inference, arbitrary macro expansion or
universal runtime dependency proof. Those limits are not treated as completed whole-wave acceptance.

`requiredChecks` records module review requirements; this checker accepts only its closed reviewed
vocabulary of existing GitHub contexts and local acceptance aliases, rejecting typos and invented
names. Adding a new name requires an explicit checker/policy review. It does
not edit GitHub Rulesets or prove the named remote checks ran. A green local coverage check is not
cross-platform packaging or real-school evidence.

## Dependency and rollback

The parser was initially declared as a development dependency using the existing
`js-yaml@4.3.2` lock entry; that introduction did not upgrade the package version or transitive
graph. The current Desktop manifest and lockfile use `js-yaml@4.3.3`. The package metadata declares
MIT licensing. Node's standard library has no YAML parser; using the locked parser avoids a
partial hand-written YAML interpreter. It is used only by build/governance scripts and does
not become an application runtime dependency.

Rollback the schema/checker/map changes together. There is no user-data migration, runtime logic
change, system-network mutation or installed application replacement. The former textual inventory
checker cannot read schema 2 as equivalent proof of coverage.

The 2026-09-12 candidate and its local test counts are historical evidence, not current acceptance.
The closed required-check vocabulary rejects misspelled names such as `desktpo`, but does not prove
that any named command ran. Current-tree coverage and cross-platform package gates must be rerun.
