use crate::model::{Condition, Namespace};
use syn::parse::Parser;
use syn::punctuated::Punctuated;
use syn::{Attribute, Expr, Lit, Meta, Path, Token};

#[derive(Clone)]
pub enum Effect {
    Reference {
        path: Path,
        namespace: Namespace,
        kind: String,
        when: Condition,
    },
    Documentation {
        relative: String,
        when: Condition,
    },
}

#[derive(Clone)]
pub struct Attributes {
    pub condition: Condition,
    pub path: Option<String>,
    pub effects: Vec<Effect>,
}

pub fn name(ident: &syn::Ident) -> String {
    ident.to_string().trim_start_matches("r#").to_string()
}

pub fn segments(path: &Path) -> Vec<String> {
    let mut values: Vec<_> = path
        .segments
        .iter()
        .map(|segment| name(&segment.ident))
        .collect();
    if path.leading_colon.is_some() {
        values.insert(0, String::new());
    }
    values
}

pub fn cfg(meta: &Meta, depth: usize) -> Result<Condition, String> {
    if depth > 32 {
        return Err("cfg expression is too deep".into());
    }
    match meta {
        Meta::Path(path) => {
            let names = segments(path);
            if names.len() != 1
                || !["test", "unix", "windows", "debug_assertions", "proc_macro"]
                    .contains(&names[0].as_str())
            {
                return Err("unknown cfg flag".into());
            }
            Ok(Condition::Atom(names[0].clone()))
        }
        Meta::NameValue(value) => {
            let key = value.path.get_ident().ok_or("invalid cfg key")?.to_string();
            if ![
                "feature",
                "target_os",
                "target_arch",
                "target_env",
                "target_family",
                "target_vendor",
                "target_pointer_width",
                "target_endian",
                "target_feature",
                "target_abi",
                "target_has_atomic",
                "panic",
            ]
            .contains(&key.as_str())
            {
                return Err(format!("unknown cfg key: {key}"));
            }
            let Expr::Lit(literal) = &value.value else {
                return Err("computed cfg value".into());
            };
            let Lit::Str(text) = &literal.lit else {
                return Err("non-string cfg value".into());
            };
            let value = text.value();
            if value.len() > 128 || value.chars().any(char::is_control) {
                return Err("invalid cfg value".into());
            }
            Ok(Condition::Atom(format!("{key}={value}")))
        }
        Meta::List(list) => {
            let key = list
                .path
                .get_ident()
                .ok_or("invalid cfg operator")?
                .to_string();
            let values = Punctuated::<Meta, Token![,]>::parse_terminated
                .parse2(list.tokens.clone())
                .map_err(|_| "invalid cfg grammar")?;
            if values.len() > 128 {
                return Err("cfg expression is too wide".into());
            }
            let values: Vec<_> = values
                .iter()
                .map(|v| cfg(v, depth + 1))
                .collect::<Result<_, _>>()?;
            match key.as_str() {
                "all" => Ok(Condition::all(values)),
                "any" => Ok(Condition::Any(values)),
                "not" if values.len() == 1 => Ok(Condition::Not(Box::new(values[0].clone()))),
                _ => Err("unknown cfg operator or arity".into()),
            }
        }
    }
}

fn string_value(meta: &Meta) -> Result<String, String> {
    let Meta::NameValue(value) = meta else {
        return Err("attribute requires a string".into());
    };
    let Expr::Lit(literal) = &value.value else {
        return Err("computed attribute value".into());
    };
    let Lit::Str(text) = &literal.lit else {
        return Err("attribute requires a string".into());
    };
    Ok(text.value())
}

pub fn read(attributes: &[Attribute]) -> Result<Attributes, String> {
    let mut result = Attributes {
        condition: Condition::always(),
        path: None,
        effects: Vec::new(),
    };
    for attribute in attributes {
        process(&attribute.meta, &Condition::always(), false, 0, &mut result)?;
    }
    Ok(result)
}

fn process(
    meta: &Meta,
    when: &Condition,
    conditional: bool,
    depth: usize,
    result: &mut Attributes,
) -> Result<(), String> {
    if depth > 32 {
        return Err("attribute nesting exceeds bound".into());
    }
    let names = segments(meta.path());
    let key = names.join("::");
    match key.as_str() {
        "cfg" => {
            let Meta::List(list) = meta else {
                return Err("cfg requires a predicate".into());
            };
            let predicate =
                syn::parse2::<Meta>(list.tokens.clone()).map_err(|_| "invalid cfg attribute")?;
            let predicate = cfg(&predicate, 0)?;
            let constraint = if conditional {
                Condition::Any(vec![Condition::Not(Box::new(when.clone())), predicate])
            } else {
                predicate
            };
            result.condition = Condition::all([result.condition.clone(), constraint]);
        }
        "cfg_attr" => {
            let Meta::List(list) = meta else {
                return Err("cfg_attr requires arguments".into());
            };
            let values = Punctuated::<Meta, Token![,]>::parse_terminated
                .parse2(list.tokens.clone())
                .map_err(|_| "invalid cfg_attr grammar")?;
            if values.len() < 2 {
                return Err("cfg_attr is incomplete".into());
            }
            let predicate = cfg(&values[0], 0)?;
            let branch = Condition::all([when.clone(), predicate]);
            for nested in values.iter().skip(1) {
                process(nested, &branch, true, depth + 1, result)?;
            }
        }
        "path" => {
            if conditional {
                return Err("conditional module paths are unsupported".into());
            }
            if result.path.replace(string_value(meta)?).is_some() {
                return Err("duplicate module path".into());
            }
        }
        "derive" => {
            let Meta::List(list) = meta else {
                return Err("derive requires paths".into());
            };
            let paths = Punctuated::<Path, Token![,]>::parse_terminated
                .parse2(list.tokens.clone())
                .map_err(|_| "invalid derive paths")?;
            for path in paths {
                result.effects.push(Effect::Reference {
                    path,
                    namespace: Namespace::Macro,
                    kind: "derive".into(),
                    when: when.clone(),
                });
            }
        }
        "serde" => {
            let Meta::List(list) = meta else {
                return Err("serde requires arguments".into());
            };
            let values = Punctuated::<Meta, Token![,]>::parse_terminated
                .parse2(list.tokens.clone())
                .map_err(|_| "invalid serde arguments")?;
            for value in values {
                let key = value
                    .path()
                    .get_ident()
                    .ok_or("invalid serde key")?
                    .to_string();
                match key.as_str() {
                    "with" | "serialize_with" | "deserialize_with" | "skip_serializing_if" => {
                        let path = syn::parse_str::<Path>(&string_value(&value)?)
                            .map_err(|_| "invalid serde callback path")?;
                        result.effects.push(Effect::Reference {
                            path,
                            namespace: Namespace::Value,
                            kind: "serde-callback".into(),
                            when: when.clone(),
                        });
                    }
                    "default" if matches!(value, Meta::NameValue(_)) => {
                        let path = syn::parse_str::<Path>(&string_value(&value)?)
                            .map_err(|_| "invalid serde default path")?;
                        result.effects.push(Effect::Reference {
                            path,
                            namespace: Namespace::Value,
                            kind: "serde-callback".into(),
                            when: when.clone(),
                        });
                    }
                    "rename" | "rename_all" | "rename_all_fields" | "alias" | "tag" | "content"
                    | "expecting" => {
                        string_value(&value)?;
                    }
                    "default"
                    | "skip"
                    | "skip_serializing"
                    | "skip_deserializing"
                    | "deny_unknown_fields"
                    | "flatten"
                    | "untagged"
                    | "transparent"
                    | "other" => {
                        if !matches!(value, Meta::Path(_)) {
                            return Err("unexpected serde marker argument".into());
                        }
                    }
                    _ => return Err(format!("unsupported serde grammar: {key}")),
                }
            }
        }
        "doc" => match meta {
            Meta::NameValue(value) => match &value.value {
                Expr::Lit(value) if matches!(value.lit, Lit::Str(_)) => {}
                Expr::Macro(value) if value.mac.path.is_ident("include_str") => {
                    let literal = syn::parse2::<syn::LitStr>(value.mac.tokens.clone())
                        .map_err(|_| "computed documentation input")?;
                    result.effects.push(Effect::Documentation {
                        relative: literal.value(),
                        when: when.clone(),
                    });
                }
                _ => return Err("unsupported documentation expression".into()),
            },
            Meta::List(list) => {
                let items = Punctuated::<Meta, Token![,]>::parse_terminated
                    .parse2(list.tokens.clone())
                    .map_err(|_| "invalid doc grammar")?;
                for item in items {
                    if !["hidden", "inline", "no_inline", "alias"]
                        .iter()
                        .any(|key| item.path().is_ident(key))
                    {
                        return Err("unsupported doc argument".into());
                    }
                }
            }
            _ => return Err("invalid doc attribute".into()),
        },
        "test" => {
            if !matches!(meta, Meta::Path(_)) {
                return Err("test attribute takes no arguments".into());
            }
            let test = if conditional {
                Condition::Any(vec![
                    Condition::Not(Box::new(when.clone())),
                    Condition::Atom("test".into()),
                ])
            } else {
                Condition::Atom("test".into())
            };
            result.condition = Condition::all([result.condition.clone(), test]);
        }
        "allow" | "warn" | "deny" | "forbid" | "expect" => {
            let Meta::List(list) = meta else {
                return Err("lint attribute requires names".into());
            };
            let values = Punctuated::<Meta, Token![,]>::parse_terminated
                .parse2(list.tokens.clone())
                .map_err(|_| "invalid lint attribute")?;
            for value in values {
                if !matches!(value, Meta::Path(_)) && !value.path().is_ident("reason") {
                    return Err("unsupported lint grammar".into());
                }
            }
        }
        "inline"
        | "cold"
        | "must_use"
        | "non_exhaustive"
        | "deprecated"
        | "repr"
        | "track_caller"
        | "ignore"
        | "should_panic"
        | "automatically_derived" => {
            // These compiler attributes carry no source path or executable expansion.
            if let Meta::List(list) = meta {
                Punctuated::<Meta, Token![,]>::parse_terminated
                    .parse2(list.tokens.clone())
                    .map_err(|_| "invalid compiler attribute")?;
            }
        }
        _ => {
            if let Meta::List(list) = meta {
                let values = Punctuated::<Meta, Token![,]>::parse_terminated
                    .parse2(list.tokens.clone())
                    .map_err(|_| "unsupported attribute macro arguments")?;
                for value in values {
                    let key = value
                        .path()
                        .get_ident()
                        .ok_or("invalid attribute option")?
                        .to_string();
                    if ![
                        "flavor",
                        "worker_threads",
                        "start_paused",
                        "unhandled_panic",
                    ]
                    .contains(&key.as_str())
                    {
                        return Err("unsupported attribute macro option".into());
                    }
                    let Meta::NameValue(value) = value else {
                        return Err("attribute option requires a literal".into());
                    };
                    if !matches!(value.value, Expr::Lit(_)) {
                        return Err("computed attribute option".into());
                    }
                }
            } else if !matches!(meta, Meta::Path(_)) {
                return Err("unsupported attribute macro value".into());
            }
            result.effects.push(Effect::Reference {
                path: meta.path().clone(),
                namespace: Namespace::Macro,
                kind: "attribute".into(),
                when: when.clone(),
            });
        }
    }
    Ok(())
}
