use std::{
    collections::BTreeMap,
    env,
    error::Error,
    fs,
    path::{Path, PathBuf},
    process::Command,
};

use prost::Message;

use crate::{Diagnostic, OntologyInput, descriptor};

pub(crate) fn generate(
    descriptors: &[u8],
    input: &OntologyInput,
) -> Result<BTreeMap<String, String>, Vec<Diagnostic>> {
    generate_artifacts(descriptors, input).map_err(|error| {
        vec![Diagnostic::error(
            "WIRE_GENERATION",
            error.to_string(),
            None,
        )]
    })
}

fn generate_artifacts(
    descriptors: &[u8],
    input: &OntologyInput,
) -> Result<BTreeMap<String, String>, Box<dyn Error>> {
    let workspace = tempfile::tempdir()?;
    let descriptor_file = workspace.path().join("descriptor.pb");
    fs::write(&descriptor_file, descriptors)?;

    let rust = workspace.path().join("rust");
    fs::create_dir(&rust)?;
    prost_build::Config::new()
        .out_dir(&rust)
        .include_file("mod.rs")
        .compile_fds(prost_types::FileDescriptorSet::decode(descriptors)?)?;

    let typescript = workspace.path().join("typescript");
    fs::create_dir(&typescript)?;
    let plugin = protoc_gen_es_path()?;
    let mut command = Command::new(descriptor::protoc_binary()?);
    command
        .current_dir(workspace.path())
        .arg(format!("--descriptor_set_in={}", descriptor_file.display()))
        .arg(format!("--plugin=protoc-gen-es={}", plugin.display()))
        .arg(format!("--es_out={}", typescript.display()))
        .arg("--es_opt=target=ts")
        .args(input.files.keys().filter(|path| path.ends_with(".proto")))
        .arg(descriptor::PROFILE_PATH);
    let result = command.output()?;
    if !result.status.success() {
        return Err(format!(
            "Protobuf-ES generation failed: {}",
            String::from_utf8_lossy(&result.stderr).trim()
        )
        .into());
    }

    let mut artifacts = BTreeMap::new();
    collect(&rust, &rust, "rust", &mut artifacts)?;
    collect(&typescript, &typescript, "typescript", &mut artifacts)?;
    Ok(artifacts)
}

fn protoc_gen_es_path() -> Result<PathBuf, Box<dyn Error>> {
    if let Some(configured) = env::var_os("OGENTIC_PROTOC_GEN_ES") {
        return Ok(fs::canonicalize(configured)?);
    }
    let working_directory = env::current_dir()?;
    working_directory
        .ancestors()
        .map(|directory| directory.join("node_modules/.bin/protoc-gen-es"))
        .find(|candidate| candidate.is_file())
        .ok_or_else(|| {
            "Protobuf-ES generator missing. Run npm ci or set OGENTIC_PROTOC_GEN_ES.".into()
        })
}

fn collect(
    root: &Path,
    directory: &Path,
    language: &str,
    artifacts: &mut BTreeMap<String, String>,
) -> Result<(), Box<dyn Error>> {
    for entry in fs::read_dir(directory)? {
        let entry = entry?;
        let path = entry.path();
        if entry.file_type()?.is_dir() {
            collect(root, &path, language, artifacts)?;
        } else {
            let path_parts = path
                .strip_prefix(root)?
                .components()
                .map(|component| component.as_os_str().to_string_lossy())
                .collect::<Vec<_>>();
            let name = path_parts.join("/");
            artifacts.insert(
                format!("generated/wire/{language}/{name}"),
                fs::read_to_string(&path)?,
            );
        }
    }
    Ok(())
}
