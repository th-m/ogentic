use std::{
    collections::BTreeMap,
    env, fs,
    io::Write,
    path::{Path, PathBuf},
    process::ExitCode,
};

use ogentic_ontology::{OntologyInput, VerificationReport, VerifiedManifest, compile};

const USAGE: &str = "Usage: ogentic-ontology <verify|generate|check|read|diff> --project DIR [--base MANIFEST] [--entity IRI_OR_NAME] [--json]";

fn main() -> ExitCode {
    match run() {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::FAILURE,
        Err(error) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
    }
}

fn run() -> Result<bool, Box<dyn std::error::Error>> {
    let mut arguments = env::args().skip(1);
    let Some(command) = arguments.next() else {
        return Err(USAGE.into());
    };
    if ["--help", "-h", "help"].contains(&command.as_str()) {
        println!("{USAGE}");
        return Ok(true);
    }
    if !["verify", "generate", "check", "read", "diff"].contains(&command.as_str()) {
        return Err(USAGE.into());
    }

    let mut project = None;
    let mut base = None;
    let mut entity = None;
    let mut json = false;
    while let Some(argument) = arguments.next() {
        match argument.as_str() {
            "--project" if project.is_none() => project = arguments.next().map(PathBuf::from),
            "--base" if base.is_none() => base = arguments.next().map(PathBuf::from),
            "--entity" if entity.is_none() => entity = arguments.next(),
            "--json" => json = true,
            _ => return Err(USAGE.into()),
        }
    }
    let project = project.ok_or(USAGE)?;
    if command == "diff" && base.is_none() || command != "read" && entity.is_some() {
        return Err(USAGE.into());
    }

    let input = load_sources(&project.join("schema"))?;
    let current_manifest = project.join("generated/manifest.json");
    let base = base
        .as_deref()
        .or_else(|| {
            (["check", "generate"].contains(&command.as_str()) && current_manifest.is_file())
                .then_some(current_manifest.as_path())
        })
        .map(load_manifest)
        .transpose()?;
    let report = compile(&input, base.as_ref());

    if json && !report.verified {
        println!("{}", serde_json::to_string_pretty(&report)?);
        return Ok(false);
    }
    if !report.verified {
        print_diagnostics(&report);
        return Ok(false);
    }

    let manifest = report
        .manifest
        .as_ref()
        .expect("verified reports include manifests");
    match command.as_str() {
        "generate" => {
            let stale = stale_wire_files(&project, &report.artifacts)?;
            for (path, contents) in &report.artifacts {
                write_generated(&project, Path::new(path), contents)?;
            }
            for path in stale {
                fs::remove_file(project.join(path))?;
            }
        }
        "check" => {
            let mut stale = false;
            for (path, contents) in &report.artifacts {
                if fs::read(project.join(path)).ok().as_deref() != Some(contents.as_bytes()) {
                    eprintln!("Stale generated artifact {path}");
                    stale = true;
                }
            }
            for path in stale_wire_files(&project, &report.artifacts)? {
                eprintln!("Unexpected generated artifact {}", path.display());
                stale = true;
            }
            if stale {
                return Ok(false);
            }
        }
        "read" => {
            if let Some(requested) = entity {
                let found = manifest
                    .entities
                    .iter()
                    .find(|(iri, entity)| *iri == &requested || entity.name == requested);
                let Some((iri, entry)) = found else {
                    return Err(format!("Unknown ontology entity {requested}").into());
                };
                println!(
                    "{}",
                    serde_json::to_string_pretty(&serde_json::json!({
                        "iri": iri, "revision": manifest.revision, "entity": entry,
                    }))?
                );
            } else {
                println!("{}", serde_json::to_string_pretty(manifest)?);
            }
            return Ok(true);
        }
        "diff" => {
            println!("{}", serde_json::to_string_pretty(&report.changes)?);
            return Ok(true);
        }
        _ => {}
    }

    if json {
        println!("{}", serde_json::to_string_pretty(&report)?);
    } else {
        print_diagnostics(&report);
        println!(
            "Verified ontology {} ({})",
            manifest.ontology_iri, manifest.revision
        );
    }
    Ok(true)
}

fn write_generated(
    project: &Path,
    relative: &Path,
    contents: &str,
) -> Result<(), Box<dyn std::error::Error>> {
    let mut parent = project.to_owned();
    for component in relative
        .parent()
        .ok_or("Expected a generated output directory")?
        .components()
    {
        parent.push(component);
        match fs::symlink_metadata(&parent) {
            Ok(metadata) if metadata.is_dir() => {}
            Ok(_) => {
                return Err(format!(
                    "Generated output directory {} must not be a symbolic link",
                    parent.display()
                )
                .into());
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => fs::create_dir(&parent)?,
            Err(error) => return Err(error.into()),
        }
    }
    let mut temporary = tempfile::NamedTempFile::new_in(parent)?;
    temporary.write_all(contents.as_bytes())?;
    temporary.persist(project.join(relative))?;
    Ok(())
}

fn stale_wire_files(
    project: &Path,
    artifacts: &BTreeMap<String, String>,
) -> Result<Vec<PathBuf>, Box<dyn std::error::Error>> {
    let generated = project.join("generated");
    let root = generated.join("wire");
    for directory in [&generated, &root] {
        match fs::symlink_metadata(directory) {
            Ok(metadata) if metadata.is_dir() => {}
            Ok(_) => {
                return Err(format!(
                    "Generated output directory {} must not be a symbolic link",
                    directory.display()
                )
                .into());
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(error.into()),
        }
    }
    let mut pending = vec![root];
    let mut stale = Vec::new();
    while let Some(directory) = pending.pop() {
        for entry in fs::read_dir(directory)? {
            let entry = entry?;
            let kind = entry.file_type()?;
            let path = entry.path();
            if kind.is_dir() {
                pending.push(path);
            } else if path
                .extension()
                .is_some_and(|extension| extension == "rs" || extension == "ts")
            {
                let relative = path.strip_prefix(project)?;
                let key = portable_path(relative);
                if !artifacts.contains_key(&key) {
                    stale.push(relative.to_owned());
                }
            }
        }
    }
    stale.sort();
    Ok(stale)
}

fn load_sources(root: &Path) -> Result<OntologyInput, Box<dyn std::error::Error>> {
    let mut pending = vec![root.to_owned()];
    let mut files = BTreeMap::new();
    while let Some(directory) = pending.pop() {
        for entry in fs::read_dir(&directory)? {
            let entry = entry?;
            let kind = entry.file_type()?;
            let path = entry.path();
            if kind.is_dir() {
                pending.push(path);
            } else if kind.is_file() {
                let relative = path.strip_prefix(root)?;
                let relative = portable_path(relative);
                files.insert(relative, fs::read_to_string(path)?);
            } else {
                return Err(format!(
                    "Schema source {} must be a regular file or directory",
                    path.display()
                )
                .into());
            }
        }
    }
    Ok(OntologyInput { files })
}

fn portable_path(path: &Path) -> String {
    path.components()
        .map(|part| part.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("/")
}

fn load_manifest(path: &Path) -> Result<VerifiedManifest, Box<dyn std::error::Error>> {
    Ok(serde_json::from_slice(&fs::read(path)?)?)
}

fn print_diagnostics(report: &VerificationReport) {
    for diagnostic in &report.diagnostics {
        let path = diagnostic.path.as_deref().unwrap_or("ontology");
        let location = diagnostic
            .line
            .map_or_else(|| path.to_owned(), |line| format!("{path}:{line}"));
        eprintln!("{location} [{}] {}", diagnostic.code, diagnostic.message);
    }
}
