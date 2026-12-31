use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};
use syn::Item;

pub const MAX_FILE_BYTES: u64 = 4 * 1024 * 1024;
pub const MAX_TOTAL_BYTES: u64 = 32 * 1024 * 1024;
pub const MAX_MODULES: usize = 4096;
pub const MAX_REFERENCES: usize = 100_000;

#[derive(Clone, Debug, Eq, Ord, PartialEq, PartialOrd, Serialize)]
pub enum Condition {
    Atom(String),
    All(Vec<Self>),
    Any(Vec<Self>),
    Not(Box<Self>),
}
impl Condition {
    pub fn always() -> Self {
        Self::All(Vec::new())
    }
    pub fn all(values: impl IntoIterator<Item = Self>) -> Self {
        let mut terms = BTreeSet::new();
        for value in values {
            match value {
                Self::All(inner) => terms.extend(inner),
                other => {
                    terms.insert(other);
                }
            }
        }
        Self::All(terms.into_iter().collect())
    }
    pub fn without_test(&self) -> Option<bool> {
        match self {
            Self::Atom(name) if name == "test" => Some(false),
            Self::Atom(_) => None,
            Self::Not(value) => value.without_test().map(|v| !v),
            Self::All(values) => {
                let states: Vec<_> = values.iter().map(Self::without_test).collect();
                if states.contains(&Some(false)) {
                    Some(false)
                } else if states.iter().all(|v| *v == Some(true)) {
                    Some(true)
                } else {
                    None
                }
            }
            Self::Any(values) => {
                let states: Vec<_> = values.iter().map(Self::without_test).collect();
                if states.contains(&Some(true)) {
                    Some(true)
                } else if states.iter().all(|v| *v == Some(false)) {
                    Some(false)
                } else {
                    None
                }
            }
        }
    }
    pub fn test_only(&self) -> bool {
        self.without_test() == Some(false)
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct Visibility {
    pub kind: String,
    pub scope: Option<usize>,
}
impl Visibility {
    pub fn public() -> Self {
        Self {
            kind: "public".into(),
            scope: None,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModuleFact {
    pub id: usize,
    pub crate_root: String,
    pub file: String,
    pub namespace: Vec<String>,
    pub parent: Option<usize>,
    pub visibility: Visibility,
    pub condition: Condition,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hop {
    pub module: usize,
    pub file: String,
    pub kind: String,
    pub visibility: Visibility,
    pub condition: Condition,
    pub access_from: usize,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reference {
    pub from: String,
    pub source_module: usize,
    pub kind: String,
    pub path: String,
    pub namespace: String,
    pub condition: Condition,
    pub test_only: bool,
    pub definition_file: Option<String>,
    pub external_path: Option<Vec<String>>,
    pub hops: Vec<Hop>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Diagnostic {
    pub file: String,
    pub message: String,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Statistics {
    pub visited_paths: usize,
    pub external_paths: usize,
    pub macros: BTreeMap<String, usize>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Facts {
    pub schema_version: u32,
    pub inventory: Vec<String>,
    pub modules: Vec<ModuleFact>,
    pub references: Vec<Reference>,
    pub diagnostics: Vec<Diagnostic>,
    pub statistics: Statistics,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Namespace {
    Type,
    Value,
    Macro,
}
impl Namespace {
    pub const fn label(&self) -> &'static str {
        match self {
            Self::Type => "type",
            Self::Value => "value",
            Self::Macro => "macro",
        }
    }
}

#[derive(Clone, Debug)]
pub enum Target {
    Module(usize),
    Definition(String),
    Alias(Vec<String>),
    External(ExternalBinding),
}

#[derive(Clone, Debug)]
pub struct Symbol {
    pub target: Target,
    pub namespaces: Vec<Namespace>,
    pub visibility: Visibility,
    pub condition: Condition,
    pub declaring_module: usize,
    pub kind: String,
}

#[derive(Clone, Debug)]
pub struct Import {
    pub path: Vec<String>,
    pub name: Option<String>,
    pub glob: bool,
    pub visibility: Visibility,
    pub condition: Condition,
}

#[derive(Clone)]
pub struct Module {
    pub fact: ModuleFact,
    pub items: Vec<Item>,
    pub attributes: Vec<syn::Attribute>,
    pub directory: String,
    pub path_directory: String,
    pub symbols: BTreeMap<String, Vec<Symbol>>,
    pub globs: Vec<Import>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum External {
    Library(String),
    Package(String),
}

#[derive(Clone, Debug)]
pub struct ExternalBinding {
    pub target: External,
    pub development_only: bool,
}

impl ExternalBinding {
    pub fn ordinary(target: External) -> Self {
        Self {
            target,
            development_only: false,
        }
    }
}

#[derive(Clone, Debug)]
pub struct Root {
    pub path: String,
    pub condition: Condition,
    pub externals: BTreeMap<String, ExternalBinding>,
}

pub struct Graph {
    pub sources: BTreeMap<String, String>,
    pub tracked: BTreeSet<String>,
    pub roots: Vec<Root>,
    pub modules: Vec<Module>,
    pub diagnostics: Vec<Diagnostic>,
    pub registered: BTreeSet<String>,
}

impl Graph {
    pub fn error(&mut self, file: &str, message: impl Into<String>) {
        if self.diagnostics.len() < 2048 {
            self.diagnostics.push(Diagnostic {
                file: file.into(),
                message: message.into(),
            });
        }
    }
    pub fn root_id(&self, file: &str) -> Option<usize> {
        self.modules
            .iter()
            .find(|m| m.fact.parent.is_none() && m.fact.file == file)
            .map(|m| m.fact.id)
    }
    pub fn ancestor(&self, parent: usize, mut child: usize) -> bool {
        loop {
            if parent == child {
                return true;
            }
            match self.modules[child].fact.parent {
                Some(id) => child = id,
                None => return false,
            }
        }
    }
    pub fn access(&self, visibility: &Visibility, from: usize, declaring: usize) -> bool {
        match visibility.kind.as_str() {
            "public" => true,
            "crate" => {
                self.modules[from].fact.crate_root == self.modules[declaring].fact.crate_root
            }
            "restricted" => visibility
                .scope
                .is_some_and(|scope| self.ancestor(scope, from)),
            _ => false,
        }
    }
    pub fn hop(&self, symbol: &Symbol, from: usize) -> Hop {
        let module = match symbol.target {
            Target::Module(id) => id,
            _ => symbol.declaring_module,
        };
        Hop {
            module,
            file: self.modules[module].fact.file.clone(),
            kind: symbol.kind.clone(),
            visibility: symbol.visibility.clone(),
            condition: symbol.condition.clone(),
            access_from: from,
        }
    }
}
