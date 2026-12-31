use crate::attributes::{self, Effect};
use crate::graph;
use crate::macros::Part;
use crate::model::{
    Condition, Facts, Graph, MAX_REFERENCES, Namespace, Reference, Statistics, Visibility,
};
use crate::resolve::{self, Endpoint, Resolved, Scope};
use std::collections::BTreeSet;
use syn::visit::{self, Visit};
use syn::{Expr, Item, Pat};

pub fn analyze(mut graph: Graph) -> Facts {
    let mut references = Vec::new();
    let mut statistics = Statistics::default();
    for id in 0..graph.modules.len() {
        let module = graph.modules[id].clone();
        let mut walker = Walker {
            graph: &mut graph,
            module: id,
            condition: module.fact.condition,
            scopes: vec![Scope::default()],
            references: &mut references,
            statistics: &mut statistics,
        };
        walker.effects(&module.attributes);
        for item in &module.items {
            walker.visit_item(item);
        }
    }
    let mut unique = BTreeSet::new();
    references.retain(|value| unique.insert(serde_json::to_string(value).unwrap_or_default()));
    references.sort_by_cached_key(|value| serde_json::to_string(value).unwrap_or_default());
    graph
        .diagnostics
        .sort_by(|a, b| (&a.file, &a.message).cmp(&(&b.file, &b.message)));
    graph
        .diagnostics
        .dedup_by(|a, b| a.file == b.file && a.message == b.message);
    Facts {
        schema_version: 2,
        inventory: graph.sources.keys().cloned().collect(),
        modules: graph
            .modules
            .into_iter()
            .map(|module| module.fact)
            .collect(),
        references,
        diagnostics: graph.diagnostics,
        statistics,
    }
}

struct Walker<'a> {
    graph: &'a mut Graph,
    module: usize,
    condition: Condition,
    scopes: Vec<Scope>,
    references: &'a mut Vec<Reference>,
    statistics: &'a mut Statistics,
}

impl Walker<'_> {
    fn error(&mut self, message: impl Into<String>) {
        let file = self.graph.modules[self.module].fact.file.clone();
        self.graph.error(&file, message);
    }
    fn enter_attributes(&mut self, attrs: &[syn::Attribute]) -> Condition {
        let old = self.condition.clone();
        match attributes::read(attrs) {
            Ok(info) => {
                self.condition = Condition::all([old.clone(), info.condition]);
                for effect in info.effects {
                    if let Effect::Reference {
                        path,
                        namespace,
                        kind,
                        when,
                    } = effect
                        && kind == "attribute"
                            && let Ok(values) = resolve::resolve(
                                self.graph,
                                self.module,
                                &attributes::segments(&path),
                                &namespace,
                                &self.scopes,
                            )
                                && !values.is_empty() && values.iter().all(|value| !value.development_only && matches!(&value.endpoint, Endpoint::External(parts) if parts == &["tokio", "test"])) {
                                    self.condition = Condition::all([self.condition.clone(), Condition::Any(vec![
                                        Condition::Not(Box::new(when)), Condition::Atom("test".into()),
                                    ])]);
                                }
                }
            }
            Err(error) => self.error(error),
        }
        self.effects(attrs);
        old
    }
    fn effects(&mut self, attrs: &[syn::Attribute]) {
        let info = match attributes::read(attrs) {
            Ok(info) => info,
            Err(error) => {
                self.error(error);
                return;
            }
        };
        for effect in info.effects {
            let old = self.condition.clone();
            match effect {
                Effect::Reference {
                    path,
                    namespace,
                    kind,
                    when,
                } => {
                    self.condition = Condition::all([old.clone(), when]);
                    let values = self.path(&path, namespace, &kind);
                    for value in values {
                        if kind == "serde-callback" {
                            continue;
                        }
                        let Endpoint::External(canonical) = value.endpoint else {
                            self.error("local derive/attribute expansion has no reviewed grammar");
                            continue;
                        };
                        let names: Vec<_> = canonical.iter().map(String::as_str).collect();
                        let supported = match kind.as_str() {
                            "derive" => matches!(
                                names.as_slice(),
                                [
                                    "std" | "core",
                                    "Clone"
                                        | "Copy"
                                        | "Debug"
                                        | "Default"
                                        | "Eq"
                                        | "PartialEq"
                                        | "Ord"
                                        | "PartialOrd"
                                        | "Hash"
                                ] | ["std" | "core", "fmt", "Debug"]
                                    | ["std" | "core", "clone", "Clone"]
                                    | ["std" | "core", "marker", "Copy"]
                                    | ["std" | "core", "default", "Default"]
                                    | [
                                        "std" | "core",
                                        "cmp",
                                        "Eq" | "PartialEq" | "Ord" | "PartialOrd"
                                    ]
                                    | ["std" | "core", "hash", "Hash"]
                                    | ["serde", "Serialize" | "Deserialize"]
                            ),
                            "attribute" => matches!(names.as_slice(), ["tokio", "test" | "main"]),
                            "serde-callback" => true,
                            _ => false,
                        };
                        if !supported {
                            self.error(format!(
                                "unreviewed {kind} grammar: {}",
                                canonical.join("::")
                            ));
                        }
                    }
                }
                Effect::Documentation { relative, when } => {
                    self.condition = Condition::all([old.clone(), when]);
                    self.resource(&relative, "documentation");
                }
            }
            self.condition = old;
        }
    }
    fn record(&mut self, path: &[String], namespace: Namespace, kind: &str, values: &[Resolved]) {
        for value in values {
            let condition = Condition::all([self.condition.clone(), value.condition.clone()]);
            if value.development_only && !self.condition.test_only() {
                self.error(format!(
                    "development dependency requires a proven test-only predicate: {}",
                    path.join("::")
                ));
                continue;
            }
            let (definition_file, external_path) = match &value.endpoint {
                Endpoint::Local => continue,
                Endpoint::Module(id) => (Some(self.graph.modules[*id].fact.file.clone()), None),
                Endpoint::Definition(file) => (Some(file.clone()), None),
                Endpoint::External(path) => {
                    self.statistics.external_paths += 1;
                    if value.hops.is_empty() {
                        continue;
                    }
                    (None, Some(path.clone()))
                }
            };
            if self.references.len() >= MAX_REFERENCES {
                self.error("reference inventory exceeds bound");
                return;
            }
            self.references.push(Reference {
                from: self.graph.modules[self.module].fact.file.clone(),
                source_module: self.module,
                kind: kind.into(),
                path: path.join("::"),
                namespace: namespace.label().into(),
                test_only: condition.test_only(),
                condition,
                definition_file,
                external_path,
                hops: value.hops.clone(),
            });
        }
    }
    fn path(&mut self, path: &syn::Path, namespace: Namespace, kind: &str) -> Vec<Resolved> {
        self.statistics.visited_paths += 1;
        let segments = attributes::segments(path);
        match resolve::resolve(self.graph, self.module, &segments, &namespace, &self.scopes) {
            Ok(values) => {
                self.record(&segments, namespace, kind, &values);
                values
            }
            Err(error) => {
                self.error(error);
                Vec::new()
            }
        }
    }
    fn resource(&mut self, value: &str, kind: &str) {
        let file = self.graph.modules[self.module].fact.file.clone();
        let parent = file
            .rsplit_once('/')
            .map(|(parent, _)| parent)
            .unwrap_or("");
        match graph::normalize(parent, value) {
            Ok(target) if self.graph.tracked.contains(&target) => {
                if self.references.len() >= MAX_REFERENCES {
                    self.error("reference inventory exceeds bound");
                    return;
                }
                if kind == "documentation"
                    && (!target.starts_with("independent/tests/contracts/")
                        || !target.ends_with(".md"))
                {
                    self.error(
                        "documentation include lies outside the reviewed contract-document scope",
                    );
                    return;
                }
                self.references.push(Reference {
                    from: file,
                    source_module: self.module,
                    kind: kind.into(),
                    path: value.into(),
                    namespace: "value".into(),
                    condition: self.condition.clone(),
                    test_only: self.condition.test_only(),
                    definition_file: Some(target),
                    external_path: None,
                    hops: Vec::new(),
                });
            }
            _ => self.error("include input must resolve to a tracked repository file"),
        }
    }
    fn generics(&mut self, generics: &syn::Generics) {
        let scope = self.scopes.last_mut().expect("walker always has a scope");
        for parameter in &generics.params {
            match parameter {
                syn::GenericParam::Type(value) => {
                    scope.types.insert(attributes::name(&value.ident));
                }
                syn::GenericParam::Const(value) => {
                    scope.values.insert(attributes::name(&value.ident));
                }
                syn::GenericParam::Lifetime(_) => {}
            }
        }
        scope.types.insert("Self".into());
    }
    fn bind(&mut self, pattern: &Pat) {
        let mut collector = Bindings(BTreeSet::new());
        collector.visit_pat(pattern);
        self.scopes
            .last_mut()
            .expect("walker always has a scope")
            .values
            .extend(collector.0);
    }
    fn parameters(&mut self, signature: &syn::Signature) {
        self.generics(&signature.generics);
        for input in &signature.inputs {
            match input {
                syn::FnArg::Typed(value) => self.bind(&value.pat),
                syn::FnArg::Receiver(_) => {
                    self.scopes
                        .last_mut()
                        .expect("scope")
                        .values
                        .insert("self".into());
                }
            }
        }
    }
    fn use_paths(&mut self, item: &syn::ItemUse) {
        let info = match attributes::read(&item.attrs) {
            Ok(info) => info,
            Err(error) => {
                self.error(error);
                return;
            }
        };
        let mut imports = Vec::new();
        graph::imports(
            &item.tree,
            if item.leading_colon.is_some() {
                vec![String::new()]
            } else {
                Vec::new()
            },
            Visibility::public(),
            info.condition,
            &mut imports,
        );
        for import in imports {
            let mut found = None;
            for namespace in [Namespace::Type, Namespace::Value, Namespace::Macro] {
                if let Ok(values) = resolve::resolve(
                    self.graph,
                    self.module,
                    &import.path,
                    &namespace,
                    &self.scopes,
                ) {
                    found = Some((namespace, values));
                    break;
                }
            }
            if let Some((namespace, values)) = found {
                if import.glob
                    && values
                        .iter()
                        .any(|value| !matches!(value.endpoint, Endpoint::Module(_)))
                {
                    self.error("non-module glob import requires explicit symbol inventory");
                }
                self.record(
                    &import.path,
                    namespace,
                    if matches!(item.vis, syn::Visibility::Inherited) {
                        "import"
                    } else {
                        "reexport"
                    },
                    &values,
                );
            } else {
                self.error(format!("unresolved use path: {}", import.path.join("::")));
            }
        }
    }
}

struct Bindings(BTreeSet<String>);
impl<'ast> Visit<'ast> for Bindings {
    fn visit_pat_ident(&mut self, value: &'ast syn::PatIdent) {
        self.0.insert(attributes::name(&value.ident));
        visit::visit_pat_ident(self, value);
    }
}

fn item_attributes(item: &Item) -> &[syn::Attribute] {
    match item {
        Item::Const(v) => &v.attrs,
        Item::Enum(v) => &v.attrs,
        Item::ExternCrate(v) => &v.attrs,
        Item::Fn(v) => &v.attrs,
        Item::ForeignMod(v) => &v.attrs,
        Item::Impl(v) => &v.attrs,
        Item::Macro(v) => &v.attrs,
        Item::Mod(v) => &v.attrs,
        Item::Static(v) => &v.attrs,
        Item::Struct(v) => &v.attrs,
        Item::Trait(v) => &v.attrs,
        Item::TraitAlias(v) => &v.attrs,
        Item::Type(v) => &v.attrs,
        Item::Union(v) => &v.attrs,
        Item::Use(v) => &v.attrs,
        _ => &[],
    }
}

fn expression_attributes(expression: &Expr) -> &[syn::Attribute] {
    match expression {
        Expr::Array(v) => &v.attrs,
        Expr::Assign(v) => &v.attrs,
        Expr::Async(v) => &v.attrs,
        Expr::Await(v) => &v.attrs,
        Expr::Binary(v) => &v.attrs,
        Expr::Block(v) => &v.attrs,
        Expr::Break(v) => &v.attrs,
        Expr::Call(v) => &v.attrs,
        Expr::Cast(v) => &v.attrs,
        Expr::Closure(v) => &v.attrs,
        Expr::Const(v) => &v.attrs,
        Expr::Continue(v) => &v.attrs,
        Expr::Field(v) => &v.attrs,
        Expr::ForLoop(v) => &v.attrs,
        Expr::Group(v) => &v.attrs,
        Expr::If(v) => &v.attrs,
        Expr::Index(v) => &v.attrs,
        Expr::Infer(v) => &v.attrs,
        Expr::Let(v) => &v.attrs,
        Expr::Lit(v) => &v.attrs,
        Expr::Loop(v) => &v.attrs,
        Expr::Macro(v) => &v.attrs,
        Expr::Match(v) => &v.attrs,
        Expr::MethodCall(v) => &v.attrs,
        Expr::Paren(v) => &v.attrs,
        Expr::Path(v) => &v.attrs,
        Expr::Range(v) => &v.attrs,
        Expr::RawAddr(v) => &v.attrs,
        Expr::Reference(v) => &v.attrs,
        Expr::Repeat(v) => &v.attrs,
        Expr::Return(v) => &v.attrs,
        Expr::Struct(v) => &v.attrs,
        Expr::Try(v) => &v.attrs,
        Expr::TryBlock(v) => &v.attrs,
        Expr::Tuple(v) => &v.attrs,
        Expr::Unary(v) => &v.attrs,
        Expr::Unsafe(v) => &v.attrs,
        Expr::While(v) => &v.attrs,
        Expr::Yield(v) => &v.attrs,
        _ => &[],
    }
}

impl<'ast> Visit<'ast> for Walker<'_> {
    fn visit_attribute(&mut self, attribute: &'ast syn::Attribute) {
        // Also inspect attributes on uncommon AST locations. Their enclosing
        // node supplies the condition; unsupported grammar must never disappear.
        self.effects(std::slice::from_ref(attribute));
    }

    fn visit_item(&mut self, item: &'ast Item) {
        if matches!(item, Item::Mod(_)) {
            return;
        }
        let old = self.enter_attributes(item_attributes(item));
        if matches!(item, Item::Verbatim(_)) {
            self.error("opaque Rust item tokens");
        }
        self.scopes.push(Scope::default());
        match item {
            Item::Struct(v) => self.generics(&v.generics),
            Item::Enum(v) => self.generics(&v.generics),
            Item::Type(v) => self.generics(&v.generics),
            Item::Union(v) => self.generics(&v.generics),
            Item::Trait(v) => self.generics(&v.generics),
            Item::Impl(v) => self.generics(&v.generics),
            _ => {}
        }
        visit::visit_item(self, item);
        self.scopes.pop();
        self.condition = old;
    }
    fn visit_item_use(&mut self, item: &'ast syn::ItemUse) {
        self.use_paths(item);
    }
    fn visit_item_extern_crate(&mut self, item: &'ast syn::ItemExternCrate) {
        let name = &item.ident;
        let path: syn::Path = syn::parse_quote!(::#name);
        self.path(&path, Namespace::Type, "import");
    }
    fn visit_item_macro(&mut self, _: &'ast syn::ItemMacro) {
        self.error("item macro grammar is unsupported");
    }
    fn visit_item_fn(&mut self, item: &'ast syn::ItemFn) {
        self.parameters(&item.sig);
        visit::visit_item_fn(self, item);
    }
    fn visit_item_impl(&mut self, item: &'ast syn::ItemImpl) {
        if let Some((_, path, _)) = &item.trait_ {
            self.path(path, Namespace::Type, "path");
        }
        visit::visit_item_impl(self, item);
    }
    fn visit_impl_item_fn(&mut self, item: &'ast syn::ImplItemFn) {
        let old = self.enter_attributes(&item.attrs);
        self.scopes.push(Scope::default());
        self.parameters(&item.sig);
        visit::visit_impl_item_fn(self, item);
        self.scopes.pop();
        self.condition = old;
    }
    fn visit_trait_item_fn(&mut self, item: &'ast syn::TraitItemFn) {
        let old = self.enter_attributes(&item.attrs);
        self.scopes.push(Scope::default());
        self.parameters(&item.sig);
        visit::visit_trait_item_fn(self, item);
        self.scopes.pop();
        self.condition = old;
    }
    fn visit_impl_item_const(&mut self, item: &'ast syn::ImplItemConst) {
        let old = self.enter_attributes(&item.attrs);
        visit::visit_impl_item_const(self, item);
        self.condition = old;
    }
    fn visit_impl_item_type(&mut self, item: &'ast syn::ImplItemType) {
        let old = self.enter_attributes(&item.attrs);
        visit::visit_impl_item_type(self, item);
        self.condition = old;
    }
    fn visit_trait_item_const(&mut self, item: &'ast syn::TraitItemConst) {
        let old = self.enter_attributes(&item.attrs);
        visit::visit_trait_item_const(self, item);
        self.condition = old;
    }
    fn visit_trait_item_type(&mut self, item: &'ast syn::TraitItemType) {
        let old = self.enter_attributes(&item.attrs);
        visit::visit_trait_item_type(self, item);
        self.condition = old;
    }
    fn visit_field(&mut self, item: &'ast syn::Field) {
        let old = self.enter_attributes(&item.attrs);
        visit::visit_field(self, item);
        self.condition = old;
    }
    fn visit_variant(&mut self, item: &'ast syn::Variant) {
        let old = self.enter_attributes(&item.attrs);
        visit::visit_variant(self, item);
        self.condition = old;
    }
    fn visit_type_path(&mut self, path: &'ast syn::TypePath) {
        if path.qself.as_ref().is_none_or(|qself| qself.position > 0) {
            self.path(&path.path, Namespace::Type, "path");
        }
        visit::visit_type_path(self, path);
    }
    fn visit_expr_path(&mut self, path: &'ast syn::ExprPath) {
        if path.path.is_ident("self") {
            return;
        }
        if path.qself.as_ref().is_none_or(|qself| qself.position > 0) {
            self.path(&path.path, Namespace::Value, "path");
        }
        visit::visit_expr_path(self, path);
    }
    fn visit_trait_bound(&mut self, bound: &'ast syn::TraitBound) {
        self.path(&bound.path, Namespace::Type, "path");
        visit::visit_trait_bound(self, bound);
    }
    fn visit_expr_struct(&mut self, expression: &'ast syn::ExprStruct) {
        self.path(&expression.path, Namespace::Type, "path");
        visit::visit_expr_struct(self, expression);
    }
    fn visit_pat_struct(&mut self, pattern: &'ast syn::PatStruct) {
        self.path(&pattern.path, Namespace::Type, "path");
        visit::visit_pat_struct(self, pattern);
    }
    fn visit_pat_tuple_struct(&mut self, pattern: &'ast syn::PatTupleStruct) {
        self.path(&pattern.path, Namespace::Value, "path");
        visit::visit_pat_tuple_struct(self, pattern);
    }
    fn visit_expr(&mut self, expression: &'ast Expr) {
        let old = self.enter_attributes(expression_attributes(expression));
        if matches!(expression, Expr::Verbatim(_)) {
            self.error("opaque expression tokens");
        }
        visit::visit_expr(self, expression);
        self.condition = old;
    }
    fn visit_type(&mut self, value: &'ast syn::Type) {
        if matches!(value, syn::Type::Verbatim(_)) {
            self.error("opaque type tokens");
        }
        visit::visit_type(self, value);
    }
    fn visit_block(&mut self, block: &'ast syn::Block) {
        let mut scope = Scope::default();
        for statement in &block.stmts {
            if let syn::Stmt::Item(item) = statement {
                match item {
                    Item::Use(item) => {
                        let info = match attributes::read(&item.attrs) {
                            Ok(info) => info,
                            Err(error) => {
                                self.error(error);
                                continue;
                            }
                        };
                        let mut imports = Vec::new();
                        graph::imports(
                            &item.tree,
                            if item.leading_colon.is_some() {
                                vec![String::new()]
                            } else {
                                Vec::new()
                            },
                            Visibility::public(),
                            info.condition,
                            &mut imports,
                        );
                        for import in imports {
                            if import.glob {
                                scope.globs.push(import);
                            } else if let Some(name) = &import.name {
                                scope.imports.insert(name.clone(), import);
                            }
                        }
                    }
                    Item::Fn(item) => {
                        scope.values.insert(attributes::name(&item.sig.ident));
                    }
                    Item::Const(item) => {
                        scope.values.insert(attributes::name(&item.ident));
                    }
                    Item::Static(item) => {
                        scope.values.insert(attributes::name(&item.ident));
                    }
                    Item::Struct(item) => {
                        scope.types.insert(attributes::name(&item.ident));
                        scope.values.insert(attributes::name(&item.ident));
                    }
                    Item::Enum(item) => {
                        scope.types.insert(attributes::name(&item.ident));
                    }
                    Item::Type(item) => {
                        scope.types.insert(attributes::name(&item.ident));
                    }
                    Item::Trait(item) => {
                        scope.types.insert(attributes::name(&item.ident));
                    }
                    Item::Mod(_) => {
                        self.error("block-local modules require explicit source ownership")
                    }
                    _ => {}
                }
            }
        }
        self.scopes.push(scope);
        visit::visit_block(self, block);
        self.scopes.pop();
    }
    fn visit_local(&mut self, local: &'ast syn::Local) {
        let old = self.enter_attributes(&local.attrs);
        if let Some(init) = &local.init {
            self.visit_expr(&init.expr);
            if let Some((_, expression)) = &init.diverge {
                self.visit_expr(expression);
            }
        }
        self.visit_pat(&local.pat);
        self.bind(&local.pat);
        self.condition = old;
    }
    fn visit_expr_closure(&mut self, closure: &'ast syn::ExprClosure) {
        self.scopes.push(Scope::default());
        for input in &closure.inputs {
            self.visit_pat(input);
            self.bind(input);
        }
        self.visit_return_type(&closure.output);
        self.visit_expr(&closure.body);
        self.scopes.pop();
    }
    fn visit_expr_match(&mut self, expression: &'ast syn::ExprMatch) {
        self.visit_expr(&expression.expr);
        for arm in &expression.arms {
            let old = self.enter_attributes(&arm.attrs);
            self.visit_pat(&arm.pat);
            self.scopes.push(Scope::default());
            self.bind(&arm.pat);
            if let Some((_, guard)) = &arm.guard {
                self.visit_expr(guard);
            }
            self.visit_expr(&arm.body);
            self.scopes.pop();
            self.condition = old;
        }
    }
    fn visit_expr_for_loop(&mut self, expression: &'ast syn::ExprForLoop) {
        self.visit_expr(&expression.expr);
        self.visit_pat(&expression.pat);
        self.scopes.push(Scope::default());
        self.bind(&expression.pat);
        self.visit_block(&expression.body);
        self.scopes.pop();
    }
    fn visit_expr_if(&mut self, expression: &'ast syn::ExprIf) {
        self.scopes.push(Scope::default());
        self.visit_expr(&expression.cond);
        self.visit_block(&expression.then_branch);
        self.scopes.pop();
        if let Some((_, branch)) = &expression.else_branch {
            self.visit_expr(branch);
        }
    }
    fn visit_expr_while(&mut self, expression: &'ast syn::ExprWhile) {
        self.scopes.push(Scope::default());
        self.visit_expr(&expression.cond);
        self.visit_block(&expression.body);
        self.scopes.pop();
    }
    fn visit_expr_let(&mut self, expression: &'ast syn::ExprLet) {
        self.visit_expr(&expression.expr);
        self.visit_pat(&expression.pat);
        self.bind(&expression.pat);
    }
    fn visit_macro(&mut self, invocation: &'ast syn::Macro) {
        let values = self.path(&invocation.path, Namespace::Macro, "path");
        for value in values {
            let Endpoint::External(canonical) = value.endpoint else {
                self.error("local macro expansion is unsupported");
                continue;
            };
            *self
                .statistics
                .macros
                .entry(canonical.join("::"))
                .or_default() += 1;
            let old = self.condition.clone();
            self.condition = Condition::all([old.clone(), value.condition]);
            match crate::macros::parse(&canonical, invocation.tokens.clone()) {
                Ok(parts) => {
                    for part in parts {
                        match part {
                            Part::Expression(expression) => self.visit_expr(&expression),
                            Part::Include(relative) => self.resource(&relative, "resource"),
                            Part::PatternGuard {
                                expression,
                                pattern,
                                guard,
                            } => {
                                self.visit_expr(&expression);
                                self.visit_pat(&pattern);
                                self.scopes.push(Scope::default());
                                self.bind(&pattern);
                                if let Some(guard) = guard {
                                    self.visit_expr(&guard);
                                }
                                self.scopes.pop();
                            }
                            Part::Select {
                                pattern,
                                future,
                                condition,
                                body,
                            } => {
                                self.visit_expr(&future);
                                if let Some(condition) = condition {
                                    self.visit_expr(&condition);
                                }
                                self.visit_pat(&pattern);
                                self.scopes.push(Scope::default());
                                self.bind(&pattern);
                                self.visit_expr(&body);
                                self.scopes.pop();
                            }
                        }
                    }
                }
                Err(error) => self.error(error),
            }
            self.condition = old;
        }
    }
}
