mod attributes;
mod graph;
mod load;
mod macros;
mod model;
mod resolve;
#[cfg(test)]
mod tests;
mod walk;

fn run() -> Result<model::Facts, String> {
    let arguments: Vec<_> = std::env::args_os().skip(1).collect();
    if arguments.len() != 2 || arguments[0] != "--root" {
        return Err("usage: module-facts --root <repository>".into());
    }
    let mut graph = load::repository(std::path::Path::new(&arguments[1]))?;
    graph::collect(&mut graph);
    Ok(walk::analyze(graph))
}

fn main() {
    match run() {
        Ok(facts) => {
            match serde_json::to_string(&facts) {
                Ok(output) => println!("{output}"),
                Err(_) => {
                    eprintln!("module facts cannot be serialized");
                    std::process::exit(2);
                }
            }
            if !facts.diagnostics.is_empty() {
                std::process::exit(1);
            }
        }
        Err(error) => {
            eprintln!("module facts input rejected: {error}");
            std::process::exit(2);
        }
    }
}
