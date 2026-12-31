use crate::attributes;
use proc_macro2::TokenStream;
use syn::parse::{Parse, ParseStream, Parser};
use syn::punctuated::Punctuated;
use syn::{Expr, Ident, Pat, Token, braced, bracketed};

pub enum Part {
    Expression(Box<Expr>),
    PatternGuard {
        expression: Box<Expr>,
        pattern: Box<Pat>,
        guard: Option<Box<Expr>>,
    },
    Select {
        pattern: Box<Pat>,
        future: Box<Expr>,
        condition: Option<Box<Expr>>,
        body: Box<Expr>,
    },
    Include(String),
}

fn expressions(tokens: TokenStream) -> Result<Vec<Part>, String> {
    Ok(Punctuated::<Expr, Token![,]>::parse_terminated
        .parse2(tokens)
        .map_err(|_| "invalid expression-list macro")?
        .into_iter()
        .map(|value| Part::Expression(Box::new(value)))
        .collect())
}

pub fn parse(canonical: &[String], tokens: TokenStream) -> Result<Vec<Part>, String> {
    let names: Vec<_> = canonical.iter().map(String::as_str).collect();
    match names.as_slice() {
        [
            "std" | "core",
            "assert" | "assert_eq" | "assert_ne" | "debug_assert" | "debug_assert_eq"
            | "debug_assert_ne" | "eprint" | "eprintln" | "format" | "panic" | "print" | "println"
            | "unreachable" | "write" | "writeln" | "todo" | "concat",
        ] => expressions(tokens),
        ["std" | "core", "include_bytes" | "include_str"] => {
            let value = syn::parse2::<syn::LitStr>(tokens)
                .map_err(|_| "include input must be one literal relative path")?;
            Ok(vec![Part::Include(value.value())])
        }
        ["std" | "core", "vec"] => VecBody::parse
            .parse2(tokens)
            .map(|value| value.0)
            .map_err(|_| "unsupported vec grammar".into()),
        ["std" | "core", "matches"] => MatchesBody::parse
            .parse2(tokens)
            .map(|value| vec![value.0])
            .map_err(|_| "unsupported matches grammar".into()),
        ["std" | "core", "cfg"] => {
            let predicate = syn::parse2::<syn::Meta>(tokens).map_err(|_| "invalid cfg macro")?;
            attributes::cfg(&predicate, 0)?;
            Ok(Vec::new())
        }
        ["serde_json", "json"] => JsonBody::parse
            .parse2(tokens)
            .map(|value| value.0)
            .map_err(|_| "unsupported serde_json::json grammar".into()),
        ["tokio", "select"] => SelectBody::parse
            .parse2(tokens)
            .map(|value| value.0)
            .map_err(|_| "unsupported tokio::select grammar".into()),
        ["tokio", "join" | "try_join"] => {
            let parsed = JoinBody::parse
                .parse2(tokens)
                .map_err(|_| "unsupported tokio join grammar")?;
            Ok(parsed.0)
        }
        ["tokio", "pin"] => {
            let names = Punctuated::<Ident, Token![,]>::parse_terminated
                .parse2(tokens)
                .map_err(|_| "unsupported tokio::pin grammar")?;
            names
                .into_iter()
                .map(|name| {
                    syn::parse_str::<Expr>(&name.to_string())
                        .map(|value| Part::Expression(Box::new(value)))
                        .map_err(|_| "invalid pin identifier".into())
                })
                .collect()
        }
        _ => Err(format!(
            "macro grammar is not reviewed: {}",
            canonical.join("::")
        )),
    }
}

struct VecBody(Vec<Part>);
impl Parse for VecBody {
    fn parse(input: ParseStream<'_>) -> syn::Result<Self> {
        let mut output = Vec::new();
        if input.is_empty() {
            return Ok(Self(output));
        }
        output.push(Part::Expression(input.parse()?));
        if input.peek(Token![;]) {
            input.parse::<Token![;]>()?;
            output.push(Part::Expression(input.parse()?));
        } else {
            while !input.is_empty() {
                input.parse::<Token![,]>()?;
                if input.is_empty() {
                    break;
                }
                output.push(Part::Expression(input.parse()?));
            }
        }
        Ok(Self(output))
    }
}

struct MatchesBody(Part);
impl Parse for MatchesBody {
    fn parse(input: ParseStream<'_>) -> syn::Result<Self> {
        let expression = input.parse()?;
        input.parse::<Token![,]>()?;
        let pattern = Box::new(Pat::parse_multi_with_leading_vert(input)?);
        let guard = if input.peek(Token![if]) {
            input.parse::<Token![if]>()?;
            Some(input.parse()?)
        } else {
            None
        };
        if input.peek(Token![,]) {
            input.parse::<Token![,]>()?;
        }
        Ok(Self(Part::PatternGuard {
            expression,
            pattern,
            guard,
        }))
    }
}

struct JoinBody(Vec<Part>);
impl Parse for JoinBody {
    fn parse(input: ParseStream<'_>) -> syn::Result<Self> {
        if input.peek(Ident) && input.peek2(Token![;]) {
            let id: Ident = input.parse()?;
            if id != "biased" {
                return Err(input.error("unknown join mode"));
            }
            input.parse::<Token![;]>()?;
        }
        Ok(Self(
            Punctuated::<Expr, Token![,]>::parse_terminated(input)?
                .into_iter()
                .map(|value| Part::Expression(Box::new(value)))
                .collect(),
        ))
    }
}

struct SelectBody(Vec<Part>);
impl Parse for SelectBody {
    fn parse(input: ParseStream<'_>) -> syn::Result<Self> {
        let mut output = Vec::new();
        if input.peek(Ident) && input.peek2(Token![;]) {
            let id: Ident = input.parse()?;
            if id != "biased" {
                return Err(input.error("unknown select mode"));
            }
            input.parse::<Token![;]>()?;
        }
        while !input.is_empty() {
            if input.peek(Token![else]) {
                input.parse::<Token![else]>()?;
                input.parse::<Token![=>]>()?;
                output.push(Part::Expression(input.parse()?));
            } else {
                let pattern = Box::new(Pat::parse_multi_with_leading_vert(input)?);
                input.parse::<Token![=]>()?;
                let future = input.parse()?;
                let condition = if input.peek(Token![,]) {
                    input.parse::<Token![,]>()?;
                    input.parse::<Token![if]>()?;
                    Some(input.parse()?)
                } else {
                    None
                };
                input.parse::<Token![=>]>()?;
                let body = input.parse()?;
                output.push(Part::Select {
                    pattern,
                    future,
                    condition,
                    body,
                });
            }
            if input.peek(Token![,]) {
                input.parse::<Token![,]>()?;
            }
        }
        Ok(Self(output))
    }
}

struct JsonBody(Vec<Part>);
impl Parse for JsonBody {
    fn parse(input: ParseStream<'_>) -> syn::Result<Self> {
        let mut output = Vec::new();
        json_value(input, &mut output, 0)?;
        Ok(Self(output))
    }
}

fn json_value(input: ParseStream<'_>, output: &mut Vec<Part>, depth: usize) -> syn::Result<()> {
    if depth > 128 {
        return Err(input.error("JSON macro nesting exceeds bound"));
    }
    if input.peek(syn::token::Brace) {
        let values;
        braced!(values in input);
        while !values.is_empty() {
            let key: Expr = values.parse()?;
            output.push(Part::Expression(Box::new(key)));
            values.parse::<Token![:]>()?;
            json_value(&values, output, depth + 1)?;
            if !values.is_empty() {
                values.parse::<Token![,]>()?;
            }
        }
    } else if input.peek(syn::token::Bracket) {
        let values;
        bracketed!(values in input);
        while !values.is_empty() {
            json_value(&values, output, depth + 1)?;
            if !values.is_empty() {
                values.parse::<Token![,]>()?;
            }
        }
    } else if input.peek(Ident) {
        let fork = input.fork();
        let id: Ident = fork.parse()?;
        if id == "null" {
            input.parse::<Ident>()?;
        } else {
            output.push(Part::Expression(input.parse()?));
        }
    } else {
        output.push(Part::Expression(input.parse()?));
    }
    Ok(())
}
