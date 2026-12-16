import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";

export type Binding = {
  repository: string;
  repositoryId: string;
  checkout: string;
  editors: string[];
  paths: string[];
  checks: Record<string, string[]>;
  previewOrigin?: string;
};
export type Run = {
  id: string;
  project: string;
  repository: string;
  actor: string;
  intent: string;
  base: string;
  graphDigest: string;
  configDigest: string;
  branch: string;
  status:
    | "queued"
    | "running"
    | "failed"
    | "checked"
    | "committed"
    | "review"
    | "verified";
  updatedAt: string;
  commit?: string;
  pr?: string;
  preview?: string;
  artifact?: string;
  checks: { name: string; passed: boolean }[];
  files: Record<string, string>;
  tree?: string;
  repair: number;
};
export const publicRun = ({ actor, configDigest, files, ...summary }: Run) => ({
  ...summary,
  paths: Object.keys(files).sort(),
});
export class RunStore {
  readonly db: Database;
  constructor(home: string) {
    if (!isAbsolute(home))
      throw Error("An absolute OGENTIC_RUN_HOME is required");
    mkdirSync(home, { recursive: true, mode: 0o700 });
    if (statSync(home).mode & 0o077)
      throw Error("Private run directory required (0700)");
    this.db = new Database(join(home, "runs.sqlite"), {
      create: true,
      strict: true,
    });
    this.db.exec(`
      PRAGMA busy_timeout=5000;
      PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS runs(
        id TEXT PRIMARY KEY, project TEXT NOT NULL, data TEXT NOT NULL,
        token TEXT, expires INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS events(
        id TEXT NOT NULL, stamp TEXT NOT NULL, kind TEXT NOT NULL, details TEXT NOT NULL
      );`);
  }
  record(run: Run, kind: string, details: string) {
    this.db.run("INSERT INTO events VALUES (?, ?, ?, ?)", [
      run.id,
      new Date().toISOString(),
      kind,
      details,
    ]);
  }
  create(run: Run) {
    this.db
      .transaction(() => {
        this.db.run("INSERT INTO runs(id,project,data) VALUES(?,?,?)", [
          run.id,
          run.project,
          JSON.stringify(run),
        ]);
        this.record(run, "queued", run.base);
      })
      .immediate();
  }
  read(id: string, project: string) {
    const row = this.db
      .query("SELECT * FROM runs WHERE id=? AND project=?")
      .get(id, project) as {
      data: string;
      token: string | null;
      expires: number;
    } | null;
    if (!row) throw Error("Unknown run");
    return { ...row, run: JSON.parse(row.data) as Run };
  }
  list(project: string) {
    return this.db
      .query(
        "SELECT data,expires FROM runs WHERE project=? ORDER BY rowid DESC LIMIT 50",
      )
      .all(project)
      .map((row) => {
        const { data, expires } = row as { data: string; expires: number };
        const run = JSON.parse(data) as Run;
        return {
          ...publicRun(run),
          status:
            run.status === "running" && expires <= Date.now()
              ? "waiting"
              : run.status,
        };
      });
  }
  claim(id: string, project: string, now = Date.now()) {
    return this.db
      .transaction(() => {
        const { run, expires } = this.read(id, project);
        if (expires > now || run.status === "verified")
          throw Error("Run is already claimed or complete");
        const token = randomUUID();
        if (run.status === "queued") run.status = "running";
        run.updatedAt = new Date(now).toISOString();
        this.db.run("UPDATE runs SET token=?,expires=?,data=? WHERE id=?", [
          token,
          now + 300000,
          JSON.stringify(run),
          id,
        ]);
        this.record(run, "claimed", run.status);
        return token;
      })
      .immediate();
  }
  // Check the fencing token inside the writer transaction, including on resume.
  mutate(
    id: string,
    project: string,
    token: string,
    change: (r: Run) => void,
    now = Date.now(),
  ) {
    return this.db
      .transaction(() => {
        const { run, token: owner, expires } = this.read(id, project);
        if (
          !token ||
          token !== owner ||
          expires <= now ||
          run.status === "verified"
        )
          throw Error("Expired worker claim");
        change(run);
        run.updatedAt = new Date(now).toISOString();
        this.db.run(
          "UPDATE runs SET data=?, expires=? WHERE id=? AND token=?",
          [JSON.stringify(run), now + 300000, id, token],
        );
        return run;
      })
      .immediate();
  }
}
