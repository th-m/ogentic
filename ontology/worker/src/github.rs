use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::{Engine, engine::general_purpose::STANDARD};
use jsonwebtoken::{Algorithm, EncodingKey, Header, encode};
use reqwest::{Client, Method, StatusCode, Url, redirect::Policy};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};

use crate::{Failure, workspace::GitTreeChange};

const MAX_RESPONSE_BYTES: usize = 8 * 1024 * 1024;

pub struct Github {
    http: Client,
    issuer: String,
    key: EncodingKey,
}

pub enum Access {
    Verify,
    Publish,
    Reconcile,
}

#[derive(Debug)]
pub struct Repository {
    owner: String,
    name: String,
    pub id: i64,
    pub installation_id: i64,
}

impl Repository {
    pub fn new(full_name: &str, id: i64, installation_id: i64) -> Result<Self, Failure> {
        let (owner, name) = full_name
            .split_once('/')
            .ok_or_else(|| Failure::terminal("Repository must be in owner/name form"))?;
        let valid = |part: &str| {
            !part.is_empty()
                && part.len() <= 100
                && !matches!(part, "." | "..")
                && part
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
        };
        if !valid(owner) || !valid(name) || id <= 0 || installation_id <= 0 {
            return Err(Failure::terminal("Invalid linked GitHub repository"));
        }
        Ok(Self {
            owner: owner.to_string(),
            name: name.to_string(),
            id,
            installation_id,
        })
    }
}

#[derive(Serialize)]
struct AppClaims<'a> {
    iat: u64,
    exp: u64,
    iss: &'a str,
}

#[derive(Deserialize)]
struct InstallationToken {
    token: String,
}

#[derive(Deserialize)]
struct RepositoryIdentity {
    id: i64,
    full_name: String,
}

#[derive(Deserialize)]
pub struct GitObject {
    pub sha: String,
}

#[derive(Deserialize)]
pub struct Reference {
    pub object: GitObject,
}

#[derive(Deserialize)]
pub struct Commit {
    pub sha: String,
    pub tree: GitObject,
    pub parents: Vec<GitObject>,
}

#[derive(Deserialize)]
pub struct Tree {
    pub tree: Vec<TreeEntry>,
    pub truncated: bool,
}

#[derive(Debug, Deserialize)]
pub struct TreeEntry {
    pub path: String,
    pub mode: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub sha: String,
}

#[derive(Deserialize)]
struct Blob {
    encoding: String,
    size: usize,
    content: String,
}

#[derive(Deserialize)]
pub struct PullRequest {
    pub number: i64,
    pub html_url: String,
    pub state: String,
    pub head: PullRequestRef,
    pub base: PullRequestRef,
    pub merged: Option<bool>,
    pub merge_commit_sha: Option<String>,
}

#[derive(Deserialize)]
pub struct PullRequestRef {
    pub sha: String,
    #[serde(rename = "ref")]
    pub branch: String,
    pub repo: Option<PullRequestRepository>,
}

#[derive(Deserialize)]
pub struct PullRequestRepository {
    pub id: i64,
}

#[derive(Deserialize)]
struct CheckRuns {
    total_count: usize,
    check_runs: Vec<CheckRun>,
}

#[derive(Deserialize)]
struct CheckRun {
    id: i64,
    name: String,
    status: String,
    conclusion: Option<String>,
    app: Option<CheckApp>,
}

#[derive(Deserialize)]
struct CheckApp {
    slug: Option<String>,
}

pub struct ScopedGithub<'a> {
    github: &'a Github,
    pub repository: &'a Repository,
    token: String,
}

impl Github {
    pub fn new(issuer: String, private_key: &[u8]) -> Result<Self, Failure> {
        let key = EncodingKey::from_rsa_pem(private_key)
            .map_err(|_| Failure::terminal("Invalid GitHub App RSA private key"))?;
        let http = Client::builder()
            .timeout(Duration::from_secs(15))
            .redirect(Policy::none())
            .user_agent("ogentic-ontology-worker")
            .build()
            .map_err(|_| Failure::terminal("Could not configure GitHub HTTPS client"))?;
        Ok(Self { http, issuer, key })
    }

    pub async fn scope<'a>(
        &'a self,
        repository: &'a Repository,
        access: Access,
    ) -> Result<ScopedGithub<'a>, Failure> {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| Failure::transient("Worker clock is unavailable"))?
            .as_secs();
        let jwt = encode(
            &Header::new(Algorithm::RS256),
            &AppClaims {
                iat: now.saturating_sub(60),
                exp: now + 480,
                iss: &self.issuer,
            },
            &self.key,
        )
        .map_err(|_| Failure::terminal("Could not sign a GitHub App token"))?;
        let permissions = match access {
            Access::Verify => json!({"contents": "read"}),
            Access::Publish => json!({"contents": "write", "pull_requests": "write"}),
            Access::Reconcile => {
                json!({"contents": "read", "pull_requests": "read", "checks": "read"})
            }
        };
        let installation_id = repository.installation_id.to_string();
        let token_endpoint = api_url(&["app", "installations", &installation_id, "access_tokens"]);
        let token: InstallationToken = self
            .request(
                Method::POST,
                token_endpoint,
                &jwt,
                Some(json!({"repository_ids": [repository.id], "permissions": permissions})),
                "create a scoped installation token",
            )
            .await?;
        let scoped = ScopedGithub {
            github: self,
            repository,
            token: token.token,
        };
        let identity: RepositoryIdentity =
            scoped.get(&[], "identify the linked repository").await?;
        let expected_name = format!("{}/{}", repository.owner, repository.name);
        if identity.id != repository.id || !identity.full_name.eq_ignore_ascii_case(&expected_name)
        {
            return Err(Failure::terminal(
                "Linked GitHub repository identity has changed",
            ));
        }
        Ok(scoped)
    }

    async fn request<T: DeserializeOwned>(
        &self,
        method: Method,
        url: Url,
        token: &str,
        body: Option<Value>,
        action: &str,
    ) -> Result<T, Failure> {
        let mut request = self
            .http
            .request(method, url)
            .bearer_auth(token)
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28");
        if let Some(body) = body {
            request = request.json(&body);
        }
        let mut response = request.send().await.map_err(|_| {
            Failure::transient(format!(
                "GitHub request failed while attempting to {action}"
            ))
        })?;
        let status = response.status();
        if !status.is_success() {
            let limited = response.headers().contains_key("retry-after")
                || response
                    .headers()
                    .get("x-ratelimit-remaining")
                    .is_some_and(|value| value == "0");
            return Err(Failure::github(status, limited, action));
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| {
            Failure::transient(format!(
                "GitHub response interrupted while attempting to {action}"
            ))
        })? {
            if bytes.len() + chunk.len() > MAX_RESPONSE_BYTES {
                return Err(Failure::terminal(format!(
                    "GitHub response too large while attempting to {action}"
                )));
            }
            bytes.extend_from_slice(&chunk);
        }
        serde_json::from_slice(&bytes).map_err(|_| {
            Failure::terminal(format!(
                "Invalid GitHub response while attempting to {action}"
            ))
        })
    }
}

impl ScopedGithub<'_> {
    fn endpoint(&self, path: &[&str]) -> Url {
        let mut segments = vec!["repos", &self.repository.owner, &self.repository.name];
        segments.extend_from_slice(path);
        api_url(&segments)
    }

    async fn get<T: DeserializeOwned>(&self, path: &[&str], action: &str) -> Result<T, Failure> {
        self.github
            .request(Method::GET, self.endpoint(path), &self.token, None, action)
            .await
    }

    async fn post<T: DeserializeOwned>(
        &self,
        path: &[&str],
        body: Value,
        action: &str,
    ) -> Result<T, Failure> {
        self.github
            .request(
                Method::POST,
                self.endpoint(path),
                &self.token,
                Some(body),
                action,
            )
            .await
    }

    pub async fn branch(&self, branch: &str) -> Result<Option<String>, Failure> {
        let mut path = vec!["git", "ref", "heads"];
        path.extend(branch.split('/'));
        match self
            .get::<Reference>(&path, "read the branch reference")
            .await
        {
            Ok(reference) => Ok(Some(reference.object.sha)),
            Err(error) if error.is_status(StatusCode::NOT_FOUND) => Ok(None),
            Err(error) => Err(error),
        }
    }

    pub async fn commit(&self, sha: &str) -> Result<Commit, Failure> {
        self.get(&["git", "commits", sha], "read the pinned commit")
            .await
    }

    pub async fn tree(&self, sha: &str, recursive: bool) -> Result<Tree, Failure> {
        let mut url = self.endpoint(&["git", "trees", sha]);
        if recursive {
            url.query_pairs_mut().append_pair("recursive", "1");
        }
        let tree: Tree = self
            .github
            .request(Method::GET, url, &self.token, None, "read the project tree")
            .await?;
        if tree.truncated {
            return Err(Failure::terminal("The GitHub tree is too large to verify"));
        }
        Ok(tree)
    }

    pub async fn read_blob(&self, sha: &str, limit: usize) -> Result<String, Failure> {
        let blob: Blob = self
            .get(&["git", "blobs", sha], "read the verified base manifest")
            .await?;
        if blob.size > limit || blob.encoding != "base64" {
            return Err(Failure::terminal(
                "Verified base manifest exceeds GitHub file limits",
            ));
        }
        let content: Vec<_> = blob
            .content
            .bytes()
            .filter(|byte| !byte.is_ascii_whitespace())
            .collect();
        let bytes = STANDARD
            .decode(content)
            .map_err(|_| Failure::terminal("Invalid GitHub manifest encoding"))?;
        if bytes.len() != blob.size {
            return Err(Failure::terminal(
                "GitHub manifest size does not match its content",
            ));
        }
        String::from_utf8(bytes)
            .map_err(|_| Failure::terminal("Verified base manifest is not UTF-8"))
    }

    pub async fn create_tree(
        &self,
        base_tree: &str,
        changes: &[GitTreeChange],
    ) -> Result<GitObject, Failure> {
        self.post(
            &["git", "trees"],
            json!({"base_tree": base_tree, "tree": changes}),
            "create the candidate tree",
        )
        .await
    }

    pub async fn create_commit(
        &self,
        base_sha: &str,
        tree: &str,
        message: &str,
    ) -> Result<GitObject, Failure> {
        self.post(
            &["git", "commits"],
            json!({"message": message, "tree": tree, "parents": [base_sha]}),
            "create the candidate commit",
        )
        .await
    }

    pub async fn create_branch(&self, branch: &str, sha: &str) -> Result<Reference, Failure> {
        self.post(
            &["git", "refs"],
            json!({"ref": format!("refs/heads/{branch}"), "sha": sha}),
            "create the candidate branch",
        )
        .await
    }

    pub async fn find_pr(&self, head: &str, base: &str) -> Result<Option<PullRequest>, Failure> {
        let mut url = self.endpoint(&["pulls"]);
        url.query_pairs_mut()
            .append_pair("state", "all")
            .append_pair("head", &format!("{}:{head}", self.repository.owner))
            .append_pair("base", base)
            .append_pair("per_page", "100");
        let matches: Vec<PullRequest> = self
            .github
            .request(
                Method::GET,
                url,
                &self.token,
                None,
                "find the candidate pull request",
            )
            .await?;
        if matches.len() > 1 {
            return Err(Failure::terminal(
                "Multiple pull requests exist for the candidate branch",
            ));
        }
        Ok(matches.into_iter().next())
    }

    pub async fn pull_request(&self, number: i64) -> Result<PullRequest, Failure> {
        self.get(&["pulls", &number.to_string()], "refresh the pull request")
            .await
    }

    pub async fn create_pr(
        &self,
        head: &str,
        base: &str,
        slug: &str,
        digest: &str,
    ) -> Result<PullRequest, Failure> {
        self.post(
            &["pulls"],
            json!({
                "title": format!("Update {slug} ontology"),
                "head": head,
                "base": base,
                "body": format!("Verified Ogentic ontology revision `{digest}`."),
            }),
            "open the candidate pull request",
        )
        .await
    }

    pub async fn checks(&self, sha: &str, required: &[String]) -> Result<&'static str, Failure> {
        let mut url = self.endpoint(&["commits", sha, "check-runs"]);
        url.query_pairs_mut().append_pair("per_page", "100");
        let result: CheckRuns = self
            .github
            .request(
                Method::GET,
                url,
                &self.token,
                None,
                "refresh the pull request checks",
            )
            .await?;
        Ok(required_checks_state(result, required))
    }
}

fn required_checks_state(result: CheckRuns, required: &[String]) -> &'static str {
    if result.total_count != result.check_runs.len() || required.is_empty() {
        return "pending";
    }
    let mut state = "success";
    for name in required {
        let check = result
            .check_runs
            .iter()
            .filter(|check| {
                check.name == *name
                    && check.app.as_ref().and_then(|app| app.slug.as_deref())
                        == Some("github-actions")
            })
            .max_by_key(|check| check.id);
        let Some(check) = check.filter(|check| check.status == "completed") else {
            state = "pending";
            continue;
        };
        if check.conclusion.as_deref() != Some("success") {
            return "failure";
        }
    }
    state
}

fn api_url(path: &[&str]) -> Url {
    let mut url = Url::parse("https://api.github.com").expect("GitHub API URL is valid");
    url.path_segments_mut()
        .expect("GitHub URL has path segments")
        .extend(path);
    url
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fixes_host_and_url_encodes_untrusted_segments() {
        assert!(Repository::new("acme/project/escape", 4, 5).is_err());
        assert!(Repository::new("acme/..", 4, 5).is_err());
        assert!(Repository::new("acme/project", 0, 5).is_err());
        let url = api_url(&["refs", "main?redirect=https://evil.example"]);
        assert_eq!(url.host_str(), Some("api.github.com"));
        assert_eq!(url.path(), "/refs/main%3Fredirect=https:%2F%2Fevil.example");
        assert!(url.query().is_none());
    }

    #[test]
    fn requires_latest_success_from_github_actions() {
        let required = vec!["ontology-contracts".to_string()];
        let read = |checks: Value| {
            serde_json::from_value(json!({
                "total_count": checks.as_array().unwrap().len(), "check_runs": checks
            }))
            .unwrap()
        };
        let check = |id, name, issuer, conclusion| {
            json!({
                "id": id, "name": name, "app": {"slug": issuer}, "status": "completed", "conclusion": conclusion
            })
        };
        let other = check(1, "unrelated", "github-actions", "success");
        let impostor = check(2, "ontology-contracts", "third-party", "success");
        let earlier = check(3, "ontology-contracts", "github-actions", "failure");
        let success = check(4, "ontology-contracts", "github-actions", "success");
        let skipped = check(5, "ontology-contracts", "github-actions", "skipped");
        assert_eq!(
            required_checks_state(read(json!([other, impostor])), &required),
            "pending"
        );
        assert_eq!(
            required_checks_state(read(json!([earlier, success])), &required),
            "success"
        );
        assert_eq!(
            required_checks_state(read(json!([success, skipped])), &required),
            "failure"
        );
    }
}
