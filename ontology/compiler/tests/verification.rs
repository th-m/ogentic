use std::collections::BTreeMap;

use ogentic_ontology::{OntologyInput, VerificationReport, compile};
use sha2::{Digest, Sha256};

const SOURCE: &str = r#"
syntax = "proto3";
package ogentic.contacts.v1;

import "ogentic/ontology/v1/options.proto";

option (ogentic.ontology.v1.ontology) = { iri: "urn:test:contacts" };

message Contact {
  option (ogentic.ontology.v1.entity) = { iri: "urn:test:Contact" kind: ENTITY };
  optional string name = 1 [(ogentic.ontology.v1.property) = { iri: "urn:test:name" required: true }];
  Phone phone = 2 [(ogentic.ontology.v1.property) = { iri: "urn:test:phone" }];
}

message Phone {
  option (ogentic.ontology.v1.entity) = { iri: "urn:test:Phone" kind: VALUE };
  optional string number = 1 [(ogentic.ontology.v1.property) = { iri: "urn:test:number" required: true }];
}
"#;

fn input(source: &str) -> OntologyInput {
    OntologyInput {
        files: BTreeMap::from([("contacts.proto".to_owned(), source.to_owned())]),
    }
}

fn assert_verified(report: &VerificationReport) {
    assert!(report.verified, "{:#?}", report.diagnostics);
}

#[test]
fn descriptor_annotations_produce_deterministic_artifacts() {
    let first = compile(&input(SOURCE), None);
    let second = compile(&input(SOURCE), None);
    assert_verified(&first);
    assert_verified(&second);
    assert_eq!(first.artifacts, second.artifacts);
    let manifest = first.manifest.unwrap();
    assert_eq!(manifest.entities["urn:test:Contact"].fields[0].name, "name");
    assert_eq!(manifest.entities["urn:test:Contact"].fields[1].tag, 2);
    assert!(first.artifacts["generated/types.ts"].contains("decodeContact"));
    assert!(first.artifacts["generated/types.rs"].contains("ContactCompatibilityVersion"));
    assert!(first.artifacts["generated/ontology.ttl"].contains("urn:test:Contact"));
    assert!(first.artifacts["generated/shapes.ttl"].contains("urn:test:name"));
    let schemas: serde_json::Value =
        serde_json::from_str(&first.artifacts["generated/json-schemas.json"]).unwrap();
    assert_eq!(schemas["ontologyDigest"], manifest.revision);
    let contact = &schemas["projections"]["urn:test:Contact"];
    assert_eq!(
        contact["compatibilityVersion"],
        manifest.entities["urn:test:Contact"].compatibility_version
    );
    assert_eq!(contact["schema"]["required"], serde_json::json!(["name"]));
    assert_eq!(
        contact["schema"]["properties"]["phone"]["$ref"],
        "#/$defs/Phone"
    );
    assert_eq!(
        contact["schema"]["$defs"]["Phone"]["required"],
        serde_json::json!(["number"])
    );
    assert!(
        first
            .artifacts
            .keys()
            .any(|name| name.starts_with("generated/wire/"))
    );
}

#[test]
fn additive_changes_keep_pins_and_breaking_changes_reach_consumers() {
    let report = compile(&input(SOURCE), None);
    assert_verified(&report);
    let baseline = report.manifest.unwrap();

    let additive = SOURCE.replace(
        "optional string number = 1",
        "optional string extension = 2 [(ogentic.ontology.v1.property) = { iri: \"urn:test:extension\" }];\n  optional string number = 1",
    );
    let report = compile(&input(&additive), Some(&baseline));
    assert_verified(&report);
    let added = report.manifest.unwrap();
    for id in ["urn:test:Contact", "urn:test:Phone"] {
        assert_ne!(
            baseline.entities[id].shape_version,
            added.entities[id].shape_version
        );
        assert_eq!(
            baseline.entities[id].compatibility_version,
            added.entities[id].compatibility_version
        );
    }

    let breaking = additive.replace("optional string number = 1", "optional int32 number = 1");
    let report = compile(&input(&breaking), Some(&added));
    assert_verified(&report);
    let changed = report.manifest.unwrap();
    for id in ["urn:test:Contact", "urn:test:Phone"] {
        assert_ne!(
            added.entities[id].compatibility_version,
            changed.entities[id].compatibility_version
        );
    }
    assert!(
        report
            .changes
            .iter()
            .all(|change| change.category == "breaking")
    );
}

#[test]
fn rename_reserves_historical_wire_names() {
    let base = compile(&input(SOURCE), None);
    assert_verified(&base);
    let rename = SOURCE.replace(
        "optional string name = 1",
        "optional string display_name = 1",
    );
    let report = compile(&input(&rename), base.manifest.as_ref());
    assert!(!report.verified);
    assert!(
        report
            .diagnostics
            .iter()
            .any(|item| item.code == "PROTOBUF_RESERVATION")
    );
    assert!(report.artifacts.is_empty());

    let reserved = rename.replace(
        "optional string display_name",
        "reserved \"name\";\n  optional string display_name",
    );
    assert_verified(&compile(&input(&reserved), base.manifest.as_ref()));
}

#[test]
fn validates_explicit_presence_and_source_paths() {
    let no_presence = SOURCE.replace("optional string name", "string name");
    let result = compile(&input(&no_presence), None);
    assert!(!result.verified);
    let issue = result
        .diagnostics
        .iter()
        .find(|item| item.code == "FIELD_PRESENCE")
        .unwrap();
    assert_eq!(issue.path.as_deref(), Some("contacts.proto"));
    assert!(issue.line.is_some());

    let mut invalid_path = input(SOURCE);
    invalid_path
        .files
        .insert("../escape.proto".to_owned(), SOURCE.to_owned());
    let result = compile(&invalid_path, None);
    assert!(!result.verified);
    assert!(
        result
            .diagnostics
            .iter()
            .any(|item| item.code == "SOURCE_PATH")
    );
}

#[test]
fn import_locks_verify_contents_without_fetching_external_ontologies() {
    let mut project = input(SOURCE);
    project.files.insert(
        "imports/address.proto".to_owned(),
        r#"
syntax = "proto3";
package ogentic.address.v1;

import "ogentic/ontology/v1/options.proto";

option (ogentic.ontology.v1.ontology) = { iri: "urn:test:address" };

message Address {
  option (ogentic.ontology.v1.entity) = { iri: "urn:test:Address" kind: VALUE };
  optional string street = 1 [(ogentic.ontology.v1.property) = { iri: "urn:test:street" }];
}
"#
        .to_owned(),
    );
    let result = compile(&project, None);
    assert!(!result.verified);
    assert!(
        result
            .diagnostics
            .iter()
            .any(|item| item.code == "IMPORT_UNPINNED")
    );

    let digest = format!(
        "{:x}",
        Sha256::digest(project.files["imports/address.proto"].as_bytes())
    );
    project.files.insert(
        "ontology.lock".to_owned(),
        format!(r#"{{"imports":{{"imports/address.proto":"{digest}"}}}}"#),
    );
    let pinned = compile(&project, None);
    assert_verified(&pinned);
    assert_eq!(
        pinned.manifest.unwrap().imports["imports/address.proto"],
        digest
    );

    project
        .files
        .get_mut("imports/address.proto")
        .unwrap()
        .push('\n');
    let changed = compile(&project, None);
    assert!(!changed.verified);
    assert!(
        changed
            .diagnostics
            .iter()
            .any(|item| item.code == "IMPORT_DIGEST")
    );
}

#[test]
fn references_keep_the_target_identity_type_in_protobuf_and_generated_contracts() {
    let string_reference = SOURCE.replace(
        "optional string name = 1",
        "optional string predecessor = 3 [(ogentic.ontology.v1.property) = { iri: \"urn:test:predecessor\" reference: \"urn:test:Contact\" }];\n  optional int32 id = 4 [(ogentic.ontology.v1.property) = { iri: \"urn:test:id\" required: true primary_key: true }];\n  optional string name = 1",
    );
    let report = compile(&input(&string_reference), None);
    assert!(!report.verified);
    assert!(
        report
            .diagnostics
            .iter()
            .any(|item| item.code == "REFERENCE_WIRE_TYPE")
    );

    let int_reference =
        string_reference.replace("optional string predecessor", "optional int32 predecessor");
    let report = compile(&input(&int_reference), None);
    assert_verified(&report);
    assert!(report.artifacts["generated/types.ts"].contains("\"predecessor\"?: number"));
}

#[test]
fn publishes_skos_and_prov_metadata_without_invalidating_component_types() {
    let base = compile(&input(SOURCE), None);
    assert_verified(&base);
    let base = base.manifest.unwrap();
    let metadata = SOURCE
        .replace(
            "kind: ENTITY };",
            r#"kind: ENTITY metadata: { label: "Contact record" aliases: "Person record" provenance: "urn:source:registry" } };"#,
        )
        .replace(
            r#"iri: "urn:test:name" required: true"#,
            r#"iri: "urn:test:name" required: true metadata: { label: "Full name" aliases: "Name" provenance: "urn:source:name" }"#,
        );
    let report = compile(&input(&metadata), Some(&base));
    assert_verified(&report);
    let updated = report.manifest.unwrap();
    assert_ne!(base.revision, updated.revision);
    assert!(report.changes.is_empty());
    assert_eq!(
        base.entities["urn:test:Contact"].compatibility_version,
        updated.entities["urn:test:Contact"].compatibility_version
    );
    assert_eq!(
        base.entities["urn:test:Contact"].shape_version,
        updated.entities["urn:test:Contact"].shape_version
    );
    let owl = &report.artifacts["generated/ontology.ttl"];
    assert!(owl.contains(r#"<urn:test:Contact> skos:prefLabel "Contact record""#));
    assert!(owl.contains(r#"<urn:test:Contact> skos:altLabel "Person record""#));
    assert!(owl.contains(r#"<urn:test:name> skos:prefLabel "Full name""#));
    assert!(owl.contains("<urn:test:name> prov:wasDerivedFrom <urn:source:name>"));

    let invalid = metadata.replace("urn:source:name", "relative-path");
    let report = compile(&input(&invalid), Some(&base));
    assert!(!report.verified);
    assert!(
        report
            .diagnostics
            .iter()
            .any(|item| item.code == "PROVENANCE_IRI")
    );
}
