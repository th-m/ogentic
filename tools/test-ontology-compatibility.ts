import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { appSpec } from "../apps/ogentic/web/app-spec.ts";
import { decodeHomepageContent, decodeHomepageReadResult, decodePublishedPage } from "../ontology/projects/ogentic-homepage/generated/types.ts";

const repository = fileURLToPath(new URL("../", import.meta.url));
const project = join(repository, "ontology/projects/ogentic-homepage");
const committedTypeScript = join(project, "generated/types.ts");
const base = join(project, "generated/manifest.json");
const homepageEntityIri = "https://ogentic.com/ontology/homepage/HomepageContent";
const publishedPageIri = "https://ogentic.com/ontology/homepage/PublishedPage";
const pageCopyIri = "https://ogentic.com/ontology/homepage/PublishedPageCopy";
const projectsOntology = join(repository, "ontology/projects/ogentic-projects");
const cargo = process.env.OGENTIC_CARGO ?? "cargo";
const temporary = mkdtempSync(join(tmpdir(), "ogentic-ontology-compatibility-"));

type HomepageFixture = { name: string; conforms?: boolean; instances: { entity: string; fields: Record<string, unknown> }[] };

const homepageDecoders = new Map<string, (input: unknown) => unknown>([
  [homepageEntityIri, decodeHomepageContent],
  [publishedPageIri, decodePublishedPage],
]);

function checkCodec() {
  const { cases }: { cases: HomepageFixture[] } = JSON.parse(readFileSync(join(project, "schema/fixtures.json"), "utf8"));
  for (const fixture of cases) {
    for (const { entity, fields } of fixture.instances) {
      const decodeEntity = homepageDecoders.get(entity);
      assert.ok(decodeEntity, `Missing fixture decoder for ${entity}`);
      const decode = () => decodeEntity(fields);
      if (fixture.conforms === false) {
        assert.throws(decode, TypeError, fixture.name);
      } else {
        assert.deepEqual(decode(), fields, fixture.name);
      }
    }
  }
  const partial = { metric: { customerCount: 12, measuredOn: "2026-12-04" }, testimonials: [] };
  assert.deepEqual(decodeHomepageReadResult(partial), partial);
  assert.throws(() => decodePublishedPage({ ...partial, name: "pages/home" }), TypeError);
}

function compileCandidate(kind: "additive" | "breaking" | "page-breaking") {
  const candidate = join(temporary, kind, "projects/ogentic-homepage");
  cpSync(join(project, "schema"), join(candidate, "schema"), { recursive: true });
  const protoPath = join(candidate, "schema", kind === "page-breaking" ? "homepage-boundaries.proto" : "homepage.proto");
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
    writeFileSync(protoPath, source.replace(/  optional string headline = ([12])/, '  reserved "headline";\n\n  optional string heading = $1'));
    const fixturesPath = join(candidate, "schema/fixtures.json");
    const fixtures: { cases: HomepageFixture[] } = JSON.parse(readFileSync(fixturesPath, "utf8"));
    for (const fixture of fixtures.cases) {
      for (const { entity, fields } of fixture.instances) {
        const copy = kind === "breaking" && entity === homepageEntityIri ? fields
          : kind === "page-breaking" && entity === publishedPageIri ? fields.content : undefined;
        if (copy && typeof copy === "object" && "headline" in copy) {
          Object.assign(copy, { heading: copy.headline });
          delete (copy as Partial<typeof copy>).headline;
        }
      }
    }
    writeFileSync(fixturesPath, JSON.stringify(fixtures));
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

function checkProjectContractBreaks() {
  const candidate = join(temporary, "component-break/projects/ogentic-projects");
  cpSync(join(projectsOntology, "schema"), join(candidate, "schema"), { recursive: true });
  const source = join(candidate, "schema/projects.proto");
  writeFileSync(source, readFileSync(source, "utf8").replace(
    "  optional string label = 1",
    '  reserved "label";\n  optional string caption = 1',
  ));
  const editorSource = join(candidate, "schema/editors.proto");
  writeFileSync(editorSource, readFileSync(editorSource, "utf8").replace(
    "  optional bool verification_passed = 1",
    '  reserved "verification_passed";\n  optional bool verified = 1',
  ));
  const generated = spawnSync(cargo, ["run", "--quiet", "--manifest-path", "ontology/Cargo.toml",
    "-p", "ogentic-ontology", "--", "generate", "--project", candidate,
    "--base", join(projectsOntology, "generated/manifest.json")], { cwd: repository, encoding: "utf8" });
  assert.equal(generated.status, 0, `${generated.error ?? ""}\n${generated.stdout}\n${generated.stderr}`);

  const diagnostics = typeScriptDiagnostics(candidate, join(projectsOntology, "generated/types.ts"));
  const rendererContract = join(repository, "apps/ogentic/web/src/platform/components.ts");
  assert.ok(diagnostics.some(({ file, code }) => file?.fileName === rendererContract && code === 2344),
    `Expected the platform renderer to reject a breaking configuration change\n${ts.formatDiagnostics(diagnostics, diagnosticHost)}`);
  const editorContract = join(repository, "contracts/domains/projects/editor-operations.ts");
  assert.ok(diagnostics.some((diagnostic) => diagnostic.file?.fileName === editorContract && diagnostic.code === 2344 &&
    ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n").includes("operationResult")),
    `Expected editor consumers to reject a breaking operation result change\n${ts.formatDiagnostics(diagnostics, diagnosticHost)}`);
  console.log("Breaking project configuration and editor operation changes fail their consumer compatibility checks.");
}

function rustConsumer(candidate: string) {
  const consumer = resolve(candidate, "../../pilot");
  mkdirSync(consumer);
  cpSync(join(repository, "ontology/pilot/Cargo.toml"), join(consumer, "Cargo.toml"));
  cpSync(join(repository, "ontology/pilot/src"), join(consumer, "src"), { recursive: true });
  cpSync(join(repository, "ontology/Cargo.lock"), join(consumer, "Cargo.lock"));
  // The copied crates share a package name and may share timestamps. Check each candidate independently.
  return spawnSync(cargo, [
    "check", "--offline", "--manifest-path", join(consumer, "Cargo.toml"),
    "--target-dir", join(consumer, "target"),
  ], {
    cwd: repository,
    encoding: "utf8",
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

  const pageBreaking = compileCandidate("page-breaking");
  const pageBreakingDiagnostics = typeScriptDiagnostics(pageBreaking);
  const pageBindings = appSpec.ontologyBindings.filter(({ entityIri }) => entityIri === publishedPageIri || entityIri === pageCopyIri);
  assert.deepEqual([...new Set(pageBindings.map(({ layer }) => layer))].sort(), ["api", "ui"]);
  for (const binding of pageBindings) {
    const source = join(repository, binding.module);
    assert.ok(pageBreakingDiagnostics.some(({ file, code }) => file?.fileName === source && code === 2344),
      `Expected a public Page compatibility error in ${binding.module}\n${ts.formatDiagnostics(pageBreakingDiagnostics, diagnosticHost)}`);
  }
  const pageBreakingRust = rustConsumer(pageBreaking);
  assert.equal(pageBreakingRust.status, 0, `${pageBreakingRust.error ?? ""}\n${pageBreakingRust.stderr}`);
  console.log("A breaking public homepage copy revision fails Page API and UI bindings while the Rust storage consumer still compiles.");
  checkProjectContractBreaks();
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
