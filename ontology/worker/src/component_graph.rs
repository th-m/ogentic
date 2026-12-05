use std::{
    collections::{BTreeMap, BTreeSet},
    env,
    path::PathBuf,
    process::Stdio,
    sync::Arc,
    time::Duration,
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::types::Json;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::Command,
    task::JoinSet,
    time::{sleep, timeout},
};
use uuid::Uuid;

use crate::{
    Candidate, Failure, JOB_TIMEOUT, JobKind, RECONCILE_TIMEOUT, TrackedPr, Worker,
    ensure_base_current,
    github::{Access, Repository, ScopedGithub, TreeEntry},
    open_candidate, pinned_commit, pr_state, valid_protected_branch, validate_pr, validate_pr_url,
    workspace::{GitTreeChange, valid_hash},
};

const GRAPH_PATH: &str = "graph.json";
const MANIFEST_PATH: &str = "manifest.json";
const EXPORT_FORMAT: &str = "ogentic.harness.graph-export.v1";
const MAX_GRAPH_BYTES: usize = 1024 * 1024;
const MAX_PROJECTION_BYTES: usize = 1024 * 1024;
const MAX_ANCHORED_SOURCE_BYTES: usize = 1024 * 1024;
const MAX_SOURCE_FILES: usize = 256;
const MAX_PROJECTION_FILES: usize = 16;

type Artifacts = BTreeMap<String, String>;

#[derive(Deserialize)]
struct ComponentJob {
    id: Uuid,
    lease_token: Uuid,
    kind: JobKind,
    project_slug: String,
    graph: Value,
    repository: String,
    repository_id: i64,
    installation_id: i64,
    base_branch: String,
    source_path: String,
    revision_id: Option<Uuid>,
    base_sha: Option<String>,
    digest: Option<String>,
    artifacts: Option<Artifacts>,
}

#[derive(Deserialize)]
struct ComponentPr {
    #[serde(flatten)]
    pr: TrackedPr,
    artifacts: Artifacts,
}

struct ComponentWorkspace<'a> {
    slug: &'a str,
    root: &'a str,
}

impl<'a> ComponentWorkspace<'a> {
    fn new(slug: &'a str, root: &'a str) -> Result<Self, Failure> {
        if !valid_slug(slug) || root != format!("harness/projects/{slug}") {
            return Err(Failure::terminal(
                "Invalid or unscoped component graph repository path",
            ));
        }
        Ok(Self { slug, root })
    }

    fn head(&self, base_sha: &str, digest: &str) -> Result<String, Failure> {
        if !valid_hash(base_sha, 40) || !valid_hash(digest, 64) {
            return Err(Failure::terminal(
                "Invalid pinned component graph base or digest",
            ));
        }
        Ok(format!(
            "ogentic/components/{}/{base_sha}-{digest}",
            self.slug
        ))
    }

    fn changes(&self, artifacts: &Artifacts) -> Result<Vec<GitTreeChange>, Failure> {
        let (graph, manifest) = export_files(artifacts)?;
        Ok([(GRAPH_PATH, graph), (MANIFEST_PATH, manifest)]
            .into_iter()
            .map(|(path, content)| GitTreeChange::Write {
                path: format!("{}/{path}", self.root),
                mode: "100644",
                kind: "blob",
                content: content.to_owned(),
            })
            .collect())
    }

    async fn check_base_paths(
        &self,
        repo: &ScopedGithub<'_>,
        tree_sha: &str,
    ) -> Result<(), Failure> {
        let mut tree = PinnedTree::new(repo, tree_sha);
        for path in [GRAPH_PATH, MANIFEST_PATH] {
            let path = format!("{}/{path}", self.root);
            if !matches!(
                tree.file(&path).await?,
                GitFile::Absent
                    | GitFile::Regular {
                        executable: false,
                        ..
                    }
            ) {
                return Err(Failure::terminal(
                    "Managed component graph exports must be regular files inside their project directory",
                ));
            }
        }
        Ok(())
    }
}

impl Worker {
    pub async fn run_component_graph_jobs(&self) {
        loop {
            let job = sqlx::query_scalar::<_, Option<Json<ComponentJob>>>(
                "select component_graph_private.claim_job()",
            )
            .fetch_one(&self.database)
            .await;
            match job {
                Ok(Some(Json(job))) => self.run_component_graph_job(job).await,
                Ok(None) => sleep(Duration::from_secs(2)).await,
                Err(_) => {
                    eprintln!("Could not claim a component graph job");
                    sleep(Duration::from_secs(10)).await;
                }
            }
        }
    }

    async fn run_component_graph_job(&self, job: ComponentJob) {
        let result = timeout(JOB_TIMEOUT, self.process_component_graph_job(&job))
            .await
            .unwrap_or_else(|_| Err(Failure::transient("Component graph job timed out")));
        let status = match result {
            Ok(status) => Ok(status),
            Err(error) => {
                sqlx::query_scalar("select component_graph_private.fail_job($1, $2, $3, $4)")
                    .bind(job.id)
                    .bind(job.lease_token)
                    .bind(error.message)
                    .bind(error.retryable)
                    .fetch_one(&self.database)
                    .await
            }
        };
        match status {
            Ok(status) => eprintln!("Component graph job {}: {status}", job.id),
            Err(_) => eprintln!(
                "Could not record component graph job {} outcome. Its lease will expire.",
                job.id
            ),
        }
    }

    async fn process_component_graph_job(&self, job: &ComponentJob) -> Result<String, Failure> {
        let workspace = ComponentWorkspace::new(&job.project_slug, &job.source_path)?;
        let repository = Repository::new(&job.repository, job.repository_id, job.installation_id)?;
        if !valid_protected_branch(&job.base_branch) {
            return Err(Failure::terminal(
                "Invalid protected branch for linked repository",
            ));
        }
        self.ensure_component_job_current(job).await?;
        match job.kind {
            JobKind::Verify => {
                self.verify_component_graph(job, &workspace, &repository)
                    .await
            }
            JobKind::OpenPr => {
                self.publish_component_graph(job, &workspace, &repository)
                    .await
            }
        }
    }

    async fn ensure_component_job_current(&self, job: &ComponentJob) -> Result<(), Failure> {
        let current: bool =
            sqlx::query_scalar("select component_graph_private.job_is_current($1, $2)")
                .bind(job.id)
                .bind(job.lease_token)
                .fetch_one(&self.database)
                .await
                .map_err(|_| {
                    Failure::transient("Could not recheck the component graph job lease")
                })?;
        if current {
            Ok(())
        } else {
            Err(Failure::terminal(
                "The component graph lease, draft or editor access changed",
            ))
        }
    }

    async fn verify_component_graph(
        &self,
        job: &ComponentJob,
        workspace: &ComponentWorkspace<'_>,
        repository: &Repository,
    ) -> Result<String, Failure> {
        let repo = self.github.scope(repository, Access::Verify).await?;
        let base_sha = repo
            .branch(&job.base_branch)
            .await?
            .ok_or_else(|| Failure::terminal("The linked protected branch is missing"))?;
        let base = pinned_commit(&repo, &base_sha).await?;
        let candidate =
            checked_export(&repo, &base.tree.sha, workspace, &base_sha, &job.graph).await?;
        let (digest, report, artifacts) = match candidate {
            CheckedExport::Verified(export) => {
                (Some(export.digest), export.report, export.artifacts)
            }
            CheckedExport::Rejected(diagnostics) => (
                None,
                json!({"verified": false, "diagnostics": diagnostics}),
                Artifacts::new(),
            ),
        };
        sqlx::query_scalar(
            "select component_graph_private.finish_verification($1, $2, $3, $4, $5, $6)",
        )
        .bind(job.id)
        .bind(job.lease_token)
        .bind(base_sha)
        .bind(digest)
        .bind(Json(report))
        .bind(Json(artifacts))
        .fetch_one(&self.database)
        .await
        .map_err(|_| Failure::transient("Could not store the component graph verification result"))
    }

    async fn publish_component_graph(
        &self,
        job: &ComponentJob,
        workspace: &ComponentWorkspace<'_>,
        repository: &Repository,
    ) -> Result<String, Failure> {
        let (Some(_), Some(base_sha), Some(digest), Some(artifacts)) =
            (job.revision_id, &job.base_sha, &job.digest, &job.artifacts)
        else {
            return Err(Failure::terminal(
                "The component graph job has no immutable verified revision",
            ));
        };
        let branch = workspace.head(base_sha, digest)?;
        let repo = self.github.scope(repository, Access::Publish).await?;
        let existing_pr = repo.find_pr(&branch, &job.base_branch).await?;
        if existing_pr.is_none() {
            ensure_base_current(&repo, &job.base_branch, base_sha).await?;
        }
        let base = pinned_commit(&repo, base_sha).await?;
        let base_tree = &base.tree.sha;
        workspace.check_base_paths(&repo, base_tree).await?;
        let candidate = checked_export(&repo, base_tree, workspace, base_sha, &job.graph).await?;
        let CheckedExport::Verified(candidate) = candidate else {
            return Err(Failure::terminal(
                "The component graph no longer verifies against its pinned base",
            ));
        };
        if candidate.digest != *digest || candidate.artifacts != *artifacts {
            return Err(Failure::terminal(
                "The stored component graph export cannot be reproduced",
            ));
        }
        let changes = workspace.changes(artifacts)?;
        let (pr, initial_sha) = open_candidate(
            &repo,
            Candidate {
                base_branch: &job.base_branch,
                base_sha,
                base_tree,
                branch: &branch,
                label: "component graph",
                trailer: "Ogentic-Component-Graph-Digest",
                project_slug: workspace.slug,
                digest,
            },
            &changes,
            existing_pr,
            async || self.ensure_component_job_current(job).await,
        )
        .await?;
        validate_pr_url(&pr, &job.repository)?;
        sqlx::query_scalar("select component_graph_private.finish_pr($1, $2, $3, $4, $5)")
            .bind(job.id)
            .bind(job.lease_token)
            .bind(pr.number)
            .bind(pr.html_url)
            .bind(initial_sha)
            .fetch_one(&self.database)
            .await
            .map_err(|_| Failure::transient("Could not store the component graph pull request"))
    }

    pub async fn reconcile_component_graph_prs(self: &Arc<Self>) {
        loop {
            let prs = sqlx::query_scalar::<_, Json<Vec<ComponentPr>>>(
                "select component_graph_private.tracked_prs()",
            )
            .fetch_one(&self.database)
            .await;
            match prs {
                Ok(Json(rows)) => {
                    let mut updates = JoinSet::new();
                    for row in rows {
                        let worker = Arc::clone(self);
                        updates.spawn(async move {
                            let result = timeout(RECONCILE_TIMEOUT, worker.refresh_component_graph_pr(&row)).await;
                            if !matches!(result, Ok(Ok(()))) {
                                eprintln!("Could not refresh component graph pull request for job {}. It will be retried.", row.pr.id);
                            }
                        });
                    }
                    while updates.join_next().await.is_some() {}
                }
                Err(_) => eprintln!("Could not list component graph pull requests needing refresh"),
            }
            sleep(Duration::from_secs(15)).await;
        }
    }

    async fn refresh_component_graph_pr(&self, tracked: &ComponentPr) -> Result<(), Failure> {
        let row = &tracked.pr;
        let workspace = ComponentWorkspace::new(&row.project_slug, &row.source_path)?;
        let branch = workspace.head(&row.base_sha, &row.digest)?;
        if !valid_protected_branch(&row.base_branch)
            || !valid_hash(&row.head_sha, 40)
            || row.pr_number < 1
        {
            return Err(Failure::terminal(
                "Invalid tracked component graph pull request",
            ));
        }
        let repository = Repository::new(&row.repository, row.repository_id, row.installation_id)?;
        let repo = self.github.scope(&repository, Access::Reconcile).await?;
        let pr = repo.pull_request(row.pr_number).await?;
        if pr.number != row.pr_number {
            return Err(Failure::terminal("Unexpected GitHub pull request number"));
        }
        validate_pr(&pr, repository.id, &branch, &row.base_branch)?;
        let (state, merged_sha) = pr_state(&pr)?;
        let approved_head = approved_export(
            &repo,
            &pr.head.sha,
            &workspace,
            &row.digest,
            &tracked.artifacts,
        )
        .await?;
        let approved_merge = match merged_sha {
            Some(sha) if approved_head => {
                approved_export(&repo, sha, &workspace, &row.digest, &tracked.artifacts).await?
            }
            None => true,
            Some(_) => false,
        };
        let checks = if approved_head && approved_merge {
            repo.checks(&pr.head.sha, &self.component_graph_checks)
                .await?
        } else {
            "failure"
        };
        sqlx::query_scalar::<_, bool>("select component_graph_private.update_pr($1, $2, $3, $4)")
            .bind(row.id)
            .bind(state)
            .bind(merged_sha)
            .bind(checks)
            .fetch_one(&self.database)
            .await
            .map_err(|_| {
                Failure::transient("Could not update the tracked component graph pull request")
            })?;
        Ok(())
    }
}

struct Export {
    digest: String,
    report: Value,
    artifacts: Artifacts,
}

enum CheckedExport {
    Verified(Export),
    Rejected(Vec<Value>),
}

async fn checked_export(
    repo: &ScopedGithub<'_>,
    tree_sha: &str,
    workspace: &ComponentWorkspace<'_>,
    base_sha: &str,
    source: &Value,
) -> Result<CheckedExport, Failure> {
    let mut source = source.clone();
    let Some(graph) = source.as_object_mut() else {
        return Ok(CheckedExport::Rejected(vec![
            json!({"code":"GRAPH_JSON", "message":"A component graph must be a JSON object"}),
        ]));
    };
    let repository_id = repo.repository.id.to_string();
    graph.insert(
        "gitRevision".to_owned(),
        json!({"repositoryId": &repository_id, "commitSha": base_sha}),
    );
    graph.remove("git_revision");
    graph.remove("revisionId");
    graph.remove("revision_id");
    let evidence = collect_evidence(repo, tree_sha, &source, true).await?;
    let (verified, diagnostics) = match run_verifier(&source, &evidence).await? {
        VerifierResult::Valid { graph, diagnostics } => (graph, diagnostics),
        VerifierResult::Invalid(errors) => return Ok(CheckedExport::Rejected(errors)),
    };
    let invalid_anchors = check_source_anchors(repo, &verified, &evidence).await?;
    if !invalid_anchors.is_empty() {
        return Ok(CheckedExport::Rejected(invalid_anchors));
    }
    let graph_json = canonical_document(&verified)?;
    let digest = graph_digest(&graph_json);
    let manifest = json!({
        "format": EXPORT_FORMAT,
        "projectSlug": workspace.slug,
        "repositoryId": repository_id,
        "baseSha": base_sha,
        "digest": &digest,
        "sourceFiles": evidence.source_files,
        "plannedSourceFiles": evidence.planned_source_files,
        "ontologyInputs": evidence.projections.iter().map(|projection| json!({
            "path": projection.path,
            "blobSha": projection.blob_sha,
            "ontologyDigest": projection.artifact.ontology_digest,
        })).collect::<Vec<_>>(),
    });
    let manifest_json = canonical_document(&manifest)?;
    let artifacts = BTreeMap::from([
        (GRAPH_PATH.to_owned(), graph_json),
        (MANIFEST_PATH.to_owned(), manifest_json),
    ]);
    export_files(&artifacts)?;
    let report = json!({"verified": true, "diagnostics": diagnostics, "graph": verified, "manifest": manifest});
    Ok(CheckedExport::Verified(Export {
        digest,
        report,
        artifacts,
    }))
}

async fn approved_export(
    repo: &ScopedGithub<'_>,
    sha: &str,
    workspace: &ComponentWorkspace<'_>,
    digest: &str,
    artifacts: &Artifacts,
) -> Result<bool, Failure> {
    let (graph, manifest) = export_files(artifacts)?;
    if graph_digest(graph) != digest {
        return Ok(false);
    }
    let commit = pinned_commit(repo, sha).await?;
    let mut tree = PinnedTree::new(repo, &commit.tree.sha);
    for (path, expected) in [(GRAPH_PATH, graph), (MANIFEST_PATH, manifest)] {
        let file = format!("{}/{path}", workspace.root);
        let GitFile::Regular {
            blob_sha,
            executable: false,
        } = tree.file(&file).await?
        else {
            return Ok(false);
        };
        let actual = match repo.read_blob(&blob_sha, MAX_GRAPH_BYTES).await {
            Ok(actual) => actual,
            Err(error) if error.retryable => return Err(error),
            Err(_) => return Ok(false),
        };
        if actual != expected {
            return Ok(false);
        }
    }
    let graph = serde_json::from_str(graph)
        .map_err(|_| Failure::terminal("The recorded component graph export is invalid JSON"))?;
    let evidence = collect_evidence(repo, &commit.tree.sha, &graph, false).await?;
    match run_verifier(&graph, &evidence).await? {
        VerifierResult::Valid {
            graph: replayed, ..
        } if replayed == graph => Ok(check_source_anchors(repo, &replayed, &evidence)
            .await?
            .is_empty()),
        VerifierResult::Valid { .. } => Ok(false),
        VerifierResult::Invalid(_) => Ok(false),
    }
}

async fn check_source_anchors(
    repo: &ScopedGithub<'_>,
    graph: &Value,
    evidence: &GitEvidence,
) -> Result<Vec<Value>, Failure> {
    let anchors = source_anchors(graph);
    let mut diagnostics = Vec::new();
    for file in &evidence.source_files {
        let Some(line) = anchors.get(file.path.as_str()) else {
            continue;
        };
        let message = match repo
            .read_blob(&file.blob_sha, MAX_ANCHORED_SOURCE_BYTES)
            .await
        {
            Ok(content) if *line <= content.lines().count() as u64 => continue,
            Ok(_) => format!("Git source '{}' does not contain line {line}", file.path),
            Err(error) if error.retryable => return Err(error),
            Err(_) => format!(
                "Git source '{}' must be a UTF-8 file within the source anchor size limit",
                file.path
            ),
        };
        diagnostics.push(json!({"severity":"error", "code":"invalid-source-lines", "message":message, "path":file.path}));
    }
    Ok(diagnostics)
}

fn source_anchors(graph: &Value) -> BTreeMap<&str, u64> {
    let mut anchors = BTreeMap::<_, u64>::new();
    for group in ["nodes", "componentTypes"] {
        let Some(declarations) = graph.get(group).and_then(Value::as_array) else {
            continue;
        };
        for file in declarations
            .iter()
            .filter_map(|declaration| declaration.get("sourceFile"))
        {
            if let (Some(path), Some(line)) = (
                file.get("path").and_then(Value::as_str),
                file.get("lineEnd")
                    .or_else(|| file.get("lineStart"))
                    .and_then(Value::as_u64),
            ) {
                anchors
                    .entry(path)
                    .and_modify(|current| *current = (*current).max(line))
                    .or_insert(line);
            }
        }
    }
    anchors
}

fn export_files(artifacts: &Artifacts) -> Result<(&str, &str), Failure> {
    let (Some(graph), Some(manifest)) = (artifacts.get(GRAPH_PATH), artifacts.get(MANIFEST_PATH))
    else {
        return Err(Failure::terminal(
            "Verified component graph export is missing a managed file",
        ));
    };
    if artifacts.len() != 2 || graph.len() > MAX_GRAPH_BYTES || manifest.len() > MAX_GRAPH_BYTES {
        return Err(Failure::terminal(
            "Verified component graph export is outside its managed file limits",
        ));
    }
    Ok((graph, manifest))
}

fn graph_digest(graph: &str) -> String {
    format!("{:x}", Sha256::digest(graph.as_bytes()))
}

fn canonical_document(value: &Value) -> Result<String, Failure> {
    let mut value = value.clone();
    value.sort_all_objects();
    serde_json::to_string_pretty(&value)
        .map(|json| format!("{json}\n"))
        .map_err(|_| Failure::terminal("Could not encode the verified component graph export"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SourceFile {
    path: String,
    blob_sha: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProjectionArtifact {
    ontology_digest: String,
    projections: BTreeMap<String, Value>,
}

#[derive(Serialize)]
struct ProjectionEvidence {
    path: String,
    #[serde(skip)]
    blob_sha: String,
    #[serde(flatten)]
    artifact: ProjectionArtifact,
}

struct GitEvidence {
    source_files: Vec<SourceFile>,
    planned_source_files: Vec<String>,
    projections: Vec<ProjectionEvidence>,
}

async fn collect_evidence(
    repo: &ScopedGithub<'_>,
    tree_sha: &str,
    graph: &Value,
    allow_planned_sources: bool,
) -> Result<GitEvidence, Failure> {
    let mut tree = PinnedTree::new(repo, tree_sha);
    let sources = declarations(
        graph,
        &["nodes", "componentTypes", "component_types"],
        &["/sourceFile/path", "/source_file/path"],
    );
    let projections = declarations(
        graph,
        &["dataSchemas", "data_schemas"],
        &[
            "/ontologyProjection/artifactPath",
            "/ontologyProjection/artifact_path",
            "/ontology_projection/artifactPath",
            "/ontology_projection/artifact_path",
        ],
    );
    if sources.len() > MAX_SOURCE_FILES || projections.len() > MAX_PROJECTION_FILES {
        return Err(Failure::terminal(
            "Component graph references too many Git evidence files",
        ));
    }
    let mut evidence = GitEvidence {
        source_files: Vec::new(),
        planned_source_files: Vec::new(),
        projections: Vec::new(),
    };
    for path in sources
        .into_iter()
        .filter(|path| valid_repository_path(path))
    {
        match tree.file(path).await? {
            GitFile::Regular { blob_sha, .. } => evidence.source_files.push(SourceFile {
                path: path.to_owned(),
                blob_sha,
            }),
            GitFile::Absent if allow_planned_sources => {
                evidence.planned_source_files.push(path.to_owned())
            }
            GitFile::Absent | GitFile::Unsupported => {}
        }
    }
    for path in projections
        .into_iter()
        .filter(|path| valid_projection_path(path))
    {
        let GitFile::Regular {
            blob_sha,
            executable: false,
        } = tree.file(path).await?
        else {
            continue;
        };
        let content = match repo.read_blob(&blob_sha, MAX_PROJECTION_BYTES).await {
            Ok(content) => content,
            Err(error) if error.retryable => return Err(error),
            Err(_) => continue,
        };
        let Ok(artifact) = serde_json::from_str::<ProjectionArtifact>(&content) else {
            continue;
        };
        if valid_hash(&artifact.ontology_digest, 64) {
            evidence.projections.push(ProjectionEvidence {
                path: path.to_owned(),
                blob_sha,
                artifact,
            });
        }
    }
    Ok(evidence)
}

fn declarations<'a>(graph: &'a Value, groups: &[&str], paths: &[&str]) -> BTreeSet<&'a str> {
    groups
        .iter()
        .flat_map(|group| {
            graph
                .get(group)
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
        })
        .flat_map(|entry| {
            paths
                .iter()
                .filter_map(|path| entry.pointer(path).and_then(Value::as_str))
        })
        .collect()
}

enum GitFile {
    Regular { blob_sha: String, executable: bool },
    Absent,
    Unsupported,
}

struct PinnedTree<'a, 'repo> {
    repo: &'a ScopedGithub<'repo>,
    root: String,
    directories: BTreeMap<String, BTreeMap<String, TreeEntry>>,
}

impl<'a, 'repo> PinnedTree<'a, 'repo> {
    fn new(repo: &'a ScopedGithub<'repo>, root: &str) -> Self {
        Self {
            repo,
            root: root.to_owned(),
            directories: BTreeMap::new(),
        }
    }

    async fn file(&mut self, path: &str) -> Result<GitFile, Failure> {
        if !valid_repository_path(path) {
            return Ok(GitFile::Unsupported);
        }
        let mut sha = self.root.clone();
        let mut segments = path.split('/').peekable();
        while let Some(segment) = segments.next() {
            if !self.directories.contains_key(&sha) {
                let tree = self.repo.tree(&sha, false).await?;
                self.directories.insert(
                    sha.clone(),
                    tree.tree
                        .into_iter()
                        .map(|entry| (entry.path.clone(), entry))
                        .collect(),
                );
            }
            let Some(entry) = self.directories[&sha].get(segment) else {
                return Ok(GitFile::Absent);
            };
            if !valid_hash(&entry.sha, 40) {
                return Err(Failure::terminal(
                    "GitHub returned an invalid tree entry SHA",
                ));
            }
            if segments.peek().is_none() {
                return Ok(match (entry.kind.as_str(), entry.mode.as_str()) {
                    ("blob", "100644" | "100755") => GitFile::Regular {
                        blob_sha: entry.sha.clone(),
                        executable: entry.mode == "100755",
                    },
                    _ => GitFile::Unsupported,
                });
            }
            if entry.kind != "tree" || entry.mode != "040000" {
                return Ok(GitFile::Unsupported);
            }
            sha = entry.sha.clone();
        }
        Ok(GitFile::Unsupported)
    }
}

fn valid_slug(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 80
        && value.split('-').all(|segment| {
            !segment.is_empty()
                && segment
                    .bytes()
                    .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
        })
}

fn valid_repository_path(path: &str) -> bool {
    path.len() <= 400
        && path.split('/').all(|segment| {
            !segment.is_empty()
                && !matches!(segment, "." | "..")
                && !segment.eq_ignore_ascii_case(".git")
                && segment.bytes().all(|byte| {
                    byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b'_' | b'$')
                })
        })
}

fn valid_projection_path(path: &str) -> bool {
    path.strip_prefix("ontology/projects/")
        .and_then(|path| path.strip_suffix("/generated/json-schemas.json"))
        .is_some_and(valid_slug)
}

#[derive(Deserialize)]
struct VerifierOutput {
    graph: Option<Value>,
    #[serde(default)]
    errors: Vec<Value>,
    #[serde(default)]
    diagnostics: Vec<Value>,
}

enum VerifierResult {
    Valid {
        graph: Value,
        diagnostics: Vec<Value>,
    },
    Invalid(Vec<Value>),
}

fn verifier_entrypoint() -> PathBuf {
    if let Some(path) = env::var_os("OGENTIC_COMPONENT_GRAPH_VERIFIER") {
        return path.into();
    }
    let installed = PathBuf::from("/opt/ogentic/contracts/harness/verify.ts");
    if installed.is_file() {
        installed
    } else {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../contracts/harness/verify.ts")
    }
}

async fn run_verifier(graph: &Value, evidence: &GitEvidence) -> Result<VerifierResult, Failure> {
    let input = serde_json::to_vec(&json!({
        "graph": graph,
        "evidence": {
            "files": evidence.source_files.iter().map(|file| &file.path).collect::<Vec<_>>(),
            "plannedSourceFiles": evidence.planned_source_files,
            "ontologyProjections": evidence.projections,
        },
    }))
    .map_err(|_| Failure::terminal("Could not encode the checked component graph input"))?;
    let path = env::var_os("PATH").unwrap_or_else(|| "/usr/local/bin:/usr/bin:/bin".into());
    let mut verifier = Command::new("node")
        .arg("--disable-warning=MODULE_TYPELESS_PACKAGE_JSON")
        .arg("--experimental-strip-types")
        .arg(verifier_entrypoint())
        .env_clear()
        .env("PATH", path)
        .kill_on_drop(true)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| Failure::transient("Could not launch the component graph verifier"))?;
    let mut stdin = verifier
        .stdin
        .take()
        .ok_or_else(|| Failure::transient("Component graph verifier input is unavailable"))?;
    stdin.write_all(&input).await.map_err(|_| {
        Failure::transient("Component graph verifier stopped before reading its input")
    })?;
    drop(stdin);
    let stdout = verifier
        .stdout
        .take()
        .ok_or_else(|| Failure::transient("Component graph verifier output is unavailable"))?;
    let mut output = Vec::new();
    stdout
        .take((MAX_GRAPH_BYTES + 1) as u64)
        .read_to_end(&mut output)
        .await
        .map_err(|_| Failure::transient("Could not read the component graph verifier output"))?;
    if output.len() > MAX_GRAPH_BYTES {
        return Err(Failure::terminal(
            "Component graph verifier exceeded the result size limit",
        ));
    }
    let status = verifier
        .wait()
        .await
        .map_err(|_| Failure::transient("Component graph verifier stopped unexpectedly"))?;
    let response: VerifierOutput = serde_json::from_slice(&output)
        .map_err(|_| Failure::transient("Component graph verifier returned an invalid result"))?;
    match (status.success(), response.graph, response.errors) {
        (true, Some(graph), errors) if errors.is_empty() => Ok(VerifierResult::Valid {
            graph,
            diagnostics: response.diagnostics,
        }),
        (false, None, errors) if !errors.is_empty() => Ok(VerifierResult::Invalid(errors)),
        _ => Err(Failure::transient(
            "Component graph verifier returned an inconsistent result",
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn component_graph_exports_are_scoped_to_two_managed_files() {
        let workspace =
            ComponentWorkspace::new("my-project", "harness/projects/my-project").unwrap();
        assert!(ComponentWorkspace::new("my-project", ".github/workflows").is_err());
        assert!(ComponentWorkspace::new("../other", "harness/projects/../other").is_err());
        assert!(
            workspace
                .head(&"0".repeat(40), &"a".repeat(64))
                .unwrap()
                .starts_with("ogentic/components/my-project/")
        );
        let mut artifacts = Artifacts::from([
            (GRAPH_PATH.to_owned(), "{}\n".into()),
            (MANIFEST_PATH.to_owned(), "{}\n".into()),
        ]);
        let changes = workspace.changes(&artifacts).unwrap();
        assert!(
            matches!(&changes[0], GitTreeChange::Write { path, .. } if path == "harness/projects/my-project/graph.json")
        );
        artifacts.insert(".github/workflows/fake.yml".into(), "bad".into());
        assert!(workspace.changes(&artifacts).is_err());
    }

    #[test]
    fn component_graph_evidence_paths_are_exact_and_deduplicated() {
        let graph = json!({"nodes":[{"sourceFile":{"path":"apps/web/main.ts"}}],"componentTypes":[
            {"sourceFile":{"path":"apps/web/main.ts"}}, {"sourceFile":{"path":"apps/web/types.ts"}}
        ],"dataSchemas":[{"ontologyProjection":{"artifactPath":"ontology/projects/demo/generated/json-schemas.json"}}]});
        assert_eq!(
            declarations(&graph, &["nodes", "componentTypes"], &["/sourceFile/path"]),
            BTreeSet::from(["apps/web/main.ts", "apps/web/types.ts"])
        );
        assert_eq!(
            declarations(
                &graph,
                &["dataSchemas"],
                &["/ontologyProjection/artifactPath"]
            ),
            BTreeSet::from(["ontology/projects/demo/generated/json-schemas.json"])
        );
        assert!(valid_repository_path("apps/web/.config/index.ts"));
        assert!(valid_repository_path(
            "apps/web/projects.$projectSlug.ontology.tsx"
        ));
        assert!(!valid_repository_path("apps/.Git/config"));
        assert!(!valid_repository_path("apps/../secret"));
        assert!(!valid_repository_path("https://invalid.example/x"));
        assert!(valid_projection_path(
            "ontology/projects/x/generated/json-schemas.json"
        ));
        assert!(!valid_projection_path(
            "ontology/projects/../generated/json-schemas.json"
        ));
    }

    #[test]
    fn component_graph_digest_is_of_canonical_export_bytes() {
        let left = canonical_document(&serde_json::from_str("{\"x\":2,\"b\":1}").unwrap()).unwrap();
        let right =
            canonical_document(&serde_json::from_str("{\"b\":1,\"x\":2}").unwrap()).unwrap();
        assert_eq!(left, right);
        assert_eq!(graph_digest(&left), graph_digest(&right));
        assert_ne!(graph_digest(left.trim_end()), graph_digest(&right));
    }

    #[test]
    fn component_graph_checks_the_size_of_canonical_export_bytes() {
        let mut value = json!({"nodes":[{"example":""}]});
        let overhead = serde_json::to_string(&value).unwrap().len();
        value["nodes"][0]["example"] = json!("x".repeat(MAX_GRAPH_BYTES - overhead));
        assert_eq!(
            serde_json::to_string(&value).unwrap().len(),
            MAX_GRAPH_BYTES
        );
        let artifacts = BTreeMap::from([
            (GRAPH_PATH.to_owned(), canonical_document(&value).unwrap()),
            (MANIFEST_PATH.to_owned(), "{}\n".into()),
        ]);
        assert!(export_files(&artifacts).is_err());
    }

    #[tokio::test]
    #[ignore = "requires Node.js and the repository's npm dependencies"]
    async fn component_graph_verifier_accepts_planned_sources_only_in_the_draft() {
        let path = "apps/web/src/routes/projects.$projectSlug.ts";
        let graph = json!({
            "gitRevision": {"repositoryId":"23", "commitSha":"a".repeat(40)},
            "nodes": [
                {"id":"demo", "name":"Demo", "project":{"objective":"Verify transport", "acceptanceCriteria":["Require checked source evidence"]}},
                {"id":"app", "name":"App", "application":{"purpose":"Verify components"}},
                {"id":"worker", "name":"Worker", "backend":{"runtime":"Rust"}, "componentType":{"id":"worker", "version":"1"}, "sourceFile":{"path":path, "lineStart":3}}
            ],
            "relationships": [
                {"id":"demo-app", "sourceId":"demo", "targetId":"app", "contains":{}},
                {"id":"app-worker", "sourceId":"app", "targetId":"worker", "contains":{}}
            ],
            "componentTypes": [
                {"id":"worker", "version":"1", "name":"Worker", "layer":"COMPONENT_LAYER_BACKEND", "sourceFile":{"path":path, "lineStart":1, "lineEnd":5},
                    "outputPorts": [{"id":"status", "schemaId":"status-v1"}]}
            ],
            "dataSchemas": [{"id":"status-v1", "jsonSchema":{"type":"string"}}]
        });
        let mut evidence = GitEvidence {
            source_files: Vec::new(),
            planned_source_files: vec![path.to_owned()],
            projections: Vec::new(),
        };
        let VerifierResult::Valid {
            graph: checked,
            diagnostics,
        } = run_verifier(&graph, &evidence).await.unwrap()
        else {
            panic!("Draft source verification rejected a planned path");
        };
        assert!(
            diagnostics
                .iter()
                .any(|entry| entry["code"] == "planned-source")
        );
        assert_eq!(source_anchors(&checked), BTreeMap::from([(path, 5)]));
        assert!(checked["nodes"][2].get("outputs").is_none());
        assert_eq!(
            checked["componentTypes"][0]["outputPorts"][0]["id"],
            "status"
        );

        evidence.planned_source_files.clear();
        let VerifierResult::Invalid(errors) = run_verifier(&checked, &evidence).await.unwrap()
        else {
            panic!("Release verified without the tracked source file");
        };
        assert!(
            errors
                .iter()
                .any(|entry| entry["code"] == "unverified-source")
        );

        evidence.source_files.push(SourceFile {
            path: path.to_owned(),
            blob_sha: "b".repeat(40),
        });
        let VerifierResult::Valid {
            graph: released,
            diagnostics,
        } = run_verifier(&checked, &evidence).await.unwrap()
        else {
            panic!("Release rejected verified source evidence");
        };
        assert_eq!(released, checked);
        assert!(diagnostics.is_empty());
    }
}
