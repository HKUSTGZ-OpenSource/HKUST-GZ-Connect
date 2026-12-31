use crate::attributes::{self, name};
use crate::model::{
    Condition, Graph, Import, MAX_MODULES, Module, ModuleFact, Namespace, Symbol, Target,
    Visibility,
};
use std::collections::BTreeMap;
use std::path::{Component, Path};
use syn::{Item, UseTree};

pub fn normalize(base: &str, value: &str) -> Result<String, String> {
    if value.contains('\\') || Path::new(value).is_absolute() {
        return Err("nonrelative module input".into());
    }
    let mut parts: Vec<String> = Vec::new();
    for part in Path::new(base).join(value).components() {
        match part {
            Component::Normal(part) => parts.push(part.to_str().ok_or("non-UTF8 input")?.into()),
            Component::CurDir => {}
            Component::ParentDir => {
                if parts.pop().is_none() {
                    return Err("module input escapes repository".into());
                }
            }
            _ => return Err("invalid module input".into()),
        }
    }
    Ok(parts.join("/"))
}

fn parent(path: &str) -> String {
    path.rsplit_once('/')
        .map(|(parent, _)| parent.to_string())
        .unwrap_or_default()
}

pub fn visibility(
    graph: &Graph,
    module: usize,
    vis: &syn::Visibility,
) -> Result<Visibility, String> {
    match vis {
        syn::Visibility::Public(_) => Ok(Visibility::public()),
        syn::Visibility::Inherited => Ok(Visibility {
            kind: "restricted".into(),
            scope: Some(module),
        }),
        syn::Visibility::Restricted(restricted) => {
            let parts = attributes::segments(&restricted.path);
            if parts == ["crate"] {
                return Ok(Visibility {
                    kind: "crate".into(),
                    scope: None,
                });
            }
            let mut scope = module;
            if parts == ["self"] {
                return Ok(Visibility {
                    kind: "restricted".into(),
                    scope: Some(scope),
                });
            }
            if parts == ["super"] {
                scope = graph.modules[scope]
                    .fact
                    .parent
                    .ok_or("visibility leaves crate")?;
                return Ok(Visibility {
                    kind: "restricted".into(),
                    scope: Some(scope),
                });
            }
            if parts.first().map(String::as_str) != Some("crate") {
                return Err("unsupported restricted visibility".into());
            }
            let target = &parts[1..];
            loop {
                if graph.modules[scope].fact.namespace == target {
                    return Ok(Visibility {
                        kind: "restricted".into(),
                        scope: Some(scope),
                    });
                }
                scope = graph.modules[scope]
                    .fact
                    .parent
                    .ok_or("visibility scope is not an ancestor")?;
            }
        }
    }
}

pub fn imports(
    tree: &UseTree,
    prefix: Vec<String>,
    vis: Visibility,
    condition: Condition,
    output: &mut Vec<Import>,
) {
    match tree {
        UseTree::Path(path) => {
            let mut prefix = prefix;
            prefix.push(name(&path.ident));
            imports(&path.tree, prefix, vis, condition, output);
        }
        UseTree::Name(item) => {
            let item_name = name(&item.ident);
            let mut path = prefix;
            let alias = if item_name == "self" {
                path.last().cloned().unwrap_or_default()
            } else {
                path.push(item_name.clone());
                item_name
            };
            output.push(Import {
                path,
                name: Some(alias),
                glob: false,
                visibility: vis,
                condition,
            });
        }
        UseTree::Rename(item) => {
            let mut path = prefix;
            if item.ident != "self" {
                path.push(name(&item.ident));
            }
            output.push(Import {
                path,
                name: Some(name(&item.rename)),
                glob: false,
                visibility: vis,
                condition,
            });
        }
        UseTree::Glob(_) => output.push(Import {
            path: prefix,
            name: None,
            glob: true,
            visibility: vis,
            condition,
        }),
        UseTree::Group(group) => {
            for item in &group.items {
                imports(item, prefix.clone(), vis.clone(), condition.clone(), output);
            }
        }
    }
}

pub fn collect(graph: &mut Graph) {
    for root in graph.roots.clone() {
        if let Err(error) = file(
            graph,
            &root.path,
            &root.path,
            Vec::new(),
            None,
            Visibility::public(),
            root.condition,
            Vec::new(),
            0,
        ) {
            graph.error(&root.path, error);
        }
    }
    for path in graph.sources.keys().cloned().collect::<Vec<_>>() {
        if !graph.registered.contains(&path) {
            graph.error(
                &path,
                "tracked Rust source is not owned by a resolved Cargo/module root",
            );
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn file(
    graph: &mut Graph,
    path: &str,
    root: &str,
    namespace: Vec<String>,
    parent_id: Option<usize>,
    visibility: Visibility,
    condition: Condition,
    mut attributes: Vec<syn::Attribute>,
    depth: usize,
) -> Result<usize, String> {
    if depth > 128 {
        return Err("module nesting exceeds bound".into());
    }
    let source = graph
        .sources
        .get(path)
        .ok_or_else(|| format!("module file is not tracked in fixed Rust scope: {path}"))?;
    let parsed = syn::parse_file(source)
        .map_err(|error| format!("Rust syntax cannot be parsed: {error}"))?;
    attributes.extend(parsed.attrs);
    let file_parent = parent(path);
    let directory = if path == root || path.ends_with("/mod.rs") {
        file_parent.clone()
    } else {
        path.strip_suffix(".rs")
            .ok_or("invalid module suffix")?
            .to_string()
    };
    graph.registered.insert(path.into());
    register(
        graph,
        path,
        root,
        namespace,
        parent_id,
        visibility,
        condition,
        attributes,
        parsed.items,
        directory,
        file_parent,
        depth,
    )
}

#[allow(clippy::too_many_arguments)]
fn register(
    graph: &mut Graph,
    path: &str,
    root: &str,
    namespace: Vec<String>,
    parent_id: Option<usize>,
    visibility: Visibility,
    inherited: Condition,
    attributes: Vec<syn::Attribute>,
    items: Vec<Item>,
    directory: String,
    path_directory: String,
    depth: usize,
) -> Result<usize, String> {
    if graph.modules.len() >= MAX_MODULES {
        return Err("module inventory exceeds bound".into());
    }
    let info = attributes::read(&attributes)?;
    let condition = Condition::all([inherited, info.condition]);
    let id = graph.modules.len();
    graph.modules.push(Module {
        fact: ModuleFact {
            id,
            crate_root: root.into(),
            file: path.into(),
            namespace: namespace.clone(),
            parent: parent_id,
            visibility,
            condition: condition.clone(),
        },
        items: items.clone(),
        attributes,
        directory: directory.clone(),
        path_directory: path_directory.clone(),
        symbols: BTreeMap::new(),
        globs: Vec::new(),
    });
    for item in items {
        let result = collect_item(graph, id, &item, depth);
        if let Err(error) = result {
            graph.error(path, error);
        }
    }
    Ok(id)
}

fn definition(
    graph: &mut Graph,
    id: usize,
    ident: &syn::Ident,
    vis: &syn::Visibility,
    attrs: &[syn::Attribute],
    namespaces: Vec<Namespace>,
) -> Result<(), String> {
    let info = attributes::read(attrs)?;
    if info.path.is_some() {
        return Err("path attribute is only supported on a file module".into());
    }
    let module = &graph.modules[id];
    let symbol = Symbol {
        target: Target::Definition(module.fact.file.clone()),
        namespaces,
        visibility: visibility(graph, id, vis)?,
        condition: Condition::all([module.fact.condition.clone(), info.condition]),
        declaring_module: id,
        kind: "definition".into(),
    };
    graph.modules[id]
        .symbols
        .entry(name(ident))
        .or_default()
        .push(symbol);
    Ok(())
}

fn collect_item(graph: &mut Graph, id: usize, item: &Item, depth: usize) -> Result<(), String> {
    match item {
        Item::Mod(item) => {
            let info = attributes::read(&item.attrs)?;
            let vis = visibility(graph, id, &item.vis)?;
            let module = graph.modules[id].clone();
            let mut namespace = module.fact.namespace.clone();
            namespace.push(name(&item.ident));
            let child = if let Some((_, items)) = &item.content {
                if info.path.is_some() {
                    return Err("path attributes on inline modules are unsupported".into());
                }
                let directory = normalize(&module.directory, &name(&item.ident))?;
                register(
                    graph,
                    &module.fact.file,
                    &module.fact.crate_root,
                    namespace,
                    Some(id),
                    vis.clone(),
                    module.fact.condition.clone(),
                    item.attrs.clone(),
                    items.clone(),
                    directory.clone(),
                    directory,
                    depth + 1,
                )?
            } else {
                let target = if let Some(path) = info.path {
                    normalize(&module.path_directory, &path)?
                } else {
                    let a = normalize(&module.directory, &format!("{}.rs", name(&item.ident)))?;
                    let b = normalize(&module.directory, &format!("{}/mod.rs", name(&item.ident)))?;
                    match (
                        graph.sources.contains_key(&a),
                        graph.sources.contains_key(&b),
                    ) {
                        (true, false) => a,
                        (false, true) => b,
                        (true, true) => return Err("ambiguous file module".into()),
                        _ => return Err(format!("module file missing: {a}")),
                    }
                };
                if graph.modules.iter().any(|value| {
                    value.fact.file == target
                        && value.fact.crate_root == module.fact.crate_root
                        && value.fact.parent.is_none()
                }) {
                    return Err("file module recursively includes its crate root".into());
                }
                file(
                    graph,
                    &target,
                    &module.fact.crate_root,
                    namespace,
                    Some(id),
                    vis.clone(),
                    module.fact.condition.clone(),
                    item.attrs.clone(),
                    depth + 1,
                )?
            };
            let symbol = Symbol {
                target: Target::Module(child),
                namespaces: vec![Namespace::Type, Namespace::Value, Namespace::Macro],
                visibility: vis,
                condition: graph.modules[child].fact.condition.clone(),
                declaring_module: child,
                kind: "namespace".into(),
            };
            graph.modules[id]
                .symbols
                .entry(name(&item.ident))
                .or_default()
                .push(symbol);
        }
        Item::Use(item) => {
            let info = attributes::read(&item.attrs)?;
            let vis = visibility(graph, id, &item.vis)?;
            let condition =
                Condition::all([graph.modules[id].fact.condition.clone(), info.condition]);
            let mut entries = Vec::new();
            imports(
                &item.tree,
                if item.leading_colon.is_some() {
                    vec![String::new()]
                } else {
                    Vec::new()
                },
                vis,
                condition,
                &mut entries,
            );
            for entry in entries {
                if entry.glob {
                    graph.modules[id].globs.push(entry);
                    continue;
                }
                let symbol = Symbol {
                    target: Target::Alias(entry.path),
                    namespaces: vec![Namespace::Type, Namespace::Value, Namespace::Macro],
                    visibility: entry.visibility,
                    condition: entry.condition,
                    declaring_module: id,
                    kind: if matches!(item.vis, syn::Visibility::Inherited) {
                        "import".into()
                    } else {
                        "reexport".into()
                    },
                };
                graph.modules[id]
                    .symbols
                    .entry(entry.name.ok_or("import alias missing")?)
                    .or_default()
                    .push(symbol);
            }
        }
        Item::Fn(item) => definition(
            graph,
            id,
            &item.sig.ident,
            &item.vis,
            &item.attrs,
            vec![Namespace::Value],
        )?,
        Item::Struct(item) => definition(
            graph,
            id,
            &item.ident,
            &item.vis,
            &item.attrs,
            vec![Namespace::Type, Namespace::Value],
        )?,
        Item::Enum(item) => definition(
            graph,
            id,
            &item.ident,
            &item.vis,
            &item.attrs,
            vec![Namespace::Type],
        )?,
        Item::Union(item) => definition(
            graph,
            id,
            &item.ident,
            &item.vis,
            &item.attrs,
            vec![Namespace::Type],
        )?,
        Item::Type(item) => definition(
            graph,
            id,
            &item.ident,
            &item.vis,
            &item.attrs,
            vec![Namespace::Type],
        )?,
        Item::Trait(item) => definition(
            graph,
            id,
            &item.ident,
            &item.vis,
            &item.attrs,
            vec![Namespace::Type],
        )?,
        Item::Const(item) => definition(
            graph,
            id,
            &item.ident,
            &item.vis,
            &item.attrs,
            vec![Namespace::Value],
        )?,
        Item::Static(item) => definition(
            graph,
            id,
            &item.ident,
            &item.vis,
            &item.attrs,
            vec![Namespace::Value],
        )?,
        Item::ExternCrate(item) => {
            let original = name(&item.ident);
            let root = graph
                .roots
                .iter()
                .find(|root| root.path == graph.modules[id].fact.crate_root)
                .ok_or("crate metadata missing")?;
            let target = match root
                .externals
                .get(&original)
                .ok_or("undeclared extern crate")?
            {
                crate::model::External::Package(package) => Target::External(vec![package.clone()]),
                crate::model::External::Library(path) => Target::Library(path.clone()),
            };
            let symbol = Symbol {
                target,
                namespaces: vec![Namespace::Type, Namespace::Value, Namespace::Macro],
                visibility: visibility(graph, id, &item.vis)?,
                condition: graph.modules[id].fact.condition.clone(),
                declaring_module: id,
                kind: "import".into(),
            };
            let alias = item
                .rename
                .as_ref()
                .map(|(_, value)| name(value))
                .unwrap_or(original);
            graph.modules[id]
                .symbols
                .entry(alias)
                .or_default()
                .push(symbol);
        }
        Item::Impl(_) => {}
        Item::ForeignMod(_) => {
            return Err("foreign declaration blocks require explicit source-graph support".into());
        }
        Item::Macro(_) => {
            return Err(
                "item macros and macro_rules definitions require an explicit grammar".into(),
            );
        }
        _ => return Err("unsupported Rust item grammar".into()),
    }
    Ok(())
}
