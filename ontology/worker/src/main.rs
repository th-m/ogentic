mod component_graph;
mod github;
mod workspace;

use std::{collections::BTreeMap, env, fs, sync::Arc, time::Duration};

use github::{Access, Commit, Github, PullRequest, Repository, ScopedGithub};
use ogentic_ontology::{OntologyInput, VerificationReport, VerifiedManifest, compile};
use reqwest::{StatusCode, Url};
use serde::Deserialize;
use serde_json::json;
use sqlx::{PgPool, postgres::PgPoolOptions, types::Json};
use tokio::{
    task::JoinSet,
    time::{sleep, timeout},
};
use uuid::Uuid;
use workspace::{GitTreeChange, Workspace, valid_branch, valid_hash};

const JOB_TIMEOUT: Duration = Duration::from_secs(180);
const RECONCILE_TIMEOUT: Duration = Duration::from_secs(90);

#[derive(Debug, thiserror::Error)]
#[error("{message}")]
struct Failure {
    message: String,
    retryable: bool,
    status: Option<StatusCode>,
}

impl Failure {
    fn terminal(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            retryable: false,
            status: None,
        }
    }

    fn transient(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            retryable: true,
            status: None,
        }
    }

    fn github(status: StatusCode, limited: bool, action: &str) -> Self {
        Self {
            message: format!(
                "GitHub returned HTTP {} while attempting to {action}",
                status.as_u16()
            ),
            retryable: status.is_server_error()
                || status == StatusCode::TOO_MANY_REQUESTS
                || limited,
            status: Some(status),
        }
    }

    fn is_status(&self, status: StatusCode) -> bool {
        self.status == Some(status)
    }

    fn may_have_created_resource(&self) -> bool {
        self.retryable
            || matches!(
                self.status,
                Some(StatusCode::CONFLICT | StatusCode::UNPROCESSABLE_ENTITY)
            )
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum JobKind {
    Verify,
    OpenPr,
}

#[derive(Deserialize)]
struct Job {
    id: Uuid,
    lease_token: Uuid,
    kind: JobKind,
    project_slug: String,
    files: BTreeMap<String, String>,
    repository: String,
    repository_id: i64,
    installation_id: i64,
    base_branch: String,
    source_path: String,
    revision_id: Option<Uuid>,
    base_sha: Option<String>,
    digest: Option<String>,
    artifacts: Option<BTreeMap<String, String>>,
}

#[derive(Deserialize)]
struct TrackedPr {
    id: Uuid,
    repository: String,
    repository_id: i64,
    installation_id: i64,
    base_branch: String,
    pr_number: i64,
    head_sha: String,
    digest: String,
    project_slug: String,
    source_path: String,
    base_sha: String,
}

struct Worker {
    database: PgPool,
    github: Github,
    required_checks: Vec<String>,
    component_graph_checks: Vec<String>,
}

impl Worker {
    async fn run_jobs(&self) {
        loop {
            let result =
                sqlx::query_scalar::<_, Option<Json<Job>>>("select ontology_private.claim_job()")
                    .fetch_one(&self.database)
                    .await;
            match result {
                Ok(Some(Json(job))) => self.run_job(job).await,
                Ok(None) => sleep(Duration::from_secs(2)).await,
                Err(_) => {
                    eprintln!("Could not claim an ontology job");
                    sleep(Duration::from_secs(10)).await;
                }
            }
        }
    }

    async fn run_job(&self, job: Job) {
        let outcome = timeout(JOB_TIMEOUT, self.process_job(&job))
            .await
            .unwrap_or_else(|_| Err(Failure::transient("Ontology job timed out")));
        let result = match outcome {
            Ok(status) => Ok(status),
            Err(error) => {
                sqlx::query_scalar("select ontology_private.fail_job($1, $2, $3, $4)")
                    .bind(job.id)
                    .bind(job.lease_token)
                    .bind(error.message)
                    .bind(error.retryable)
                    .fetch_one(&self.database)
                    .await
            }
        };
        match result {
            Ok(status) => eprintln!("Ontology job {}: {status}", job.id),
            Err(_) => eprintln!(
                "Could not record ontology job {} outcome; its lease will expire",
                job.id
            ),
        }
    }

    async fn process_job(&self, job: &Job) -> Result<String, Failure> {
        let workspace = Workspace::new(&job.project_slug, &job.source_path)?;
        let repository = Repository::new(&job.repository, job.repository_id, job.installation_id)?;
        if !valid_protected_branch(&job.base_branch) {
            return Err(Failure::terminal(
                "Invalid protected branch for linked repository",
            ));
        }
        self.ensure_current(job).await?;
        match job.kind {
            JobKind::Verify => self.verify(job, &workspace, &repository).await,
            JobKind::OpenPr => self.publish(job, &workspace, &repository).await,
        }
    }

    async fn ensure_current(&self, job: &Job) -> Result<(), Failure> {
        let current: bool = sqlx::query_scalar("select ontology_private.job_is_current($1, $2)")
            .bind(job.id)
            .bind(job.lease_token)
            .fetch_one(&self.database)
            .await
            .map_err(|_| Failure::transient("Could not recheck the ontology job lease"))?;
        if current {
            Ok(())
        } else {
            Err(Failure::terminal(
                "The verification lease, draft or editor access changed",
            ))
        }
    }

    async fn verify(
        &self,
        job: &Job,
        workspace: &Workspace,
        repository: &Repository,
    ) -> Result<String, Failure> {
        let repo = self.github.scope(repository, Access::Verify).await?;
        let base_sha = repo
            .branch(&job.base_branch)
            .await?
            .ok_or_else(|| Failure::terminal("The linked protected branch is missing"))?;
        let base_commit = pinned_commit(&repo, &base_sha).await?;
        let base = workspace
            .base_manifest(&repo, &base_commit.tree.sha)
            .await?;
        let report = compile_files(job.files.clone(), base).await?;
        let digest = report
            .manifest
            .as_ref()
            .map(|manifest| manifest.revision.as_str());
        if report.verified {
            if !digest.is_some_and(|digest| valid_hash(digest, 64)) {
                return Err(Failure::terminal(
                    "Compiler returned an invalid verified candidate digest",
                ));
            }
            workspace.validate(&job.files, &report.artifacts)?;
        }
        let stored_report = json!({
            "verified": report.verified,
            "diagnostics": report.diagnostics,
            "changes": report.changes,
            "manifest": report.manifest,
        });
        sqlx::query_scalar("select ontology_private.finish_verification($1, $2, $3, $4, $5, $6)")
            .bind(job.id)
            .bind(job.lease_token)
            .bind(base_sha)
            .bind(digest)
            .bind(Json(stored_report))
            .bind(Json(report.artifacts))
            .fetch_one(&self.database)
            .await
            .map_err(|_| Failure::transient("Could not store the ontology verification result"))
    }

    async fn publish(
        &self,
        job: &Job,
        workspace: &Workspace,
        repository: &Repository,
    ) -> Result<String, Failure> {
        let (Some(_), Some(base_sha), Some(digest), Some(artifacts)) =
            (job.revision_id, &job.base_sha, &job.digest, &job.artifacts)
        else {
            return Err(Failure::terminal(
                "The ontology job has no immutable verified revision",
            ));
        };
        let branch = workspace.head(&job.project_slug, base_sha, digest)?;
        let repo = self.github.scope(repository, Access::Publish).await?;
        let existing_pr = repo.find_pr(&branch, &job.base_branch).await?;
        if existing_pr.is_none() {
            ensure_base_current(&repo, &job.base_branch, base_sha).await?;
        }

        let base_commit = pinned_commit(&repo, base_sha).await?;
        let base_tree = &base_commit.tree.sha;
        let base = workspace.base_manifest(&repo, base_tree).await?;
        let report = compile_files(job.files.clone(), base).await?;
        if !report.verified
            || report.manifest.as_ref().map(|manifest| &manifest.revision) != Some(digest)
            || &report.artifacts != artifacts
        {
            return Err(Failure::terminal(
                "The stored ontology revision cannot be reproduced; verify the draft again",
            ));
        }
        let previous = workspace.previous_files(&repo, base_tree).await?;
        let changes = workspace.changes(job.files.clone(), report.artifacts, previous)?;
        let (pr, initial_sha) = open_candidate(
            &repo,
            Candidate {
                base_branch: &job.base_branch,
                base_sha,
                base_tree,
                branch: &branch,
                label: "ontology",
                trailer: "Ogentic-Ontology-Digest",
                project_slug: &job.project_slug,
                digest,
            },
            &changes,
            existing_pr,
            async || self.ensure_current(job).await,
        )
        .await?;
        self.store_pr(job, pr, &initial_sha).await
    }

    async fn store_pr(
        &self,
        job: &Job,
        pr: PullRequest,
        initial_sha: &str,
    ) -> Result<String, Failure> {
        validate_pr_url(&pr, &job.repository)?;
        sqlx::query_scalar("select ontology_private.finish_pr($1, $2, $3, $4, $5)")
            .bind(job.id)
            .bind(job.lease_token)
            .bind(pr.number)
            .bind(pr.html_url)
            .bind(initial_sha)
            .fetch_one(&self.database)
            .await
            .map_err(|_| Failure::transient("Could not store the GitHub pull request"))
    }

    async fn reconcile(self: &Arc<Self>) {
        loop {
            let result = sqlx::query_scalar::<_, Json<Vec<TrackedPr>>>(
                "select ontology_private.tracked_prs()",
            )
            .fetch_one(&self.database)
            .await;
            match result {
                Ok(Json(rows)) => {
                    let mut updates = JoinSet::new();
                    for row in rows {
                        let worker = Arc::clone(self);
                        updates.spawn(async move {
                            let result = timeout(RECONCILE_TIMEOUT, worker.refresh_pr(&row)).await;
                            if !matches!(result, Ok(Ok(()))) {
                                eprintln!("Could not refresh ontology pull request for job {}; it will be retried", row.id);
                            }
                        });
                    }
                    while updates.join_next().await.is_some() {}
                }
                Err(_) => eprintln!("Could not list ontology pull requests needing refresh"),
            }
            sleep(Duration::from_secs(15)).await;
        }
    }

    async fn refresh_pr(&self, row: &TrackedPr) -> Result<(), Failure> {
        let workspace = Workspace::new(&row.project_slug, &row.source_path)?;
        let branch = workspace.head(&row.project_slug, &row.base_sha, &row.digest)?;
        if !valid_protected_branch(&row.base_branch)
            || !valid_hash(&row.head_sha, 40)
            || row.pr_number < 1
        {
            return Err(Failure::terminal("Invalid tracked ontology pull request"));
        }
        let repository = Repository::new(&row.repository, row.repository_id, row.installation_id)?;
        let repo = self.github.scope(&repository, Access::Reconcile).await?;
        let pr = repo.pull_request(row.pr_number).await?;
        if pr.number != row.pr_number {
            return Err(Failure::terminal("Unexpected GitHub pull request number"));
        }
        validate_pr(&pr, repository.id, &branch, &row.base_branch)?;
        let (state, merged_sha) = pr_state(&pr)?;

        let expected_digest =
            manifest_matches(&repo, &workspace, &pr.head.sha, &row.digest).await?;
        let merge_matches = match &merged_sha {
            Some(sha) => manifest_matches(&repo, &workspace, sha, &row.digest).await?,
            None => true,
        };
        let checks = if expected_digest && merge_matches {
            repo.checks(&pr.head.sha, &self.required_checks).await?
        } else {
            "failure"
        };

        sqlx::query_scalar::<_, bool>("select ontology_private.update_pr($1, $2, $3, $4)")
            .bind(row.id)
            .bind(state)
            .bind(merged_sha)
            .bind(checks)
            .fetch_one(&self.database)
            .await
            .map_err(|_| Failure::transient("Could not update the tracked GitHub pull request"))?;
        Ok(())
    }
}

async fn pinned_commit(repo: &ScopedGithub<'_>, sha: &str) -> Result<Commit, Failure> {
    if !valid_hash(sha, 40) {
        return Err(Failure::terminal("Invalid pinned GitHub commit SHA"));
    }
    let commit = repo.commit(sha).await?;
    if commit.sha != sha || !valid_hash(&commit.tree.sha, 40) {
        return Err(Failure::terminal(
            "GitHub did not return the requested commit and tree",
        ));
    }
    Ok(commit)
}

async fn manifest_matches(
    repo: &ScopedGithub<'_>,
    workspace: &Workspace,
    sha: &str,
    digest: &str,
) -> Result<bool, Failure> {
    let commit = pinned_commit(repo, sha).await?;
    match workspace.base_manifest(repo, &commit.tree.sha).await {
        Ok(manifest) => Ok(manifest.is_some_and(|manifest| manifest.revision == digest)),
        Err(error) if error.retryable => Err(error),
        Err(_) => Ok(false),
    }
}

async fn ensure_base_current(
    repo: &ScopedGithub<'_>,
    branch: &str,
    expected: &str,
) -> Result<(), Failure> {
    if repo.branch(branch).await?.as_deref() != Some(expected) {
        return Err(Failure::terminal(
            "The protected branch moved; verify the draft against its latest commit",
        ));
    }
    Ok(())
}

struct Candidate<'a> {
    base_branch: &'a str,
    base_sha: &'a str,
    base_tree: &'a str,
    branch: &'a str,
    label: &'static str,
    trailer: &'static str,
    project_slug: &'a str,
    digest: &'a str,
}

async fn open_candidate(
    repo: &ScopedGithub<'_>,
    candidate: Candidate<'_>,
    changes: &[GitTreeChange],
    existing_pr: Option<PullRequest>,
    ensure_current: impl std::ops::AsyncFn() -> Result<(), Failure>,
) -> Result<(PullRequest, String), Failure> {
    let Candidate {
        base_branch,
        base_sha,
        base_tree,
        branch,
        label,
        trailer,
        project_slug,
        digest,
    } = candidate;
    ensure_current().await?;
    let tree = repo.create_tree(base_tree, changes).await?;
    if tree.sha == base_tree {
        return Err(Failure::terminal(format!(
            "The verified {label} already matches the protected branch"
        )));
    }
    if let Some(pr) = existing_pr {
        validate_pr(&pr, repo.repository.id, branch, base_branch)?;
        let initial_sha = find_initial_head(repo, &pr.head.sha, base_sha, &tree.sha, true).await?;
        return Ok((pr, initial_sha));
    }

    let head_sha = match repo.branch(branch).await? {
        Some(sha) => find_initial_head(repo, &sha, base_sha, &tree.sha, false).await?,
        None => {
            ensure_base_current(repo, base_branch, base_sha).await?;
            ensure_current().await?;
            let commit = repo
                .create_commit(
                    base_sha,
                    &tree.sha,
                    &format!("Update {project_slug} {label}\n\n{trailer}: {digest}"),
                )
                .await?;
            ensure_current().await?;
            match repo.create_branch(branch, &commit.sha).await {
                Ok(reference) if reference.object.sha == commit.sha => commit.sha,
                Ok(_) => {
                    return Err(Failure::terminal(
                        "GitHub created an unexpected candidate reference",
                    ));
                }
                Err(error) if error.may_have_created_resource() => match repo.branch(branch).await?
                {
                    Some(sha) => find_initial_head(repo, &sha, base_sha, &tree.sha, false).await?,
                    None => return Err(error),
                },
                Err(error) => return Err(error),
            }
        }
    };

    ensure_base_current(repo, base_branch, base_sha).await?;
    ensure_current().await?;
    let title = format!("Update {project_slug} {label}");
    let body = format!("Verified Ogentic {label} revision `{digest}`.");
    let pr = match repo.create_pr(branch, base_branch, &title, &body).await {
        Ok(pr) => pr,
        Err(error) if error.may_have_created_resource() => {
            repo.find_pr(branch, base_branch).await?.ok_or(error)?
        }
        Err(error) => return Err(error),
    };
    validate_pr(&pr, repo.repository.id, branch, base_branch)?;
    let initial_sha = find_initial_head(repo, &pr.head.sha, base_sha, &tree.sha, true).await?;
    if initial_sha != head_sha {
        return Err(Failure::terminal(
            "The candidate pull request points to an unexpected commit",
        ));
    }
    Ok((pr, initial_sha))
}

fn valid_protected_branch(branch: &str) -> bool {
    valid_branch(branch)
        && !branch.starts_with("ogentic/ontology/")
        && !branch.starts_with("ogentic/components/")
}

fn validate_pr_url(pr: &PullRequest, repository: &str) -> Result<(), Failure> {
    let url = Url::parse(&pr.html_url)
        .map_err(|_| Failure::terminal("Invalid GitHub pull request URL"))?;
    let expected_path = format!("/{repository}/pull/{}", pr.number);
    if url.scheme() != "https"
        || url.host_str() != Some("github.com")
        || !url.path().eq_ignore_ascii_case(&expected_path)
        || url.query().is_some()
        || url.fragment().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
    {
        return Err(Failure::terminal("Invalid GitHub pull request URL"));
    }
    Ok(())
}

fn pr_state(pr: &PullRequest) -> Result<(&'static str, Option<&str>), Failure> {
    match (pr.state.as_str(), pr.merged, pr.merge_commit_sha.as_deref()) {
        ("open", Some(false), _) => Ok(("open", None)),
        ("closed", Some(false), _) => Ok(("closed", None)),
        ("closed", Some(true), Some(sha)) if valid_hash(sha, 40) => Ok(("merged", Some(sha))),
        _ => Err(Failure::transient("Unexpected GitHub pull request state")),
    }
}

async fn find_initial_head(
    repo: &ScopedGithub<'_>,
    head: &str,
    base_sha: &str,
    tree_sha: &str,
    allow_followup: bool,
) -> Result<String, Failure> {
    let mut sha = head.to_string();
    let depth = if allow_followup { 16 } else { 1 };
    for _ in 0..depth {
        let commit = pinned_commit(repo, &sha).await?;
        let Some(parent) = commit.parents.first() else {
            break;
        };
        if parent.sha == base_sha {
            if commit.parents.len() == 1 && commit.tree.sha == tree_sha {
                return Ok(sha);
            }
            break;
        }
        sha = parent.sha.clone();
    }
    Err(Failure::terminal(
        "GitHub candidate branch does not contain the exact verified candidate commit",
    ))
}

fn validate_pr(
    pr: &PullRequest,
    repository: i64,
    head_branch: &str,
    base_branch: &str,
) -> Result<(), Failure> {
    if pr.number < 1
        || !valid_hash(&pr.head.sha, 40)
        || pr.head.branch != head_branch
        || pr.base.branch != base_branch
        || pr.head.repo.as_ref().map(|repo| repo.id) != Some(repository)
        || pr.base.repo.as_ref().map(|repo| repo.id) != Some(repository)
    {
        return Err(Failure::terminal(
            "GitHub pull request does not match the linked repository and branches",
        ));
    }
    Ok(())
}

async fn compile_files(
    files: BTreeMap<String, String>,
    base: Option<VerifiedManifest>,
) -> Result<VerificationReport, Failure> {
    tokio::task::spawn_blocking(move || compile(&OntologyInput { files }, base.as_ref()))
        .await
        .map_err(|_| Failure::terminal("The ontology compiler stopped unexpectedly"))
}

fn env_required(name: &str) -> Result<String, Failure> {
    env::var(name)
        .ok()
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| Failure::terminal(format!("Set {name} for the ontology worker")))
}

async fn stop_signal() {
    #[cfg(unix)]
    if let Ok(mut terminate) =
        tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
    {
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {},
            _ = terminate.recv() => {},
        }
        return;
    }
    let _ = tokio::signal::ctrl_c().await;
}

#[tokio::main]
async fn main() -> Result<(), Failure> {
    let database_url = env_required("OGENTIC_ONTOLOGY_DATABASE_URL")?;
    let app_id = env_required("OGENTIC_ONTOLOGY_GITHUB_APP_ID")?;
    let key_file = env_required("OGENTIC_ONTOLOGY_GITHUB_PRIVATE_KEY_FILE")?;
    let key = fs::read(key_file)
        .map_err(|_| Failure::terminal("Could not read the GitHub App private key file"))?;
    let github = Github::new(app_id, &key)?;
    let required_checks =
        configured_checks("OGENTIC_ONTOLOGY_REQUIRED_CHECKS", "ontology-contracts")?;
    let component_graph_checks = configured_checks(
        "OGENTIC_COMPONENT_GRAPH_REQUIRED_CHECKS",
        "ontology-contracts",
    )?;
    let database = PgPoolOptions::new()
        .max_connections(4)
        .acquire_timeout(Duration::from_secs(10))
        .after_connect(|connection, _| {
            Box::pin(async move {
                sqlx::query("set statement_timeout = '15s'")
                    .execute(connection)
                    .await?;
                Ok(())
            })
        })
        .connect(&database_url)
        .await
        .map_err(|_| Failure::terminal("Could not connect to the ontology PostgreSQL database"))?;
    eprintln!("Ontology worker polling for leased jobs");
    let worker = Arc::new(Worker {
        database,
        github,
        required_checks,
        component_graph_checks,
    });
    tokio::select! {
        _ = stop_signal() => {},
        _ = worker.run_jobs() => {},
        _ = worker.reconcile() => {},
        _ = worker.run_component_graph_jobs() => {},
        _ = worker.reconcile_component_graph_prs() => {},
    }
    Ok(())
}

fn configured_checks(variable: &str, default: &str) -> Result<Vec<String>, Failure> {
    let checks: Vec<_> = env::var(variable)
        .unwrap_or_else(|_| default.to_owned())
        .split(',')
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(str::to_owned)
        .collect();
    if checks.is_empty() {
        return Err(Failure::terminal(format!(
            "Configure at least one required GitHub Actions check in {variable}"
        )));
    }
    Ok(checks)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pr_identity_covers_both_repositories_and_branch_names() {
        let matching = json!({
            "number": 11,
            "html_url": "https://github.com/example/app/pull/11",
            "state": "open",
            "head": {"sha": "a".repeat(40), "ref": "ogentic/ontology/demo/candidate", "repo": {"id": 23}},
            "base": {"sha": "b".repeat(40), "ref": "main", "repo": {"id": 23}},
        });
        let branch = "ogentic/ontology/demo/candidate";
        let expected: PullRequest = serde_json::from_value(matching.clone()).unwrap();
        assert!(validate_pr(&expected, 23, branch, "main").is_ok());
        assert!(validate_pr(&expected, 23, branch, "release").is_err());
        let mut other = matching;
        other["head"]["repo"]["id"] = json!(24);
        let fork: PullRequest = serde_json::from_value(other).unwrap();
        assert!(validate_pr(&fork, 23, branch, "main").is_err());
    }

    #[tokio::test]
    #[ignore = "requires a disposable migrated PostgreSQL database"]
    async fn worker_role_can_use_the_migrated_job_rpc_contract() {
        let database_url = env_required("OGENTIC_ONTOLOGY_TEST_DATABASE_URL").unwrap();
        let pool = PgPool::connect(&database_url).await.unwrap();
        let mut transaction = pool.begin().await.unwrap();
        sqlx::query("set local role ontology_worker")
            .execute(&mut *transaction)
            .await
            .unwrap();

        let no_job: Option<Json<Job>> = sqlx::query_scalar("select ontology_private.claim_job()")
            .fetch_one(&mut *transaction)
            .await
            .unwrap();
        assert!(no_job.is_none(), "use an empty disposable job queue");
        let Json(tracked): Json<Vec<TrackedPr>> =
            sqlx::query_scalar("select ontology_private.tracked_prs()")
                .fetch_one(&mut *transaction)
                .await
                .unwrap();
        assert!(tracked.is_empty());
        let id = Uuid::nil();
        let current: bool = sqlx::query_scalar("select ontology_private.job_is_current($1, $2)")
            .bind(id)
            .bind(id)
            .fetch_one(&mut *transaction)
            .await
            .unwrap();
        assert!(!current);
        let failure: String =
            sqlx::query_scalar("select ontology_private.fail_job($1, $2, $3, $4)")
                .bind(id)
                .bind(id)
                .bind("Test failure")
                .bind(true)
                .fetch_one(&mut *transaction)
                .await
                .unwrap();
        assert_eq!(failure, "stale");
        let verification: String = sqlx::query_scalar(
            "select ontology_private.finish_verification($1, $2, $3, $4, $5, $6)",
        )
        .bind(id)
        .bind(id)
        .bind("0".repeat(40))
        .bind(Option::<String>::None)
        .bind(Json(json!({"verified": false})))
        .bind(Json(json!({})))
        .fetch_one(&mut *transaction)
        .await
        .unwrap();
        assert_eq!(verification, "stale");
        let publication: String =
            sqlx::query_scalar("select ontology_private.finish_pr($1, $2, $3, $4, $5)")
                .bind(id)
                .bind(id)
                .bind(1_i64)
                .bind("https://github.com/example/app/pull/1")
                .bind("0".repeat(40))
                .fetch_one(&mut *transaction)
                .await
                .unwrap();
        assert_eq!(publication, "stale");
        let updated: bool = sqlx::query_scalar("select ontology_private.update_pr($1, $2, $3, $4)")
            .bind(id)
            .bind("open")
            .bind(Option::<String>::None)
            .bind("pending")
            .fetch_one(&mut *transaction)
            .await
            .unwrap();
        assert!(!updated);
        transaction.rollback().await.unwrap();
    }
}
