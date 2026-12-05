use std::collections::{BTreeMap, BTreeSet};

use ogentic_ontology::VerifiedManifest;
use serde::Serialize;

use crate::{Failure, github::ScopedGithub};

const ARTIFACT_PATHS: &[&str] = &[
    "generated/json-schemas.json",
    "generated/manifest.json",
    "generated/ontology.ttl",
    "generated/postgres.sql",
    "generated/shapes.ttl",
    "generated/types.rs",
    "generated/types.ts",
];

pub struct Workspace {
    root: String,
}

#[derive(Default)]
pub struct PreviousFiles {
    sources: BTreeSet<String>,
    wire: BTreeSet<String>,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(untagged)]
pub enum GitTreeChange {
    Write {
        path: String,
        mode: &'static str,
        #[serde(rename = "type")]
        kind: &'static str,
        content: String,
    },
    Delete {
        path: String,
        mode: &'static str,
        #[serde(rename = "type")]
        kind: &'static str,
        sha: Option<String>,
    },
}

pub fn valid_hash(value: &str, length: usize) -> bool {
    value.len() == length
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || matches!(byte, b'a'..=b'f'))
}

pub fn valid_branch(branch: &str) -> bool {
    !branch.is_empty()
        && branch.len() <= 255
        && !branch.starts_with('-')
        && !branch.ends_with('.')
        && !branch.contains("..")
        && branch.split('/').all(|part| {
            !part.is_empty()
                && !part.starts_with('.')
                && !part.ends_with(".lock")
                && part
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
        })
}

fn source_is_supported(path: &str) -> bool {
    matches!(path, "fixtures.json" | "ontology.lock")
        || (path.ends_with(".proto") && safe_path(path))
}

fn wire_is_supported(path: &str) -> bool {
    (path.ends_with(".rs") || path.ends_with(".ts")) && safe_path(path)
}

fn safe_path(path: &str) -> bool {
    path.len() <= 250
        && path.split('/').all(|part| {
            !part.is_empty()
                && !part.starts_with('.')
                && part
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
        })
}

impl Workspace {
    pub fn new(slug: &str, root: &str) -> Result<Self, Failure> {
        let valid_slug = !slug.is_empty()
            && slug.len() <= 80
            && slug.split('-').all(|part| {
                !part.is_empty()
                    && part
                        .bytes()
                        .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
            });
        if !valid_slug || root != format!("ontology/projects/{slug}") {
            return Err(Failure::terminal(
                "Invalid or unscoped ontology repository path",
            ));
        }
        Ok(Self {
            root: root.to_string(),
        })
    }

    pub fn head(&self, slug: &str, base_sha: &str, digest: &str) -> Result<String, Failure> {
        if !valid_hash(base_sha, 40) || !valid_hash(digest, 64) {
            return Err(Failure::terminal(
                "Invalid pinned commit or verified candidate digest",
            ));
        }
        Ok(format!("ogentic/ontology/{slug}/{base_sha}-{digest}"))
    }

    pub async fn base_manifest(
        &self,
        repo: &ScopedGithub<'_>,
        tree: &str,
    ) -> Result<Option<VerifiedManifest>, Failure> {
        let path = format!("{}/generated", self.root);
        let Some(directory) = find_directory(repo, tree, &path).await? else {
            return Ok(None);
        };
        let tree = repo.tree(&directory, false).await?;
        let Some(entry) = tree
            .tree
            .into_iter()
            .find(|item| item.path == "manifest.json")
        else {
            return Ok(None);
        };
        if entry.kind != "blob" || entry.mode != "100644" {
            return Err(Failure::terminal(
                "The protected base ontology manifest must be a regular file",
            ));
        }
        let json = repo.read_blob(&entry.sha, 1024 * 1024).await?;
        let manifest: VerifiedManifest = serde_json::from_str(&json)
            .map_err(|_| Failure::terminal("The protected base ontology manifest is invalid"))?;
        if !valid_hash(&manifest.revision, 64) {
            return Err(Failure::terminal(
                "The protected base ontology manifest has an invalid revision digest",
            ));
        }
        Ok(Some(manifest))
    }

    pub async fn previous_files(
        &self,
        repo: &ScopedGithub<'_>,
        tree: &str,
    ) -> Result<PreviousFiles, Failure> {
        let Some(project) = find_directory(repo, tree, &self.root).await? else {
            return Ok(PreviousFiles::default());
        };
        Ok(PreviousFiles {
            sources: existing_files(repo, &project, "schema", source_is_supported).await?,
            wire: existing_files(repo, &project, "generated/wire", wire_is_supported).await?,
        })
    }

    pub fn validate(
        &self,
        sources: &BTreeMap<String, String>,
        artifacts: &BTreeMap<String, String>,
    ) -> Result<(), Failure> {
        if sources.keys().any(|path| !source_is_supported(path)) {
            return Err(Failure::terminal(
                "The verified candidate contains an unsupported ontology source path",
            ));
        }
        if ARTIFACT_PATHS
            .iter()
            .any(|path| !artifacts.contains_key(*path))
            || artifacts.keys().any(|path| {
                !ARTIFACT_PATHS.contains(&path.as_str())
                    && !path
                        .strip_prefix("generated/wire/")
                        .is_some_and(wire_is_supported)
            })
        {
            return Err(Failure::terminal(
                "The verified candidate has an unexpected generated artifact",
            ));
        }
        Ok(())
    }

    pub fn changes(
        &self,
        sources: BTreeMap<String, String>,
        artifacts: BTreeMap<String, String>,
        previous: PreviousFiles,
    ) -> Result<Vec<GitTreeChange>, Failure> {
        self.validate(&sources, &artifacts)?;
        let mut changes = Vec::new();
        for path in previous.sources {
            if !sources.contains_key(&path) {
                changes.push(delete(format!("{}/schema/{path}", self.root)));
            }
        }
        for path in previous.wire {
            let path = format!("generated/wire/{path}");
            if !artifacts.contains_key(&path) {
                changes.push(delete(format!("{}/{path}", self.root)));
            }
        }
        for (path, content) in sources {
            changes.push(write(format!("{}/schema/{path}", self.root), content));
        }
        for (path, content) in artifacts {
            changes.push(write(format!("{}/{path}", self.root), content));
        }
        Ok(changes)
    }
}

fn delete(path: String) -> GitTreeChange {
    GitTreeChange::Delete {
        path,
        mode: "100644",
        kind: "blob",
        sha: None,
    }
}

fn write(path: String, content: String) -> GitTreeChange {
    GitTreeChange::Write {
        path,
        mode: "100644",
        kind: "blob",
        content,
    }
}

async fn existing_files(
    repo: &ScopedGithub<'_>,
    tree: &str,
    path: &str,
    supported: impl Fn(&str) -> bool,
) -> Result<BTreeSet<String>, Failure> {
    let Some(directory) = find_directory(repo, tree, path).await? else {
        return Ok(BTreeSet::new());
    };
    let tree = repo.tree(&directory, true).await?;
    let files = tree
        .tree
        .into_iter()
        .filter(|item| item.kind != "tree" && supported(&item.path));
    let mut result = BTreeSet::new();
    for file in files {
        if file.kind != "blob" || file.mode != "100644" {
            return Err(Failure::terminal(
                "Existing ontology files must be regular files",
            ));
        }
        result.insert(file.path);
    }
    Ok(result)
}

async fn find_directory(
    repo: &ScopedGithub<'_>,
    tree: &str,
    path: &str,
) -> Result<Option<String>, Failure> {
    let mut sha = tree.to_string();
    for directory in path.split('/') {
        let tree = repo.tree(&sha, false).await?;
        let Some(entry) = tree.tree.into_iter().find(|item| item.path == directory) else {
            return Ok(None);
        };
        if entry.kind != "tree" || entry.mode != "040000" {
            return Err(Failure::terminal(
                "An ontology repository directory is a non-directory Git object",
            ));
        }
        sha = entry.sha;
    }
    Ok(Some(sha))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn artifacts() -> BTreeMap<String, String> {
        ARTIFACT_PATHS
            .iter()
            .map(|path| (path.to_string(), "generated".to_string()))
            .collect()
    }

    #[test]
    fn confines_complete_snapshots_and_deletions_to_project_paths() {
        let root = Workspace::new("demo", "ontology/projects/demo").unwrap();
        assert!(Workspace::new("demo", ".github/workflows").is_err());
        assert!(Workspace::new("demo", "ontology/projects/other").is_err());
        let files = BTreeMap::from([("example/current.proto".to_string(), "source".to_string())]);
        let previous = PreviousFiles {
            sources: BTreeSet::from(["obsolete.proto".to_string()]),
            wire: BTreeSet::from(["typescript/old_pb.ts".to_string()]),
        };
        let mut outputs = artifacts();
        outputs.insert(
            "generated/wire/typescript/current_pb.ts".to_string(),
            "wire".to_string(),
        );
        let changes = root.changes(files.clone(), outputs, previous).unwrap();
        assert_eq!(
            changes[0],
            GitTreeChange::Delete {
                path: "ontology/projects/demo/schema/obsolete.proto".to_string(),
                mode: "100644",
                kind: "blob",
                sha: None,
            }
        );
        assert_eq!(
            changes[1],
            delete("ontology/projects/demo/generated/wire/typescript/old_pb.ts".to_string())
        );
        assert_eq!(
            changes[2],
            write(
                "ontology/projects/demo/schema/example/current.proto".to_string(),
                "source".to_string()
            )
        );
        let escaping_sources = BTreeMap::from([(
            "../../.github/workflows/evil.proto".to_string(),
            "no".to_string(),
        )]);
        assert!(
            root.changes(escaping_sources, artifacts(), PreviousFiles::default())
                .is_err()
        );
        let mut escaping_artifacts = artifacts();
        escaping_artifacts.insert(".github/workflows/ci.yml".to_string(), "no".to_string());
        assert!(
            root.changes(files, escaping_artifacts, PreviousFiles::default())
                .is_err()
        );
    }

    #[test]
    fn candidate_branch_is_tied_to_both_candidate_and_base() {
        let workspace = Workspace::new("demo", "ontology/projects/demo").unwrap();
        let digest = "1".repeat(64);
        let base = "2".repeat(40);
        let branch = workspace.head("demo", &base, &digest).unwrap();
        assert_eq!(branch, format!("ogentic/ontology/demo/{base}-{digest}"));
        assert!(valid_branch(&branch));
        assert!(valid_branch("release/v1.1"));
        assert!(!valid_branch("main/../../other"));
        assert!(!valid_branch("main.lock"));
        assert!(workspace.head("demo", &base, "../../bad").is_err());
    }
}
