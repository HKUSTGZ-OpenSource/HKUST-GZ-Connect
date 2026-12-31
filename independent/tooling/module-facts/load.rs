use crate::model::{
    Condition, External, ExternalBinding, Graph, MAX_FILE_BYTES, MAX_TOTAL_BYTES, Root,
};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Component, Path, PathBuf};
use std::process::Command;

pub fn scoped(path: &str) -> bool {
    path.ends_with(".rs")
        && (path.starts_with("independent/src/") || path.starts_with("android/native/src/"))
}

fn output(command: &mut Command) -> Result<Vec<u8>, String> {
    let result = command
        .output()
        .map_err(|error| format!("cannot run source tool: {error}"))?;
    if !result.status.success() {
        return Err("source inventory or Cargo metadata command failed".into());
    }
    if result.stdout.len() > MAX_TOTAL_BYTES as usize {
        return Err("source tool output is oversized".into());
    }
    Ok(result.stdout)
}

fn relative(root: &Path, file: &Path) -> Result<String, String> {
    let value = file
        .strip_prefix(root)
        .map_err(|_| "source path leaves repository")?;
    if value
        .components()
        .any(|component| !matches!(component, Component::Normal(_)))
    {
        return Err("source path is not normalized".into());
    }
    value
        .to_str()
        .map(|v| v.replace('\\', "/"))
        .ok_or_else(|| "non-UTF8 source path".into())
}

pub fn repository(root: &Path) -> Result<Graph, String> {
    let root = root
        .canonicalize()
        .map_err(|_| "repository root is unavailable")?;
    let git_root = output(
        Command::new("git")
            .arg("-C")
            .arg(&root)
            .args(["rev-parse", "--show-toplevel"]),
    )?;
    let canonical_git = Path::new(
        std::str::from_utf8(&git_root)
            .map_err(|_| "invalid Git root")?
            .trim(),
    )
    .canonicalize()
    .map_err(|_| "invalid Git root")?;
    if canonical_git != root {
        return Err("root must be the exact repository worktree".into());
    }
    let entries = output(
        Command::new("git")
            .arg("-C")
            .arg(&root)
            .args(["ls-files", "--stage", "-z"]),
    )?;
    let mut tracked = BTreeSet::new();
    let mut sources = BTreeMap::new();
    let mut total = 0;
    for entry in entries.split(|b| *b == 0).filter(|entry| !entry.is_empty()) {
        let text = std::str::from_utf8(entry).map_err(|_| "non-UTF8 tracked path")?;
        let (header, path) = text.split_once('\t').ok_or("invalid tracked entry")?;
        let fields: Vec<_> = header.split_whitespace().collect();
        if fields.len() != 3 || fields[2] != "0" || path.contains('\\') {
            return Err("unmerged or noncanonical tracked entry".into());
        }
        if !tracked.insert(path.into()) {
            return Err("duplicate tracked source".into());
        }
        if !scoped(path) {
            continue;
        }
        if fields[0] != "100644" && fields[0] != "100755" {
            return Err(format!("nonregular Rust source: {path}"));
        }
        let file = root.join(path);
        let canonical = file
            .canonicalize()
            .map_err(|_| format!("missing Rust source: {path}"))?;
        if canonical != file || relative(&root, &canonical)? != path {
            return Err(format!("symlink or escaping Rust source: {path}"));
        }
        let size = file.metadata().map_err(|_| "cannot stat source")?.len();
        total += size;
        if size > MAX_FILE_BYTES || total > MAX_TOTAL_BYTES {
            return Err("Rust source inventory exceeds byte limits".into());
        }
        let source = std::fs::read_to_string(file).map_err(|_| "Rust source is not UTF8")?;
        sources.insert(path.into(), source);
    }
    if sources.is_empty() || sources.len() > 4096 {
        return Err("Rust source inventory is empty or oversized".into());
    }
    let roots = metadata(&root, &sources)?;
    Ok(Graph {
        sources,
        tracked,
        roots,
        modules: Vec::new(),
        diagnostics: Vec::new(),
        registered: BTreeSet::new(),
    })
}

fn metadata(root: &Path, sources: &BTreeMap<String, String>) -> Result<Vec<Root>, String> {
    let mut packages = Vec::new();
    let mut resolved_names = BTreeMap::new();
    let cargo = std::env::var_os("CARGO").unwrap_or_else(|| "cargo".into());
    for manifest in ["independent/Cargo.toml", "android/native/Cargo.toml"] {
        let bytes = output(
            Command::new(&cargo)
                .current_dir(root)
                .args([
                    "metadata",
                    "--format-version",
                    "1",
                    "--all-features",
                    "--offline",
                    "--locked",
                    "--manifest-path",
                ])
                .arg(root.join(manifest)),
        )?;
        let value: Value = serde_json::from_slice(&bytes).map_err(|_| "invalid Cargo metadata")?;
        let items = value
            .get("packages")
            .and_then(Value::as_array)
            .ok_or("missing Cargo packages")?;
        let expected_manifest = root.join(manifest);
        let selected: Vec<_> = items
            .iter()
            .filter(|item| {
                item["manifest_path"]
                    .as_str()
                    .is_some_and(|path| Path::new(path) == expected_manifest)
            })
            .collect();
        if selected.len() != 1 {
            return Err("fixed Cargo package manifest is missing or ambiguous".into());
        }
        let package = selected[0];
        let package_id = package["id"].as_str().ok_or("package id missing")?;
        let nodes = value["resolve"]["nodes"]
            .as_array()
            .ok_or("Cargo resolve nodes missing")?;
        let node = nodes
            .iter()
            .find(|node| node["id"] == package_id)
            .ok_or("package resolve node missing")?;
        let mut names = Vec::new();
        for dependency in node["deps"]
            .as_array()
            .ok_or("resolved dependency list missing")?
        {
            let available = dependency["dep_kinds"]
                .as_array()
                .ok_or("dependency kinds missing")?
                .iter()
                .any(|kind| kind["kind"].is_null() || kind["kind"] == "dev");
            if !available {
                continue;
            }
            let selected = items
                .iter()
                .find(|item| item["id"] == dependency["pkg"])
                .ok_or("resolved dependency package missing")?;
            names.push((
                selected["name"]
                    .as_str()
                    .ok_or("dependency name missing")?
                    .to_string(),
                dependency["name"]
                    .as_str()
                    .ok_or("resolved crate name missing")?
                    .to_string(),
            ));
        }
        resolved_names.insert(package_id.to_string(), names);
        packages.push(package.clone());
    }
    let mut libraries = BTreeMap::new();
    for package in &packages {
        let manifest = package["manifest_path"]
            .as_str()
            .ok_or("manifest path missing")?;
        for target in package["targets"].as_array().ok_or("targets missing")? {
            let kinds = target["kind"].as_array().ok_or("target kinds missing")?;
            if kinds.iter().any(|kind| kind == "lib") {
                let path = relative(
                    root,
                    Path::new(target["src_path"].as_str().ok_or("target path missing")?),
                )?;
                libraries.insert(
                    Path::new(manifest)
                        .parent()
                        .ok_or("manifest directory missing")?
                        .to_path_buf(),
                    path,
                );
            }
        }
    }
    let mut roots = Vec::new();
    for package in &packages {
        let names = resolved_names
            .get(package["id"].as_str().ok_or("package id missing")?)
            .ok_or("resolved crate names missing")?;
        let externals = dependency_bindings(package, names, &libraries)?;
        let manifest = Path::new(
            package["manifest_path"]
                .as_str()
                .ok_or("manifest path missing")?,
        );
        for target in package["targets"].as_array().ok_or("targets missing")? {
            let path = relative(
                root,
                Path::new(target["src_path"].as_str().ok_or("target path missing")?),
            )?;
            if !scoped(&path) {
                continue;
            }
            let kinds = target["kind"].as_array().ok_or("target kinds missing")?;
            if !kinds.iter().any(|kind| kind == "lib" || kind == "bin")
                || !sources.contains_key(&path)
            {
                return Err("unsupported or untracked Rust target".into());
            }
            let mut bindings = externals.clone();
            if !kinds.iter().any(|kind| kind == "lib")
                && let Some(library) =
                    libraries.get(manifest.parent().ok_or("manifest directory missing")?)
            {
                let name = package["name"]
                    .as_str()
                    .ok_or("package name missing")?
                    .replace('-', "_");
                bindings.insert(
                    name,
                    ExternalBinding::ordinary(External::Library(library.clone())),
                );
            }
            let features = target
                .get("required-features")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let mut terms = Vec::new();
            for feature in features {
                terms.push(Condition::Atom(format!(
                    "feature={}",
                    feature.as_str().ok_or("invalid target feature")?
                )));
            }
            roots.push(Root {
                path,
                condition: Condition::all(terms),
                externals: bindings,
            });
        }
    }
    roots.sort_by(|a, b| a.path.cmp(&b.path));
    if roots.is_empty() {
        return Err("Rust targets are empty".into());
    }
    Ok(roots)
}

pub(crate) fn dependency_bindings(
    package: &Value,
    names: &[(String, String)],
    libraries: &BTreeMap<PathBuf, String>,
) -> Result<BTreeMap<String, ExternalBinding>, String> {
    let mut externals = BTreeMap::new();
    for name in ["std", "core", "alloc"] {
        externals.insert(
            name.into(),
            ExternalBinding::ordinary(External::Package(name.into())),
        );
    }
    for dependency in package["dependencies"]
        .as_array()
        .ok_or("dependencies missing")?
    {
        if !dependency["target"].is_null() {
            return Err("conditional Cargo dependencies require a reviewed resolver".into());
        }
        let development_only = match &dependency["kind"] {
            Value::Null => false,
            Value::String(kind) if kind == "dev" => true,
            Value::String(kind) if kind == "build" => continue,
            _ => return Err("unsupported Cargo dependency kind".into()),
        };
        let package_name = dependency["name"]
            .as_str()
            .ok_or("dependency name missing")?;
        let rename = dependency["rename"]
            .as_str()
            .map(|value| value.replace('-', "_"));
        let candidates: Vec<_> = names
            .iter()
            .filter(|(original, name)| {
                original == package_name && rename.as_ref().is_none_or(|rename| rename == name)
            })
            .collect();
        if candidates.len() != 1 {
            return Err("external crate name is missing or ambiguous".into());
        }
        let name = candidates[0].1.clone();
        let target = if let Some(path) = dependency["path"].as_str() {
            External::Library(
                libraries
                    .get(Path::new(path))
                    .ok_or("unknown local Cargo dependency")?
                    .clone(),
            )
        } else {
            External::Package(package_name.replace('-', "_"))
        };
        if let Some(existing) = externals.get_mut(&name) {
            if existing.target != target || existing.development_only == development_only {
                return Err("ambiguous external crate binding".into());
            }
            // The same resolved crate may appear in both normal and dev tables.
            // Only its real normal declaration admits production references.
            existing.development_only = false;
        } else {
            externals.insert(
                name,
                ExternalBinding {
                    target,
                    development_only,
                },
            );
        }
    }
    Ok(externals)
}
