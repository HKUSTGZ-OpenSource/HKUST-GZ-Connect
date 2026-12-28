# Rust source dependency boundaries

- Status: Current mandatory source contract under the accepted M5 module map
- Owner: engine, architecture and repository maintainers
- Last verified: 2026-12-28 (local source analysis and contract fixtures)
- Applies to: `independent/src/**/*.rs`, `android/native/src/**/*.rs`,
  `independent/tooling/module-facts/` and `desktop/scripts/rust-module-analysis.js`

## One policy and two stages

`npm run check:rust-boundaries` runs the Rust `module-facts` example and applies the existing
`moduleImportViolations` function to its resolved source references. The sole owner, direction
and public-entrypoint authority remains `module-map.yml`. The Rust producer does not contain
another owner allowlist or an exception ledger. Unsupported parsing, namespace resolution or
visibility produces diagnostics and a failing exit status. The Node bridge also fails on producer
errors, malformed facts or an incomplete tracked-source inventory.

The only accepted `dependencyEnforcement` value is `javascript-and-rust-source-edges`.
`inventory-only`, disabled/skip values, language-only values and missing/malformed metadata fail
even for an empty edge list. Both `proposed` and `accepted` statuses retain the same enforcement;
status is review metadata, not an execution switch.

The producer uses the already locked `syn` and `proc-macro2` development dependencies. It reads
both fixed Cargo manifests through locked, offline, all-features Cargo metadata. Cargo's resolved
crate names distinguish package names, library names and renamed dependencies. Optional feature
and platform branches are analyzed together; the current build host does not select the graph.
Conditional Cargo dependency tables require a reviewed resolver extension and currently fail.
Normal and development dependencies retain their resolved crate names and availability. A
development-only binding is accepted only when the reference's own syntax predicate proves it
test-only; it never supplies that predicate itself. Aliases, external-crate declarations and local
reexports preserve this availability, including local library and glob traversals. A conditional
target or reexport cannot turn a production-possible use into an admitted development dependency.
The same resolved crate declared in both ordinary and development tables remains ordinary;
conflicting or duplicate bindings fail. Build dependencies do not enter the source namespace.
The CI `engine` job first fetches the two existing lockfiles, then runs the language fixtures and
the offline graph check. Its runner, event policy, permissions, name and time budget are unchanged.

## Source and resolution facts

Only Git-tracked regular Rust files under the two fixed source roots form the source inventory.
Cargo bin/lib targets, ordinary and inline modules and literal `#[path]` modules must account for
every inventoried file. Missing, orphaned, ambiguous, escaping and symlink inputs fail. The Node
entrypoint independently obtains the tracked inventory and checks regular inputs and included
resources. Tooling and integration-test directories are outside the production source inventory.

The schema records module namespaces, crate roots, parents, visibility and conditional predicates.
References carry their source module, type/value/macro namespace, predicate and complete local
namespace/import/reexport/definition trace. They have exactly one terminal: a local definition file
or an external canonical path. A direct external path has no local ownership edge. An external
terminal reached through a local module keeps that module in its trace and in the YAML decision.

For example, `engine` using `crate::watch::Arc` must still produce the forbidden
`engine → compatibility-lab` direction when `watch` reexports `std::sync::Arc`. The same rule
applies to function values, ordinary macros, derives, attributes and Serde callback paths.
The language and bridge fixtures separately cover those cases.

For each actually traversed owner, the bridge chooses the first file belonging to that owner as
the entrypoint. A crate-root traversal alone does not invent a dependency on its owner, but a
protocol definition reached through the public library root uses that root as its entrypoint.
Every local owner on a reexport route remains checked. This preserves explicit façades without
allowing a façade to erase another owner's private implementation dependency.

## Supported grammar and failure behavior

| Source form | Contract |
| --- | --- |
| `crate`, `self`, `super`, external crate aliases, `use` groups, renames and local-module globs | Resolve namespaces and every local hop; ambiguous, cyclic or inaccessible paths fail. External globs require a symbol inventory and currently fail. |
| Generic parameters, local values, patterns, nested blocks and associated paths | Keep lexical bindings separate from module paths. Associated paths retain their owning type/trait; method dispatch is not inferred. |
| `pub`, crate visibility and ancestor restrictions | Record visibility and access origin; both producer and bridge reject invalid access. |
| `cfg`, `cfg_attr` and target-required features | Preserve all branches. Only a predicate proved false with `test=false` may be excluded from production edges. `any(test, windows)` remains production-possible. A conditional derive/callback does not mark ordinary member types test-only. |
| Standard assertion/formatting/vector/match macros and reviewed Tokio/Serde JSON macros | Resolve the canonical macro identity and walk the parsed expression/pattern grammar. Renaming an unknown macro to a familiar name does not grant that grammar. |
| Standard and Serde derives; Tokio entry/test attributes; Serde callback paths | Record resolved macro/callback traces and conditional effects. Unknown derive/attribute expansion or options fail. |
| Literal `include_str!` and `include_bytes!` | Require a tracked, regular repository target and apply its YAML owner/entrypoint policy. Computed include paths fail. |
| `doc = include_str!` | Only tracked Markdown under `independent/tests/contracts/` is classified as documentation. This narrow exemption does not permit arbitrary runtime includes. |
| Unknown macros, item macro definitions, opaque syntax, foreign blocks, conditional module paths or unknown predicates | Fail explicitly until the grammar and its negative fixtures receive review. |

This is a bounded source dependency contract. It does not expand arbitrary procedural macros,
perform compiler type inference, prove a runtime call graph or audit third-party/native dependency
behavior. Rust compilation, Clippy, native packaging and platform tests remain independent gates.

## Existing cross-owner operations

Android and diagnostic helpers enter production Gateway operations through narrow, same-identity
reexports in `independent/src/engine/mod.rs`. The Gateway leaf files remain private in the module
map. This changes import paths, not implementations, TLS policy, credential handling or protocol
behavior. The permitted laboratory-to-production direction supports existing diagnostic consumers;
the production-to-laboratory direction stays forbidden.

The Android adapter embeds the reviewed manifest and the three exact HKUST(GZ) profile JSON files.
Those four files are public entries under `desktop-assets`, and Android's native owner declares
that existing dependency. The rest of the asset tree does not become public.

## Local verification and rollback

From `independent/`, run locked fetches for both manifests, then
`cargo test --locked --offline --no-default-features --example module-facts`. From `desktop/`, run
`npm run check:rust-boundaries` after installing the locked Node dependencies. The standard source
gates and default/compatibility-lab Rust suites remain required on the candidate commit.

Local graph receipts establish source behavior only. They are not remote CI results, a release,
native GUI acceptance, installer checks, Android device evidence or a campus-network canary.
Rollback this producer, bridge, CI step, policy additions and façade imports as a coherent unit;
there is no user-data migration. Historical rejected-candidate evidence remains historical.
