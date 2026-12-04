use std::{
    collections::BTreeMap,
    env,
    error::Error,
    fs,
    path::{Path, PathBuf},
    process::Command,
};

use prost_reflect::{DescriptorPool, DynamicMessage, FileDescriptor, Value};
use serde::Deserialize;
use sha2::{Digest, Sha256};

use crate::{Diagnostic, OntologyInput, model::Source};

pub const PROFILE_PATH: &str = "ogentic/ontology/v1/options.proto";
pub const PROFILE: &str = include_str!("../../profile/ogentic/ontology/v1/options.proto");

pub struct CompiledDescriptor {
    pub pool: DescriptorPool,
    pub bytes: Vec<u8>,
    pub imports: BTreeMap<String, String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ImportLock {
    imports: BTreeMap<String, String>,
}

pub fn compile(input: &OntologyInput) -> Result<CompiledDescriptor, Vec<Diagnostic>> {
    let paths = source_paths(input)?;
    let imports = resolve_lock(input, &paths)?;
    let workspace = tempfile::tempdir().map_err(internal)?;
    let profile_path = workspace.path().join(PROFILE_PATH);
    write_source(&profile_path, PROFILE).map_err(internal)?;
    for path in &paths {
        write_source(&workspace.path().join(path), &input.files[*path]).map_err(internal)?;
    }

    let protoc = protoc_binary().map_err(internal)?;
    let include_path = protoc_include().map_err(internal)?;
    let output = Command::new(protoc)
        .current_dir(workspace.path())
        .args([
            "--proto_path=.",
            "--descriptor_set_out=descriptor.bin",
            "--include_imports",
            "--include_source_info",
        ])
        .arg("--proto_path")
        .arg(include_path)
        .args(paths.iter().copied())
        .output()
        .map_err(internal)?;
    if !output.status.success() {
        let output = String::from_utf8_lossy(&output.stderr);
        let messages: Vec<_> = output.lines().map(protoc_diagnostic).collect();
        if messages.is_empty() {
            return Err(vec![Diagnostic::error(
                "PROTOBUF",
                "Protobuf compilation failed",
                None,
            )]);
        }
        return Err(messages);
    }

    let bytes = fs::read(workspace.path().join("descriptor.bin")).map_err(internal)?;
    let pool = DescriptorPool::decode(bytes.as_slice()).map_err(internal)?;
    Ok(CompiledDescriptor {
        pool,
        bytes,
        imports,
    })
}

pub(crate) fn protoc_binary() -> Result<PathBuf, Box<dyn Error>> {
    if let Some(path) = env::var_os("OGENTIC_PROTOC") {
        return Ok(fs::canonicalize(path)?);
    }
    Ok(protoc_bin_vendored::protoc_bin_path()?)
}

fn protoc_include() -> Result<PathBuf, Box<dyn Error>> {
    if let Some(path) = env::var_os("OGENTIC_PROTOC_INCLUDE") {
        return Ok(fs::canonicalize(path)?);
    }
    Ok(protoc_bin_vendored::include_path()?)
}

fn source_paths(input: &OntologyInput) -> Result<Vec<&str>, Vec<Diagnostic>> {
    if input.files.len() > 64 || input.files.values().map(String::len).sum::<usize>() > 1_048_576 {
        return Err(vec![Diagnostic::error(
            "SOURCE_LIMIT",
            "An ontology accepts up to 64 files and 1 MiB of source",
            None,
        )]);
    }
    let mut paths = Vec::new();
    let mut diagnostics = Vec::new();
    for path in input.files.keys() {
        if path == "fixtures.json" || path == "ontology.lock" {
            continue;
        }
        let valid = path.len() <= 240
            && path.ends_with(".proto")
            && !path.starts_with("google/")
            && !path.starts_with("ogentic/ontology/")
            && path.split('/').all(|part| {
                !part.is_empty()
                    && !part.starts_with('.')
                    && !part.starts_with('-')
                    && part
                        .bytes()
                        .all(|byte| byte.is_ascii_alphanumeric() || b"._-".contains(&byte))
            });
        if valid {
            paths.push(path.as_str());
        } else {
            let source = Source {
                path: path.clone(),
                line: None,
            };
            diagnostics.push(Diagnostic::error(
                "SOURCE_PATH",
                "Expected a relative .proto path inside the schema directory",
                Some(&source),
            ));
        }
    }
    if paths.is_empty() {
        diagnostics.push(Diagnostic::error(
            "SOURCE_REQUIRED",
            "Add at least one .proto source file",
            None,
        ));
    }
    if diagnostics.is_empty() {
        Ok(paths)
    } else {
        Err(diagnostics)
    }
}

fn resolve_lock(
    input: &OntologyInput,
    paths: &[&str],
) -> Result<BTreeMap<String, String>, Vec<Diagnostic>> {
    let source = Source {
        path: "ontology.lock".to_owned(),
        line: None,
    };
    let mut diagnostics = Vec::new();
    let imports = match input.files.get("ontology.lock") {
        Some(lock) => match serde_json::from_str::<ImportLock>(lock) {
            Ok(lock) => lock.imports,
            Err(error) => {
                return Err(vec![Diagnostic::error(
                    "IMPORT_LOCK",
                    error.to_string(),
                    Some(&source),
                )]);
            }
        },
        None => BTreeMap::new(),
    };
    for (path, digest) in &imports {
        let pinned = paths.contains(&path.as_str())
            && format!("{:x}", Sha256::digest(input.files[path].as_bytes())) == *digest;
        if !pinned {
            diagnostics.push(Diagnostic::error(
                "IMPORT_DIGEST",
                format!("Import {path} must be a .proto source pinned to its lowercase SHA-256"),
                Some(&source),
            ));
        }
    }
    for path in paths.iter().filter(|path| path.starts_with("imports/")) {
        if !imports.contains_key(*path) {
            diagnostics.push(Diagnostic::error(
                "IMPORT_UNPINNED",
                format!("Pin vendored import {path} in ontology.lock"),
                Some(&source),
            ));
        }
    }
    if paths.iter().all(|path| imports.contains_key(*path)) {
        diagnostics.push(Diagnostic::error(
            "SOURCE_REQUIRED",
            "Add a project-owned .proto source alongside its pinned imports",
            Some(&source),
        ));
    }
    if diagnostics.is_empty() {
        Ok(imports)
    } else {
        Err(diagnostics)
    }
}

fn write_source(path: &Path, content: &str) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(path, content)
}

fn internal(error: impl std::fmt::Display) -> Vec<Diagnostic> {
    vec![Diagnostic::error("COMPILER_ERROR", error.to_string(), None)]
}

fn protoc_diagnostic(message: &str) -> Diagnostic {
    let parts: Vec<_> = message.splitn(4, ':').collect();
    if let [path, line, _, text] = parts.as_slice()
        && let Ok(line) = line.parse()
    {
        let source = Source {
            path: (*path).to_owned(),
            line: Some(line),
        };
        return Diagnostic::error("PROTOBUF", text.trim(), Some(&source));
    }
    Diagnostic::error("PROTOBUF", message, None)
}

pub fn location(file: &FileDescriptor, path: &[i32]) -> Source {
    let line = file
        .file_descriptor_proto()
        .source_code_info
        .as_ref()
        .and_then(|info| info.location.iter().find(|location| location.path == path))
        .and_then(|location| location.span.first())
        .map(|line| *line as u32 + 1);
    Source {
        path: file.name().to_owned(),
        line,
    }
}

pub fn option(
    pool: &DescriptorPool,
    options: &DynamicMessage,
    name: &str,
) -> Option<DynamicMessage> {
    let extension = pool.get_extension_by_name(&format!("ogentic.ontology.v1.{name}"))?;
    if !options.has_extension(&extension) {
        return None;
    }
    match options.get_extension(&extension).into_owned() {
        Value::Message(message) => Some(message),
        _ => None,
    }
}

pub fn string(options: &DynamicMessage, name: &str) -> Option<String> {
    match options.get_field_by_name(name)?.into_owned() {
        Value::String(value) if !value.is_empty() => Some(value),
        _ => None,
    }
}

pub fn flag(options: &DynamicMessage, name: &str) -> bool {
    options
        .get_field_by_name(name)
        .is_some_and(|value| matches!(*value, Value::Bool(true)))
}

pub fn enum_number(options: &DynamicMessage, name: &str) -> i32 {
    match options
        .get_field_by_name(name)
        .map(|value| value.into_owned())
    {
        Some(Value::EnumNumber(value)) => value,
        _ => 0,
    }
}

pub fn list<T>(
    options: &DynamicMessage,
    name: &str,
    decode: impl Fn(Value) -> Option<T>,
) -> Vec<T> {
    match options
        .get_field_by_name(name)
        .map(|value| value.into_owned())
    {
        Some(Value::List(values)) => values.into_iter().filter_map(decode).collect(),
        _ => Vec::new(),
    }
}
