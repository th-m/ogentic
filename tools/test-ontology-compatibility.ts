import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { appSpec } from "../apps/ogentic/web/app-spec.ts";
import { decodeHomepageContent } from "../ontology/projects/ogentic-homepage/generated/types.ts";

const repository = fileURLToPath(new URL("../", import.meta.url));
const project = join(repository, "ontology/projects/ogentic-homepage");
const committedTypeScript = join(project, "generated/types.ts");
const base = join(project, "generated/manifest.json");
const homepageEntityIri = "https://ogentic.com/ontology/homepage/HomepageContent";
const projectsOntology = join(repository, "ontology/projects/ogentic-projects");
const cargo = process.env.OGENTIC_CARGO ?? "cargo";
const temporary = mkdtempSync(join(tmpdir(), "ogentic-ontology-compatibility-"));

type HomepageFixture = { name: string; conforms?: boolean; instances: { fields: unknown }[] };

function checkCodec() {
  const { cases }: { cases: HomepageFixture[] } = JSON.parse(readFileSync(join(project, "schema/fixtures.json"), "utf8"));
  for (const fixture of cases) {
    for (const { fields } of fixture.instances) {
      const decode = () => decodeHomepageContent(fields);
      if (fixture.conforms === false) {
        assert.throws(decode, TypeError, fixture.name);
      } else {
        assert.deepEqual(decode(), fields, fixture.name);
      }
    }
  }
}

function compileCandidate(kind: "additive" | "breaking") {
  const candidate = join(temporary, kind, "projects/ogentic-homepage");
  cpSync(join(project, "schema"), join(candidate, "schema"), { recursive: true });
  const protoPath = join(candidate, "schema/homepage.proto");
  const source = readFileSync(protoPath, "utf8");
  if (kind === "additive") {
    writeFileSync(protoPath, source.replace(/\n}\n\nmessage HomepageMetric/, `

  optional string callout = 8 [(ogentic.ontology.v1.property) = {
    iri: "https://ogentic.com/ontology/homepage/callout"
    column: "callout"
  }];
}

message HomepageMetric
`));
  } else {
    writeFileSync(protoPath, source.replace("  optional string headline = 2", '  reserved "headline";\n\n  optional string heading = 2'));
    const fixtures = join(candidate, "schema/fixtures.json");
    writeFileSync(fixtures, readFileSync(fixtures, "utf8").replaceAll('"headline":', '"heading":'));
  }

  const generated = spawnSync(cargo, ["run", "--quiet", "--manifest-path", "ontology/Cargo.toml",
    "-p", "ogentic-ontology", "--", "generate", "--project", candidate, "--base", base], {
    cwd: repository,
    encoding: "utf8",
  });
  assert.equal(generated.status, 0, `${generated.error ?? ""}\n${generated.stdout}\n${generated.stderr}`);
  return candidate;
}

const diagnosticHost = {
  getCanonicalFileName: (file: string) => file,
  getCurrentDirectory: () => repository,
  getNewLine: () => "\n",
};

function typeScriptDiagnostics(projectDirectory: string, committedPath = committedTypeScript) {
  const configFile = join(repository, "apps/ogentic/web/tsconfig.json");
  const config = ts.readConfigFile(configFile, ts.sys.readFile);
  if (config.error) throw new Error(ts.formatDiagnostic(config.error, diagnosticHost));
  const options = ts.parseJsonConfigFileContent(config.config, ts.sys, dirname(configFile), {
    noEmit: true,
    incremental: false,
  });
  assert.equal(options.errors.length, 0, ts.formatDiagnostics(options.errors, diagnosticHost));

  const replacement = readFileSync(join(projectDirectory, "generated/types.ts"), "utf8");
  const host = ts.createCompilerHost(options.options);
  const getSourceFile = host.getSourceFile;
  host.getSourceFile = (file, languageVersion, onError, createNewSourceFile) => resolve(file) === committedPath
    ? ts.createSourceFile(file, replacement, languageVersion)
    : getSourceFile(file, languageVersion, onError, createNewSourceFile);

  return ts.getPreEmitDiagnostics(ts.createProgram(options.fileNames, options.options, host));
}

function checkComponentConfigurationBreak() {
  const candidate = join(temporary, "component-break/projects/ogentic-projects");
  cpSync(join(projectsOntology, "schema"), join(candidate, "schema"), { recursive: true });
  const source = join(candidate, "schema/projects.proto");
  writeFileSync(source, readFileSync(source, "utf8").replace(
    "  optional string label = 1",
    '  reserved "label";\n  optional string caption = 1',
  ));
  const generated = spawnSync(cargo, ["run", "--quiet", "--manifest-path", "ontology/Cargo.toml",
    "-p", "ogentic-ontology", "--", "generate", "--project", candidate,
    "--base", join(projectsOntology, "generated/manifest.json")], { cwd: repository, encoding: "utf8" });
  assert.equal(generated.status, 0, `${generated.error ?? ""}\n${generated.stdout}\n${generated.stderr}`);

  const diagnostics = typeScriptDiagnostics(candidate, join(projectsOntology, "generated/types.ts"));
  const rendererContract = join(repository, "apps/ogentic/web/src/platform/components.ts");
  assert.ok(diagnostics.some(({ file, code }) => file?.fileName === rendererContract && code === 2344),
    `Expected the platform renderer to reject a breaking configuration change\n${ts.formatDiagnostics(diagnostics, diagnosticHost)}`);
  console.log("A breaking ComponentConfiguration revision fails the published renderer's compatibility check.");
}

function rustConsumer(candidate: string) {
  const consumer = resolve(candidate, "../../pilot");
  mkdirSync(consumer);
  cpSync(join(repository, "ontology/pilot/Cargo.toml"), join(consumer, "Cargo.toml"));
  cpSync(join(repository, "ontology/pilot/src"), join(consumer, "src"), { recursive: true });
  cpSync(join(repository, "ontology/Cargo.lock"), join(consumer, "Cargo.lock"));
  return spawnSync(cargo, ["check", "--offline", "--manifest-path", join(consumer, "Cargo.toml")], {
    cwd: repository,
    encoding: "utf8",
    env: { ...process.env, CARGO_TARGET_DIR: process.env.CARGO_TARGET_DIR ?? join(repository, "ontology/target") },
  });
}

try {
  checkCodec();
  const additive = compileCandidate("additive");
  const additiveDiagnostics = typeScriptDiagnostics(additive);
  assert.equal(additiveDiagnostics.length, 0, ts.formatDiagnostics(additiveDiagnostics, diagnosticHost));
  const additiveRust = rustConsumer(additive);
  assert.equal(additiveRust.status, 0, `${additiveRust.error ?? ""}\n${additiveRust.stderr}`);

  const breaking = compileCandidate("breaking");
  const breakingDiagnostics = typeScriptDiagnostics(breaking);
  const diagnosticsText = ts.formatDiagnostics(breakingDiagnostics, diagnosticHost);
  const homepageBindings = appSpec.ontologyBindings.filter(({ entityIri, layer }) =>
    entityIri === homepageEntityIri && layer !== "rust"
  );
  assert.deepEqual([...new Set(homepageBindings.map(({ layer }) => layer))].sort(), ["api", "database", "ui"]);
  for (const binding of homepageBindings) {
    const source = join(repository, binding.module);
    assert.ok(breakingDiagnostics.some(({ file, code }) => file?.fileName === source && code === 2344),
      `Expected a compatibility error in ${binding.module}\n${diagnosticsText}`);
  }
  const breakingRust = rustConsumer(breaking);
  assert.notEqual(breakingRust.status, 0);
  assert.match(breakingRust.stderr, /review the Rust HomepageContent consumer for this ontology revision/);
  console.log("HomepageContent optional additions compile. The breaking revision fails DB, API, UI, and Rust bindings.");
  checkComponentConfigurationBreak();
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
