use crate::model::{Condition, External, ExternalBinding, Facts, Graph, Root};
use std::collections::{BTreeMap, BTreeSet};

fn fixture(entries: &[(&str, &str)]) -> Facts {
    fixture_with_bindings(entries, &[])
}

fn fixture_with_bindings(entries: &[(&str, &str)], bindings: &[(&str, ExternalBinding)]) -> Facts {
    let mut sources: BTreeMap<String, String> = entries
        .iter()
        .map(|(path, source)| (path.to_string(), source.to_string()))
        .collect();
    sources
        .entry("android/native/src/main.rs".into())
        .or_insert("fn main() {}".into());
    let mut externals: BTreeMap<_, _> = ["std", "core", "alloc", "serde", "serde_json", "tokio"]
        .into_iter()
        .map(|name| {
            (
                name.into(),
                ExternalBinding::ordinary(External::Package(name.into())),
            )
        })
        .collect();
    externals.extend(
        bindings
            .iter()
            .map(|(name, binding)| (name.to_string(), binding.clone())),
    );
    let roots = vec![
        Root {
            path: "independent/src/lib.rs".into(),
            condition: Condition::always(),
            externals: externals.clone(),
        },
        Root {
            path: "android/native/src/main.rs".into(),
            condition: Condition::always(),
            externals,
        },
    ];
    let mut graph = Graph {
        tracked: sources.keys().cloned().collect(),
        sources,
        roots,
        modules: Vec::new(),
        diagnostics: Vec::new(),
        registered: BTreeSet::new(),
    };
    crate::graph::collect(&mut graph);
    crate::walk::analyze(graph)
}

fn clean(facts: &Facts) {
    assert!(facts.diagnostics.is_empty(), "{:?}", facts.diagnostics);
}

#[test]
fn external_type_value_and_macro_reexports_preserve_local_hops() {
    let facts = fixture(&[
        ("independent/src/lib.rs", "pub mod watch; pub mod engine;"),
        (
            "independent/src/watch.rs",
            "pub use std::sync::Arc; pub use std::mem::drop as drop_value; pub use std::assert as assert_true;",
        ),
        (
            "independent/src/engine/mod.rs",
            "pub fn f(value: crate::watch::Arc<u8>) { crate::watch::assert_true!(true); crate::watch::drop_value(value); }",
        ),
    ]);
    clean(&facts);
    for namespace in ["type", "value", "macro"] {
        assert!(facts.references.iter().any(|r| {
            r.from == "independent/src/engine/mod.rs"
                && r.namespace == namespace
                && r.external_path.is_some()
                && r.definition_file.is_none()
                && r.hops
                    .iter()
                    .any(|hop| hop.file == "independent/src/watch.rs")
        }));
    }
}

#[test]
fn local_definitions_keep_explicit_endpoint_and_reexport_trace() {
    let facts = fixture(&[
        (
            "independent/src/lib.rs",
            "mod leaf; pub mod facade { pub use crate::leaf::Thing; } pub fn run(_: facade::Thing) {}",
        ),
        ("independent/src/leaf.rs", "pub struct Thing;"),
    ]);
    clean(&facts);
    let reference = facts
        .references
        .iter()
        .find(|r| r.path == "facade::Thing" && r.namespace == "type")
        .unwrap();
    assert_eq!(
        reference.definition_file.as_deref(),
        Some("independent/src/leaf.rs")
    );
    assert!(reference.external_path.is_none());
    assert!(reference.hops.iter().any(|hop| hop.kind == "reexport"));
}

#[test]
fn external_derive_and_attribute_macros_keep_local_reexport_traces() {
    let facts = fixture(&[
        ("independent/src/lib.rs", "pub mod lab; pub mod app;"),
        (
            "independent/src/lab.rs",
            "pub use serde::Serialize; pub use tokio::main as entry;",
        ),
        (
            "independent/src/app.rs",
            "#[derive(crate::lab::Serialize)] pub struct Model; #[crate::lab::entry] async fn main() {}",
        ),
    ]);
    clean(&facts);
    for kind in ["derive", "attribute"] {
        assert!(
            facts
                .references
                .iter()
                .any(|r| r.from == "independent/src/app.rs"
                    && r.kind == kind
                    && r.external_path.is_some()
                    && r.hops.iter().any(|h| h.file == "independent/src/lab.rs"))
        );
    }
}

#[test]
fn conditional_attribute_effects_do_not_retire_ordinary_member_types() {
    let facts = fixture(&[
        ("independent/src/lib.rs", "pub mod lab; pub mod app;"),
        (
            "independent/src/lab.rs",
            "pub use serde::Serialize; pub struct Item; pub fn default_value() -> Item { Item }",
        ),
        (
            "independent/src/app.rs",
            "#[cfg_attr(test, derive(crate::lab::Serialize))] pub struct Model { #[cfg_attr(test, serde(default = \"crate::lab::default_value\"))] pub item: crate::lab::Item }",
        ),
    ]);
    clean(&facts);
    assert!(
        facts
            .references
            .iter()
            .filter(|r| ["derive", "serde-callback"].contains(&r.kind.as_str()))
            .all(|r| r.test_only)
    );
    assert!(
        facts
            .references
            .iter()
            .any(|r| r.path == "crate::lab::Item" && !r.test_only)
    );
}

#[test]
fn any_test_windows_effect_is_still_production_possible() {
    let facts = fixture(&[
        (
            "independent/src/lib.rs",
            "pub mod lab; #[cfg_attr(any(test, windows), derive(lab::Serialize))] pub struct A;",
        ),
        ("independent/src/lab.rs", "pub use serde::Serialize;"),
    ]);
    clean(&facts);
    assert!(
        facts
            .references
            .iter()
            .any(|r| r.kind == "derive" && !r.test_only)
    );
}

#[test]
fn cfg_test_modules_are_parsed_but_references_are_marked_test_only() {
    let facts = fixture(&[
        (
            "independent/src/lib.rs",
            "pub mod lab; #[cfg(test)] mod tests { fn f(_: crate::lab::Item) {} }",
        ),
        ("independent/src/lab.rs", "pub struct Item;"),
    ]);
    clean(&facts);
    assert!(
        facts
            .references
            .iter()
            .filter(|r| r.path == "crate::lab::Item")
            .all(|r| r.test_only)
    );
}

#[test]
fn tokio_test_attribute_is_test_only_even_without_test_module() {
    let facts = fixture(&[
        (
            "independent/src/lib.rs",
            "pub mod lab; #[tokio::test] async fn test_it() { crate::lab::call(); }",
        ),
        ("independent/src/lab.rs", "pub fn call() {}"),
    ]);
    clean(&facts);
    assert!(
        facts
            .references
            .iter()
            .filter(|r| r.path == "crate::lab::call")
            .all(|r| r.test_only)
    );
}

#[test]
fn generics_and_patterns_shadow_values_without_hiding_explicit_type_paths() {
    let facts = fixture(&[
        (
            "independent/src/lib.rs",
            "pub mod lab; use lab::Item; pub fn f<Item>(value: Item) { let (Item, x) = (value, 1); drop(Item); if let Some(y) = Some(x) { drop(y); } } pub fn g(_: lab::Item) {}",
        ),
        ("independent/src/lab.rs", "pub struct Item;"),
    ]);
    clean(&facts);
    assert!(facts.references.iter().any(|r| r.path == "lab::Item"));
}

#[test]
fn imported_macro_alias_is_not_mistaken_for_a_builtin_by_its_short_name() {
    let facts = fixture(&[
        (
            "independent/src/lib.rs",
            "use serde_json::json as assert; fn f() { assert!({\"value\": crate::lab::value()}); } pub mod lab;",
        ),
        ("independent/src/lab.rs", "pub fn value() -> u8 { 1 }"),
    ]);
    clean(&facts);
    assert!(
        facts
            .references
            .iter()
            .any(|r| r.path == "crate::lab::value")
    );
    assert!(facts.statistics.macros.contains_key("serde_json::json"));
}

#[test]
fn macro_expression_arguments_are_walked() {
    let facts = fixture(&[
        (
            "independent/src/lib.rs",
            "pub mod lab; fn f() { assert!(crate::lab::check()); let _x = vec![crate::lab::value(); 2]; let _y = matches!(crate::lab::value(), x if x > 0); }",
        ),
        (
            "independent/src/lab.rs",
            "pub fn check() -> bool { true } pub fn value() -> u8 { 1 }",
        ),
    ]);
    clean(&facts);
    assert!(
        facts
            .references
            .iter()
            .any(|r| r.path == "crate::lab::check")
    );
    assert!(
        facts
            .references
            .iter()
            .any(|r| r.path == "crate::lab::value")
    );
}

#[test]
fn tokio_select_binds_only_the_handler_pattern() {
    let facts = fixture(&[
        (
            "independent/src/lib.rs",
            "pub mod lab; async fn f() { tokio::select! { biased; Some(x) = crate::lab::next(), if true => { drop(x); }, else => {} } }",
        ),
        (
            "independent/src/lab.rs",
            "pub async fn next() -> Option<u8> { None }",
        ),
    ]);
    clean(&facts);
    assert!(
        facts
            .references
            .iter()
            .any(|r| r.path == "crate::lab::next")
    );
}

#[test]
fn path_modules_and_inline_modules_keep_distinct_namespaces() {
    let facts = fixture(&[
        (
            "independent/src/lib.rs",
            "#[path = \"nested/leaf.rs\"] mod leaf; mod inline { pub fn f(_: crate::leaf::Item) {} }",
        ),
        ("independent/src/nested/leaf.rs", "pub struct Item;"),
    ]);
    clean(&facts);
    assert!(facts.modules.iter().any(|m| m.namespace == ["inline"]));
    assert!(
        facts
            .references
            .iter()
            .any(|r| r.definition_file.as_deref() == Some("independent/src/nested/leaf.rs"))
    );
}

#[test]
fn private_module_visibility_cannot_be_crossed_from_a_sibling() {
    let facts = fixture(&[(
        "independent/src/lib.rs",
        "mod one { mod private { pub struct Item; } } mod two { fn f(_: crate::one::private::Item) {} }",
    )]);
    assert!(
        facts
            .diagnostics
            .iter()
            .any(|e| e.message.contains("inaccessible"))
    );
}

#[test]
fn pub_in_visibility_accepts_descendants_but_not_other_modules() {
    let facts = fixture(&[(
        "independent/src/lib.rs",
        "mod one { pub(in crate::one) struct Item; mod child { fn f(_: super::Item) {} } } mod two { fn f(_: crate::one::Item) {} }",
    )]);
    assert!(
        facts
            .diagnostics
            .iter()
            .any(|e| e.message.contains("inaccessible"))
    );
    assert!(facts.references.iter().any(|r| r.path == "super::Item"));
}

#[test]
fn local_glob_reexports_preserve_facade_hops() {
    let facts = fixture(&[
        (
            "independent/src/lib.rs",
            "pub mod lab; mod facade { pub use crate::lab::*; } fn f(_: facade::Item) {}",
        ),
        ("independent/src/lab.rs", "pub struct Item;"),
    ]);
    clean(&facts);
    assert!(
        facts
            .references
            .iter()
            .any(|r| r.path == "facade::Item" && r.hops.iter().any(|h| h.kind == "reexport"))
    );
}

#[test]
fn unknown_macro_and_attribute_grammar_fail() {
    for source in [
        "fn f() { unknown!(); }",
        "#[unknown] struct A;",
        "#[derive(Unknown)] struct A;",
        "macro_rules! hidden { () => {} }",
        "use std::unknown as a; fn f() { a!(); }",
    ] {
        let facts = fixture(&[("independent/src/lib.rs", source)]);
        assert!(!facts.diagnostics.is_empty(), "{source}");
    }
}

#[test]
fn unknown_cfg_and_conditional_module_paths_fail() {
    for source in [
        "#[cfg(custom_flag)] fn f() {}",
        "#[cfg(target_new = \"x\")] fn f() {}",
        "#[cfg_attr(windows, path = \"win.rs\")] mod platform;",
    ] {
        let facts = fixture(&[("independent/src/lib.rs", source)]);
        assert!(!facts.diagnostics.is_empty(), "{source}");
    }
}

#[test]
fn untracked_or_orphan_module_inputs_fail() {
    let missing = fixture(&[("independent/src/lib.rs", "mod missing;")]);
    assert!(!missing.diagnostics.is_empty());
    let orphan = fixture(&[
        ("independent/src/lib.rs", ""),
        ("independent/src/orphan.rs", "pub struct A;"),
    ]);
    assert!(
        orphan
            .diagnostics
            .iter()
            .any(|e| e.message.contains("not owned"))
    );
}

#[test]
fn cyclic_aliases_fail_instead_of_empty_success() {
    let facts = fixture(&[(
        "independent/src/lib.rs",
        "use A as B; use B as A; fn f(_: A) {}",
    )]);
    assert!(!facts.diagnostics.is_empty());
}

#[test]
fn qualified_associated_paths_keep_the_owning_type_and_trait() {
    let facts = fixture(&[
        (
            "independent/src/lib.rs",
            "pub mod lab; fn f() { let _x = <crate::lab::Item>::new(); let _y = <[u8; 4]>::try_from(&[]); }",
        ),
        (
            "independent/src/lab.rs",
            "pub struct Item; impl Item { pub fn new() -> Self { Self } }",
        ),
    ]);
    clean(&facts);
    assert!(
        facts
            .references
            .iter()
            .any(|r| r.path == "crate::lab::Item")
    );
}

#[test]
fn block_local_use_aliases_resolve_lexically() {
    let facts = fixture(&[
        (
            "independent/src/lib.rs",
            "pub mod lab; fn f() { use crate::lab::Item as A; use A as B; let _x: B; }",
        ),
        ("independent/src/lab.rs", "pub struct Item;"),
    ]);
    clean(&facts);
    assert!(
        facts.references.iter().any(
            |r| r.path == "B" && r.definition_file.as_deref() == Some("independent/src/lab.rs")
        )
    );
}

#[test]
fn extern_crate_aliases_keep_the_canonical_external_macro_identity() {
    let facts = fixture(&[(
        "independent/src/lib.rs",
        "extern crate serde_json as data; fn f() { let _x = data::json!({\"v\": 1}); }",
    )]);
    clean(&facts);
    assert!(facts.statistics.macros.contains_key("serde_json::json"));
}

#[test]
fn namespace_hops_name_the_entered_module_file() {
    let facts = fixture(&[
        (
            "independent/src/lib.rs",
            "pub mod engine; pub fn f(_: engine::Item) {}",
        ),
        ("independent/src/engine/mod.rs", "pub struct Item;"),
    ]);
    clean(&facts);
    assert!(
        facts
            .references
            .iter()
            .filter(|r| r.path == "engine::Item")
            .all(|r| r
                .hops
                .iter()
                .any(|h| h.kind == "namespace" && h.file == "independent/src/engine/mod.rs"))
    );
}

#[test]
fn not_test_and_feature_predicates_remain_in_production() {
    let facts = fixture(&[
        (
            "independent/src/lib.rs",
            "pub mod lab; #[cfg(all(not(test), feature=\"demo\"))] fn f(_: lab::Item) {}",
        ),
        ("independent/src/lab.rs", "pub struct Item;"),
    ]);
    clean(&facts);
    assert!(
        facts
            .references
            .iter()
            .filter(|r| r.path == "lab::Item")
            .all(|r| !r.test_only)
    );
}

#[test]
fn unknown_attributes_on_generic_parameters_are_not_ignored() {
    let facts = fixture(&[("independent/src/lib.rs", "fn f<#[unknown] T>(_: T) {}")]);
    assert!(!facts.diagnostics.is_empty());
}

#[test]
fn same_named_function_does_not_shadow_macro_namespace() {
    let facts = fixture(&[(
        "independent/src/lib.rs",
        "fn assert() {} fn f() { assert(); assert!(true); }",
    )]);
    clean(&facts);
    assert!(facts.statistics.macros.contains_key("std::assert"));
}

#[test]
fn external_globs_fail_without_an_export_inventory() {
    let facts = fixture(&[(
        "independent/src/lib.rs",
        "use std::collections::*; fn f() {}",
    )]);
    assert!(!facts.diagnostics.is_empty());
}

#[test]
fn computed_or_untracked_include_inputs_fail() {
    for source in [
        "fn f() { let _x = include_str!(concat!(\"a\", \"b\")); }",
        "const X: &str = include_str!(\"missing.txt\");",
        "#[doc = include_str!(\"../../Cargo.toml\")] pub struct Item;",
    ] {
        let facts = fixture(&[("independent/src/lib.rs", source)]);
        assert!(!facts.diagnostics.is_empty(), "{source}");
    }
}

#[test]
fn malformed_rust_and_ambiguous_file_modules_fail() {
    let broken = fixture(&[("independent/src/lib.rs", "fn broken(")]);
    assert!(!broken.diagnostics.is_empty());
    let ambiguous = fixture(&[
        ("independent/src/lib.rs", "mod leaf;"),
        ("independent/src/leaf.rs", ""),
        ("independent/src/leaf/mod.rs", ""),
    ]);
    assert!(!ambiguous.diagnostics.is_empty());
}

#[test]
fn standard_derive_identity_can_be_explicit_or_imported() {
    let facts = fixture(&[(
        "independent/src/lib.rs",
        "use std::fmt::Debug; #[derive(Debug, std::clone::Clone)] pub struct Item;",
    )]);
    clean(&facts);
}

#[test]
fn conditional_attribute_macros_keep_local_hops_and_their_own_predicate() {
    let facts = fixture(&[
        (
            "independent/src/lib.rs",
            "pub mod lab; #[cfg_attr(test, lab::entry)] async fn run(_: lab::Item) {}",
        ),
        (
            "independent/src/lab.rs",
            "pub use tokio::main as entry; pub struct Item;",
        ),
    ]);
    clean(&facts);
    assert!(facts.references.iter().any(|r| r.kind == "attribute"
        && r.test_only
        && r.hops.iter().any(|h| h.file.ends_with("/lab.rs"))));
    assert!(
        facts
            .references
            .iter()
            .any(|r| r.path == "lab::Item" && !r.test_only)
    );
}

#[test]
fn conditional_cargo_branches_are_not_pruned_by_the_host() {
    let facts = fixture(&[
        (
            "independent/src/lib.rs",
            "pub mod lab; #[cfg(windows)] fn win(_: lab::Item) {} #[cfg(unix)] fn unix(_: lab::Item) {}",
        ),
        ("independent/src/lab.rs", "pub struct Item;"),
    ]);
    clean(&facts);
    let references: Vec<_> = facts
        .references
        .iter()
        .filter(|r| r.path == "lab::Item")
        .collect();
    assert_eq!(references.len(), 2);
    assert!(references.iter().all(|r| !r.test_only));
}

fn development(target: External) -> ExternalBinding {
    ExternalBinding {
        target,
        development_only: true,
    }
}

#[test]
fn development_dependencies_require_the_reference_itself_to_be_test_only() {
    let bindings = [("rcgen", development(External::Package("rcgen".into())))];
    let allowed = fixture_with_bindings(
        &[(
            "independent/src/lib.rs",
            "#[cfg(test)] mod tests { extern crate rcgen as certificate; use rcgen::generate_simple_self_signed as generate; fn run() { generate(); certificate::generate_simple_self_signed(); } }",
        )],
        &bindings,
    );
    clean(&allowed);
    assert!(
        allowed
            .references
            .iter()
            .any(|r| r.path == "generate" && r.test_only)
    );
    for source in [
        "fn run() { rcgen::generate_simple_self_signed(); }",
        "fn run(_: rcgen::KeyPair) {}",
        "use rcgen::KeyPair;",
        "extern crate rcgen;",
        "#[cfg(any(test, windows))] fn run() { rcgen::generate_simple_self_signed(); }",
        "#[cfg(test)] extern crate rcgen as certificate; fn run() { certificate::generate_simple_self_signed(); }",
        "#[cfg(test)] use rcgen::KeyPair as Pair; fn run(_: Pair) {}",
    ] {
        let facts = fixture_with_bindings(&[("independent/src/lib.rs", source)], &bindings);
        assert!(
            facts.diagnostics.iter().any(|d| d
                .message
                .contains("development dependency requires a proven test-only predicate")),
            "{source}: {:?}",
            facts.diagnostics
        );
    }
}

#[test]
fn development_reexports_keep_local_hops_and_actual_test_conditions() {
    let facts = fixture_with_bindings(
        &[
            (
                "independent/src/lib.rs",
                "#[cfg(test)] pub mod watch; #[cfg(test)] pub mod engine;",
            ),
            (
                "independent/src/watch.rs",
                "pub use rcgen::KeyPair; pub use rcgen::generate_simple_self_signed as generate;",
            ),
            (
                "independent/src/engine/mod.rs",
                "fn run(_: crate::watch::KeyPair) { crate::watch::generate(); }",
            ),
        ],
        &[("rcgen", development(External::Package("rcgen".into())))],
    );
    clean(&facts);
    for namespace in ["type", "value"] {
        assert!(
            facts
                .references
                .iter()
                .any(|r| r.from.ends_with("engine/mod.rs")
                    && r.namespace == namespace
                    && r.test_only
                    && r.external_path.is_some()
                    && r.hops.iter().any(|h| h.file.ends_with("/watch.rs")))
        );
    }
}

#[test]
fn local_development_library_binding_survives_aliases_and_globs() {
    let bindings = [(
        "helper",
        development(External::Library("android/native/src/main.rs".into())),
    )];
    for use_path in ["helper::Item", "facade::Item", "renamed::Item"] {
        let allowed = format!(
            "#[cfg(test)] pub mod facade {{ pub use ::helper::*; }} #[cfg(test)] extern crate helper as renamed; #[cfg(test)] fn run(_: {use_path}) {{}}"
        );
        let facts = fixture_with_bindings(
            &[
                ("independent/src/lib.rs", &allowed),
                (
                    "android/native/src/main.rs",
                    "pub struct Item; fn main() {}",
                ),
            ],
            &bindings,
        );
        clean(&facts);
        assert!(facts.references.iter().any(|r| r.path == use_path
            && r.test_only
            && r.definition_file.as_deref() == Some("android/native/src/main.rs")));
        let forbidden = allowed.replace("#[cfg(test)] fn run", "fn run");
        let facts = fixture_with_bindings(
            &[
                ("independent/src/lib.rs", &forbidden),
                (
                    "android/native/src/main.rs",
                    "pub struct Item; fn main() {}",
                ),
            ],
            &bindings,
        );
        assert!(
            facts.diagnostics.iter().any(|d| d
                .message
                .contains("development dependency requires a proven test-only predicate")),
            "{use_path}: {:?}",
            facts.diagnostics
        );
    }
}

#[test]
fn development_macro_and_attribute_uses_cannot_grant_their_own_availability() {
    let bindings = [
        ("test_std", development(External::Package("std".into()))),
        ("test_serde", development(External::Package("serde".into()))),
        ("test_tokio", development(External::Package("tokio".into()))),
    ];
    for source in [
        "#[cfg(test)] mod tests { pub use test_std::assert as check; fn run() { check!(true); } }",
        "#[cfg_attr(test, derive(test_serde::Serialize))] struct Item;",
        "#[cfg(test)] #[test_tokio::test] async fn run() {}",
        "#[cfg_attr(test, test_tokio::test)] async fn run() {}",
    ] {
        clean(&fixture_with_bindings(
            &[("independent/src/lib.rs", source)],
            &bindings,
        ));
    }
    for source in [
        "fn run() { test_std::assert!(true); }",
        "#[derive(test_serde::Serialize)] struct Item;",
        "#[test_tokio::test] async fn run() {}",
        "#[cfg_attr(any(test, windows), derive(test_serde::Serialize))] struct Item;",
        "#[cfg_attr(test, derive(test_serde::Serialize))] struct Item { field: test_serde::Value }",
        "#[cfg_attr(test, test_tokio::test)] async fn run(_: test_serde::Value) {}",
    ] {
        let facts = fixture_with_bindings(&[("independent/src/lib.rs", source)], &bindings);
        assert!(
            facts.diagnostics.iter().any(|d| d
                .message
                .contains("development dependency requires a proven test-only predicate")),
            "{source}: {:?}",
            facts.diagnostics
        );
    }
}

#[test]
fn test_only_development_bindings_do_not_hide_unknown_grammar_or_crates() {
    for source in [
        "#[cfg(test)] fn run() { absent::function(); }",
        "#[cfg(test)] fn run() { helper::unknown!(); }",
        "#[cfg(test)] #[helper::unknown] fn run() {}",
    ] {
        let facts = fixture_with_bindings(
            &[("independent/src/lib.rs", source)],
            &[("helper", development(External::Package("helper".into())))],
        );
        assert!(!facts.diagnostics.is_empty(), "{source}");
    }
}

#[test]
fn cargo_development_bindings_preserve_resolved_aliases_and_normal_overlap() {
    use serde_json::json;
    let names = vec![("certificate-helper".into(), "test_certificate".into())];
    let dev = json!({"name":"certificate-helper", "rename":"test-certificate", "kind":"dev", "target":null});
    let bindings = crate::load::dependency_bindings(
        &json!({"dependencies":[dev.clone()]}),
        &names,
        &BTreeMap::new(),
    )
    .unwrap();
    assert!(bindings["test_certificate"].development_only);
    assert_eq!(
        bindings["test_certificate"].target,
        External::Package("certificate_helper".into())
    );
    let mut normal = dev.clone();
    normal["kind"] = serde_json::Value::Null;
    for dependencies in [
        vec![dev.clone(), normal.clone()],
        vec![normal.clone(), dev.clone()],
    ] {
        let bindings = crate::load::dependency_bindings(
            &json!({"dependencies":dependencies}),
            &names,
            &BTreeMap::new(),
        )
        .unwrap();
        assert!(!bindings["test_certificate"].development_only);
    }
    for dependencies in [vec![normal.clone(), normal], vec![dev.clone(), dev]] {
        assert!(
            crate::load::dependency_bindings(
                &json!({"dependencies":dependencies}),
                &names,
                &BTreeMap::new()
            )
            .is_err()
        );
    }
}

#[test]
fn cargo_development_bindings_retain_fail_closed_metadata_boundaries() {
    use serde_json::json;
    let names = vec![("helper".into(), "helper".into())];
    let dependency = json!({"name":"helper", "kind":"dev", "target":null});
    let mut conditional = dependency.clone();
    conditional["target"] = json!("cfg(windows)");
    let mut unsupported = dependency.clone();
    unsupported["kind"] = json!("future-kind");
    let mut unknown_local = dependency.clone();
    unknown_local["path"] = json!("/not-a-reviewed-library");
    for entry in [conditional, unsupported, unknown_local] {
        assert!(
            crate::load::dependency_bindings(
                &json!({"dependencies":[entry]}),
                &names,
                &BTreeMap::new()
            )
            .is_err()
        );
    }
    assert!(
        crate::load::dependency_bindings(
            &json!({"dependencies":[dependency.clone()]}),
            &[],
            &BTreeMap::new()
        )
        .is_err()
    );
    let duplicate_names = vec![names[0].clone(), names[0].clone()];
    assert!(
        crate::load::dependency_bindings(
            &json!({"dependencies":[dependency]}),
            &duplicate_names,
            &BTreeMap::new()
        )
        .is_err()
    );
    let build = crate::load::dependency_bindings(
        &json!({"dependencies":[{"name":"helper", "kind":"build", "target":null}]}),
        &names,
        &BTreeMap::new(),
    )
    .unwrap();
    assert!(!build.contains_key("helper"));
}
