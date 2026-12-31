use crate::model::{
    Condition, External, ExternalBinding, Graph, Hop, Import, Namespace, Symbol, Target, Visibility,
};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Default)]
pub struct Scope {
    pub values: BTreeSet<String>,
    pub types: BTreeSet<String>,
    pub imports: BTreeMap<String, Import>,
    pub globs: Vec<Import>,
}

#[derive(Clone, Debug)]
pub enum Endpoint {
    Module(usize),
    Definition(String),
    External(Vec<String>),
    Local,
}

#[derive(Clone, Debug)]
pub struct Resolved {
    pub endpoint: Endpoint,
    pub condition: Condition,
    pub hops: Vec<Hop>,
    pub development_only: bool,
}

impl Resolved {
    fn new(endpoint: Endpoint) -> Self {
        Self {
            endpoint,
            condition: Condition::always(),
            hops: Vec::new(),
            development_only: false,
        }
    }
    fn prepend(mut self, hop: Hop) -> Self {
        self.condition = Condition::all([self.condition, hop.condition.clone()]);
        self.hops.insert(0, hop);
        self
    }
}

pub fn resolve(
    graph: &Graph,
    module: usize,
    path: &[String],
    namespace: &Namespace,
    scopes: &[Scope],
) -> Result<Vec<Resolved>, String> {
    let mut seen = BTreeSet::new();
    let result = start(graph, module, path, namespace, scopes, &mut seen, 0)?;
    if result.is_empty() {
        Err(format!(
            "unresolved {} path: {}",
            namespace.label(),
            path.join("::")
        ))
    } else {
        Ok(result)
    }
}

fn root(graph: &Graph, id: usize, access_from: usize) -> Resolved {
    Resolved::new(Endpoint::Module(id)).prepend(Hop {
        module: id,
        file: graph.modules[id].fact.file.clone(),
        kind: "root".into(),
        visibility: Visibility::public(),
        condition: graph.modules[id].fact.condition.clone(),
        access_from,
    })
}

#[allow(clippy::too_many_arguments)]
fn start(
    graph: &Graph,
    module: usize,
    path: &[String],
    namespace: &Namespace,
    scopes: &[Scope],
    seen: &mut BTreeSet<String>,
    depth: usize,
) -> Result<Vec<Resolved>, String> {
    if depth > 64 || path.is_empty() || path.len() > 128 {
        return Err("path resolution exceeds bounds".into());
    }
    let key = format!("{module}:{path:?}:{}:{}", namespace.label(), scopes.len());
    if !seen.insert(key.clone()) {
        return Err("cyclic Rust alias or glob resolution".into());
    }
    let first = path[0].as_str();
    let result = (|| {
        if first == "crate" {
            let id = graph
                .root_id(&graph.modules[module].fact.crate_root)
                .ok_or("crate root missing")?;
            return tail(
                graph,
                module,
                root(graph, id, module),
                &path[1..],
                namespace,
                seen,
                depth + 1,
            );
        }
        if first == "self" || first == "super" {
            let mut id = module;
            let mut offset = 1;
            if first == "super" {
                id = graph.modules[id]
                    .fact
                    .parent
                    .ok_or("super path leaves crate")?;
                while path.get(offset).map(String::as_str) == Some("super") {
                    id = graph.modules[id]
                        .fact
                        .parent
                        .ok_or("super path leaves crate")?;
                    offset += 1;
                }
            }
            return tail(
                graph,
                module,
                root(graph, id, module),
                &path[offset..],
                namespace,
                seen,
                depth + 1,
            );
        }
        if first.is_empty() {
            let (name, rest) = path[1..].split_first().ok_or("empty absolute path")?;
            let external = external(graph, module, name)
                .ok_or("absolute path is not a declared external crate")?;
            return tail(graph, module, external, rest, namespace, seen, depth + 1);
        }
        for scope in scopes.iter().rev() {
            let blocked = if path.len() > 1 || *namespace == Namespace::Type {
                scope.types.contains(first)
            } else {
                *namespace == Namespace::Value && scope.values.contains(first)
            };
            if blocked {
                return Ok(vec![Resolved::new(Endpoint::Local)]);
            }
            if let Some(import) = scope.imports.get(first) {
                let mut target = import.path.clone();
                target.extend_from_slice(&path[1..]);
                let resolved = start(graph, module, &target, namespace, scopes, seen, depth + 1)?;
                let hop = Hop {
                    module,
                    file: graph.modules[module].fact.file.clone(),
                    kind: "import".into(),
                    visibility: import.visibility.clone(),
                    condition: import.condition.clone(),
                    access_from: module,
                };
                return Ok(resolved
                    .into_iter()
                    .map(|value| value.prepend(hop.clone()))
                    .collect());
            }
            let mut found = Vec::new();
            for import in &scope.globs {
                found.extend(glob(
                    graph,
                    module,
                    module,
                    import,
                    path,
                    namespace,
                    seen,
                    depth + 1,
                )?);
            }
            if !found.is_empty() {
                return Ok(found);
            }
        }
        let found = lookup(graph, module, module, path, namespace, seen, depth + 1)?;
        if !found.is_empty() {
            return Ok(found);
        }
        if let Some(external) = external(graph, module, first) {
            return tail(
                graph,
                module,
                external,
                &path[1..],
                namespace,
                seen,
                depth + 1,
            );
        }
        if let Some(mut builtin) = prelude(first, namespace) {
            builtin.extend_from_slice(&path[1..]);
            return Ok(vec![Resolved::new(Endpoint::External(builtin))]);
        }
        Ok(Vec::new())
    })();
    seen.remove(&key);
    result
}

fn external(graph: &Graph, module: usize, name: &str) -> Option<Resolved> {
    let metadata = graph
        .roots
        .iter()
        .find(|root| root.path == graph.modules[module].fact.crate_root)?;
    external_binding(graph, module, metadata.externals.get(name)?)
}

fn external_binding(graph: &Graph, module: usize, binding: &ExternalBinding) -> Option<Resolved> {
    let mut resolved = match &binding.target {
        External::Package(package) => Resolved::new(Endpoint::External(vec![package.clone()])),
        External::Library(file) => root(graph, graph.root_id(file)?, module),
    };
    resolved.development_only = binding.development_only;
    Some(resolved)
}

#[allow(clippy::too_many_arguments)]
fn lookup(
    graph: &Graph,
    caller: usize,
    module: usize,
    path: &[String],
    namespace: &Namespace,
    seen: &mut BTreeSet<String>,
    depth: usize,
) -> Result<Vec<Resolved>, String> {
    if depth > 64 || path.is_empty() {
        return Err("module lookup exceeds bounds".into());
    }
    let mut values = Vec::new();
    if let Some(symbols) = graph.modules[module].symbols.get(&path[0]) {
        for symbol in symbols {
            if !symbol.namespaces.contains(namespace)
                && !(path.len() > 1 && symbol.namespaces.contains(&Namespace::Type))
            {
                continue;
            }
            if !graph.access(&symbol.visibility, caller, symbol.declaring_module) {
                return Err(format!("inaccessible Rust path: {}", path.join("::")));
            }
            values.extend(symbol_target(
                graph,
                caller,
                symbol,
                &path[1..],
                namespace,
                seen,
                depth + 1,
            )?);
        }
    }
    if !values.is_empty() {
        return Ok(values);
    }
    for import in &graph.modules[module].globs {
        values.extend(glob(
            graph,
            caller,
            module,
            import,
            path,
            namespace,
            seen,
            depth + 1,
        )?);
    }
    Ok(values)
}

#[allow(clippy::too_many_arguments)]
fn glob(
    graph: &Graph,
    caller: usize,
    module: usize,
    import: &Import,
    path: &[String],
    namespace: &Namespace,
    seen: &mut BTreeSet<String>,
    depth: usize,
) -> Result<Vec<Resolved>, String> {
    if !graph.access(&import.visibility, caller, module) {
        return Ok(Vec::new());
    }
    let key = format!(
        "glob:{module}:{:?}:{path:?}:{}",
        import.path,
        namespace.label()
    );
    if !seen.insert(key.clone()) {
        return Ok(Vec::new());
    }
    let result = (|| {
        let targets = start(
            graph,
            module,
            &import.path,
            &Namespace::Type,
            &[],
            seen,
            depth + 1,
        )?;
        let mut values = Vec::new();
        for target in targets {
            let Endpoint::Module(id) = target.endpoint else {
                return Err(
                    "external or non-module glob imports require explicit symbol inventory".into(),
                );
            };
            let found = lookup(graph, caller, id, path, namespace, seen, depth + 1)?;
            for mut value in found {
                let mut hops = target.hops.clone();
                hops.push(Hop {
                    module,
                    file: graph.modules[module].fact.file.clone(),
                    kind: "reexport".into(),
                    visibility: import.visibility.clone(),
                    condition: import.condition.clone(),
                    access_from: caller,
                });
                hops.extend(value.hops);
                value.hops = hops;
                value.condition = Condition::all([
                    value.condition,
                    target.condition.clone(),
                    import.condition.clone(),
                ]);
                value.development_only |= target.development_only;
                values.push(value);
            }
        }
        Ok(values)
    })();
    seen.remove(&key);
    result
}

fn symbol_target(
    graph: &Graph,
    caller: usize,
    symbol: &Symbol,
    rest: &[String],
    namespace: &Namespace,
    seen: &mut BTreeSet<String>,
    depth: usize,
) -> Result<Vec<Resolved>, String> {
    let hop = graph.hop(symbol, caller);
    match &symbol.target {
        Target::Alias(path) => {
            let mut path = path.clone();
            path.extend_from_slice(rest);
            let values = start(
                graph,
                symbol.declaring_module,
                &path,
                namespace,
                &[],
                seen,
                depth + 1,
            )?;
            Ok(values
                .into_iter()
                .map(|value| value.prepend(hop.clone()))
                .collect())
        }
        target => {
            let value = match target {
                Target::Module(id) => Resolved::new(Endpoint::Module(*id)),
                Target::Definition(file) => Resolved::new(Endpoint::Definition(file.clone())),
                Target::External(binding) => {
                    external_binding(graph, caller, binding).ok_or("local library root missing")?
                }
                Target::Alias(_) => unreachable!(),
            };
            tail(
                graph,
                caller,
                value.prepend(hop),
                rest,
                namespace,
                seen,
                depth + 1,
            )
        }
    }
}

fn tail(
    graph: &Graph,
    caller: usize,
    value: Resolved,
    rest: &[String],
    namespace: &Namespace,
    seen: &mut BTreeSet<String>,
    depth: usize,
) -> Result<Vec<Resolved>, String> {
    if rest.is_empty() {
        return Ok(vec![value]);
    }
    match &value.endpoint {
        Endpoint::Module(id) => {
            let found = lookup(graph, caller, *id, rest, namespace, seen, depth + 1)?;
            Ok(found
                .into_iter()
                .map(|mut item| {
                    let mut hops = value.hops.clone();
                    hops.extend(item.hops);
                    item.hops = hops;
                    item.condition = Condition::all([value.condition.clone(), item.condition]);
                    item.development_only |= value.development_only;
                    item
                })
                .collect())
        }
        Endpoint::External(prefix) => {
            let mut path = prefix.clone();
            path.extend_from_slice(rest);
            Ok(vec![Resolved {
                endpoint: Endpoint::External(path),
                ..value
            }])
        }
        Endpoint::Definition(_) | Endpoint::Local => Ok(vec![value]),
    }
}

fn prelude(name: &str, namespace: &Namespace) -> Option<Vec<String>> {
    let types = [
        "bool",
        "char",
        "str",
        "u8",
        "u16",
        "u32",
        "u64",
        "u128",
        "usize",
        "i8",
        "i16",
        "i32",
        "i64",
        "i128",
        "isize",
        "f32",
        "f64",
        "Clone",
        "Copy",
        "Send",
        "Sized",
        "Sync",
        "Unpin",
        "Drop",
        "Fn",
        "FnMut",
        "FnOnce",
        "Box",
        "ToOwned",
        "PartialEq",
        "PartialOrd",
        "Eq",
        "Ord",
        "AsRef",
        "AsMut",
        "Into",
        "From",
        "Default",
        "Iterator",
        "Extend",
        "IntoIterator",
        "DoubleEndedIterator",
        "ExactSizeIterator",
        "Option",
        "Result",
        "String",
        "ToString",
        "Vec",
        "TryFrom",
        "TryInto",
        "FromIterator",
        "Future",
        "IntoFuture",
        "Self",
    ];
    let macros = [
        "assert",
        "assert_eq",
        "assert_ne",
        "debug_assert",
        "debug_assert_eq",
        "debug_assert_ne",
        "cfg",
        "concat",
        "eprint",
        "eprintln",
        "format",
        "include_bytes",
        "include_str",
        "matches",
        "panic",
        "print",
        "println",
        "unreachable",
        "vec",
        "write",
        "writeln",
        "todo",
        "Clone",
        "Copy",
        "Debug",
        "Default",
        "Eq",
        "PartialEq",
        "Ord",
        "PartialOrd",
        "Hash",
    ];
    if (*namespace == Namespace::Macro && macros.contains(&name))
        || (*namespace != Namespace::Macro
            && (types.contains(&name) || ["Some", "None", "Ok", "Err"].contains(&name)))
    {
        return Some(vec!["std".into(), name.into()]);
    }
    if *namespace == Namespace::Value && name == "drop" {
        return Some(vec!["std".into(), "mem".into(), "drop".into()]);
    }
    None
}
