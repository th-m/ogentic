mod descriptor;
mod generate;
mod model;
mod normalize;
mod semantic;
mod wire;

use std::collections::{BTreeMap, BTreeSet};

use model::Model;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub use model::{
    EntityKind, EnumValue, Enumeration, Field, FieldPair, FieldType, Metadata, Source,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OntologyInput {
    pub files: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostic {
    pub severity: String,
    pub code: String,
    pub message: String,
    pub path: Option<String>,
    pub line: Option<u32>,
}

impl Diagnostic {
    pub fn error(code: &str, message: impl Into<String>, source: Option<&Source>) -> Self {
        Self {
            severity: "error".to_owned(),
            code: code.to_owned(),
            message: message.into(),
            path: source.map(|source| source.path.clone()),
            line: source.and_then(|source| source.line),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerificationReport {
    pub verified: bool,
    pub diagnostics: Vec<Diagnostic>,
    pub manifest: Option<VerifiedManifest>,
    pub artifacts: BTreeMap<String, String>,
    pub changes: Vec<Change>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifiedManifest {
    pub revision: String,
    pub ontology_iri: String,
    pub profile: String,
    #[serde(default)]
    pub imports: BTreeMap<String, String>,
    pub entities: BTreeMap<String, EntityManifest>,
    pub enums: BTreeMap<String, EnumManifest>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EntityManifest {
    pub name: String,
    pub kind: EntityKind,
    pub compatibility_version: String,
    pub shape_version: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub metadata: Metadata,
    pub fields: Vec<Field>,
    pub implements: Vec<String>,
    pub pairs: Vec<FieldPair>,
    pub schema: Option<String>,
    pub table: Option<String>,
    pub reservations: Reservations,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnumManifest {
    #[serde(flatten)]
    pub declaration: Enumeration,
    pub reservations: Reservations,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Reservations {
    pub names: BTreeSet<String>,
    pub tags: Vec<TagRange>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct TagRange {
    pub start: i32,
    pub end: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub entity_iri: String,
    pub name: String,
    pub kind: String,
    pub category: String,
}

pub fn compile(input: &OntologyInput, base: Option<&VerifiedManifest>) -> VerificationReport {
    let descriptor = match descriptor::compile(input) {
        Ok(descriptor) => descriptor,
        Err(diagnostics) => return failed(diagnostics, Vec::new()),
    };
    let schema = match normalize::normalize(&descriptor.pool, input, &descriptor.imports) {
        Ok(schema) => schema,
        Err(diagnostics) => return failed(diagnostics, Vec::new()),
    };
    let revision = source_revision(input);
    let mut diagnostics = Vec::new();
    let manifest = manifest(&schema, revision, base);
    let changes = base.map_or_else(Vec::new, |base| compare(base, &manifest, &mut diagnostics));

    let semantic = semantic::verify(
        &schema.model,
        input.files.get("fixtures.json").map(String::as_str),
        &manifest.revision,
    );
    diagnostics.extend(semantic.diagnostics);
    if diagnostics
        .iter()
        .any(|diagnostic| diagnostic.severity == "error")
    {
        return failed(diagnostics, changes);
    }

    let mut artifacts = generate::generate(&schema.model, &manifest);
    match wire::generate(&descriptor.bytes, input) {
        Ok(wire_artifacts) => artifacts.extend(wire_artifacts),
        Err(errors) => {
            diagnostics.extend(errors);
            return failed(diagnostics, changes);
        }
    }
    artifacts.insert("generated/ontology.ttl".to_owned(), semantic.ontology);
    artifacts.insert("generated/shapes.ttl".to_owned(), semantic.shapes);
    artifacts.insert(
        "generated/manifest.json".to_owned(),
        format!(
            "{}\n",
            serde_json::to_string_pretty(&manifest)
                .expect("manifest formats contain only serializable values")
        ),
    );
    VerificationReport {
        verified: true,
        diagnostics,
        manifest: Some(manifest),
        artifacts,
        changes,
    }
}

fn failed(diagnostics: Vec<Diagnostic>, changes: Vec<Change>) -> VerificationReport {
    VerificationReport {
        verified: false,
        diagnostics,
        manifest: None,
        artifacts: BTreeMap::new(),
        changes,
    }
}

fn source_revision(input: &OntologyInput) -> String {
    let mut digest = Sha256::new();
    digest_value(&mut digest, b"ogentic-ontology-source-v1");
    digest_value(&mut digest, env!("CARGO_PKG_VERSION").as_bytes());
    digest_value(&mut digest, descriptor::PROFILE.as_bytes());
    for (path, contents) in &input.files {
        digest_value(&mut digest, path.as_bytes());
        digest_value(&mut digest, contents.as_bytes());
    }
    format!("{:x}", digest.finalize())
}

fn digest_value(digest: &mut Sha256, value: &[u8]) {
    digest.update((value.len() as u64).to_be_bytes());
    digest.update(value);
}

fn manifest(
    schema: &normalize::Schema,
    revision: String,
    base: Option<&VerifiedManifest>,
) -> VerifiedManifest {
    let model = &schema.model;
    let mut property_declarations = BTreeMap::<&str, Vec<&str>>::new();
    for entity in model.entities.values() {
        for field in &entity.fields {
            property_declarations
                .entry(&field.iri)
                .or_default()
                .push(&entity.iri);
        }
    }
    let hashes = shape_records(model);
    let dependencies: BTreeMap<_, _> = model
        .entities
        .keys()
        .map(|id| {
            (
                id.as_str(),
                reachable_declarations(model, id, &property_declarations),
            )
        })
        .collect();
    let mut entities: BTreeMap<_, _> = model
        .entities
        .iter()
        .map(|(id, entity)| {
            let shape_version = shape_version(id, &dependencies[id.as_str()], &hashes);
            let entry = EntityManifest {
                name: entity.name.clone(),
                kind: entity.kind,
                compatibility_version: shape_version.clone(),
                shape_version,
                description: entity.description.clone(),
                metadata: entity.metadata.clone(),
                fields: entity.fields.clone(),
                implements: entity.implements.clone(),
                pairs: entity.pairs.clone(),
                schema: entity.schema.clone(),
                table: entity.table.clone(),
                reservations: schema.entity_reservations[id].clone(),
            };
            (id.clone(), entry)
        })
        .collect();
    let enums: BTreeMap<_, _> = model
        .enums
        .iter()
        .map(|(id, enumeration)| {
            (
                id.clone(),
                EnumManifest {
                    declaration: enumeration.clone(),
                    reservations: schema.enum_reservations[id].clone(),
                },
            )
        })
        .collect();
    if let Some(base) = base {
        let breaking_entities = base
            .entities
            .iter()
            .filter(|(id, original)| {
                entities
                    .get(*id)
                    .is_none_or(|updated| entity_change(original, updated) == "breaking")
            })
            .map(|(id, _)| id.as_str());
        let breaking_enums = base
            .enums
            .iter()
            .filter(|(id, original)| {
                enums
                    .get(*id)
                    .is_none_or(|updated| enum_changed(original, updated))
            })
            .map(|(id, _)| id.as_str());
        let breaking: BTreeSet<_> = breaking_entities.chain(breaking_enums).collect();
        for (id, entity) in &mut entities {
            if let Some(prior) = base.entities.get(id)
                && !dependencies[id.as_str()]
                    .iter()
                    .any(|id| breaking.contains(id))
            {
                entity.compatibility_version = prior.compatibility_version.clone();
            }
        }
    }
    VerifiedManifest {
        revision,
        ontology_iri: model.ontology_iri.clone(),
        profile: "ogentic.ontology.v1".to_owned(),
        imports: schema.imports.clone(),
        entities,
        enums,
    }
}

fn shape_records(model: &Model) -> BTreeMap<&str, Vec<u8>> {
    let entities = model.entities.values().map(|entity| {
        let fields: Vec<_> = entity
            .fields
            .iter()
            .map(|field| {
                serde_json::json!({
                    "iri": field.iri,
                    "name": field.name,
                    "jsonName": field.json_name,
                    "tag": field.tag,
                    "kind": field.kind,
                    "repeated": field.repeated,
                    "required": field.required,
                    "nonblank": field.nonblank,
                    "primaryKey": field.primary_key,
                    "column": field.column,
                    "inverse": field.inverse,
                    "transitive": field.transitive,
                    "subPropertyOf": field.sub_property_of,
                })
            })
            .collect();
        let record = serde_json::json!({
            "name": entity.name,
            "kind": entity.kind,
            "implements": entity.implements,
            "schema": entity.schema,
            "table": entity.table,
            "pairedFields": entity.pairs,
            "fields": fields,
        });
        (
            entity.iri.as_str(),
            serde_json::to_vec(&record).expect("shape records contain only serializable values"),
        )
    });
    let enums = model.enums.values().map(|enumeration| {
        (
            enumeration.iri.as_str(),
            serde_json::to_vec(enumeration)
                .expect("enumeration records contain only serializable values"),
        )
    });
    entities.chain(enums).collect()
}

fn reachable_declarations<'a>(
    model: &'a Model,
    root: &'a str,
    property_declarations: &BTreeMap<&str, Vec<&'a str>>,
) -> BTreeSet<&'a str> {
    let mut reachable = BTreeSet::new();
    let mut pending = vec![root];
    while let Some(id) = pending.pop() {
        if !reachable.insert(id) {
            continue;
        }
        let Some(entity) = model.entities.get(id) else {
            continue;
        };
        pending.extend(entity.implements.iter().map(String::as_str));
        for field in &entity.fields {
            if let FieldType::Enum(id) | FieldType::Value(id) | FieldType::Reference(id) =
                &field.kind
            {
                pending.push(id);
            }
            for property in [&field.inverse, &field.sub_property_of]
                .into_iter()
                .flatten()
            {
                if let Some(owners) = property_declarations.get(property.as_str()) {
                    pending.extend(owners.iter().copied());
                }
            }
        }
    }

    reachable
}

fn shape_version(
    root: &str,
    reachable: &BTreeSet<&str>,
    records: &BTreeMap<&str, Vec<u8>>,
) -> String {
    let mut digest = Sha256::new();
    digest_value(&mut digest, b"ogentic-ontology-contract-v1");
    digest_value(&mut digest, root.as_bytes());
    for id in reachable.iter().copied() {
        digest_value(&mut digest, id.as_bytes());
        digest_value(&mut digest, &records[id]);
    }
    format!("{:x}", digest.finalize())
}

pub fn compare(
    base: &VerifiedManifest,
    candidate: &VerifiedManifest,
    diagnostics: &mut Vec<Diagnostic>,
) -> Vec<Change> {
    if base.ontology_iri != candidate.ontology_iri {
        diagnostics.push(Diagnostic::error(
            "ONTOLOGY_ID_CHANGED",
            "An existing ontology must retain its ontology IRI",
            None,
        ));
    }
    let mut changes = Vec::new();
    for (id, original) in &base.entities {
        let Some(updated) = candidate.entities.get(id) else {
            changes.push(change(id, &original.name, "removed", "breaking"));
            continue;
        };
        reservations_preserved(
            &original.reservations,
            &updated.reservations,
            &original.name,
            diagnostics,
        );
        check_wire_reservations(
            original
                .fields
                .iter()
                .map(|field| (field.iri.as_str(), field.name.as_str(), field.tag as i32)),
            updated
                .fields
                .iter()
                .map(|field| (field.iri.as_str(), field.name.as_str(), field.tag as i32)),
            &updated.reservations,
            &original.name,
            diagnostics,
        );

        if original.shape_version != updated.shape_version {
            let category = if original.compatibility_version != updated.compatibility_version {
                "breaking"
            } else {
                entity_change(original, updated)
            };
            changes.push(change(id, &updated.name, "changed", category));
        }
    }
    for (id, introduced) in &candidate.entities {
        if !base.entities.contains_key(id) {
            changes.push(change(id, &introduced.name, "added", "additive"));
        }
    }
    for (id, original) in &base.enums {
        let Some(updated) = candidate.enums.get(id) else {
            changes.push(change(
                id,
                &original.declaration.name,
                "removed",
                "breaking",
            ));
            continue;
        };
        reservations_preserved(
            &original.reservations,
            &updated.reservations,
            &original.declaration.name,
            diagnostics,
        );
        check_wire_reservations(
            original
                .declaration
                .values
                .iter()
                .map(|value| (value.iri.as_str(), value.name.as_str(), value.number)),
            updated
                .declaration
                .values
                .iter()
                .map(|value| (value.iri.as_str(), value.name.as_str(), value.number)),
            &updated.reservations,
            &original.declaration.name,
            diagnostics,
        );
        if enum_changed(original, updated) {
            changes.push(change(id, &updated.declaration.name, "changed", "breaking"));
        }
    }
    for (id, introduced) in &candidate.enums {
        if !base.enums.contains_key(id) {
            changes.push(change(
                id,
                &introduced.declaration.name,
                "added",
                "additive",
            ));
        }
    }
    changes.sort_by(|left, right| left.entity_iri.cmp(&right.entity_iri));
    changes
}

fn entity_change(original: &EntityManifest, updated: &EntityManifest) -> &'static str {
    if original.name != updated.name
        || original.kind != updated.kind
        || original.implements != updated.implements
        || original.schema != updated.schema
        || original.table != updated.table
        || original.pairs != updated.pairs
    {
        return "breaking";
    }
    let breaking_field = original.fields.iter().any(|original| {
        updated
            .fields
            .iter()
            .find(|field| field.iri == original.iri)
            .is_none_or(|field| {
                field.name != original.name
                    || field.json_name != original.json_name
                    || field.tag != original.tag
                    || field.kind != original.kind
                    || field.repeated != original.repeated
                    || field.column != original.column
                    || field.primary_key != original.primary_key
                    || field.required != original.required
                    || field.nonblank != original.nonblank
                    || field.inverse != original.inverse
                    || field.transitive != original.transitive
                    || field.sub_property_of != original.sub_property_of
            })
    });
    if breaking_field
        || updated.fields.iter().any(|field| {
            field.required && !original.fields.iter().any(|prior| prior.iri == field.iri)
        })
    {
        return "breaking";
    }
    if updated.fields.len() > original.fields.len() {
        return "additive";
    }
    "review"
}

fn enum_changed(original: &EnumManifest, updated: &EnumManifest) -> bool {
    original.declaration.name != updated.declaration.name
        || original
            .declaration
            .values
            .iter()
            .map(|value| (&value.iri, &value.name, value.number))
            .ne(updated
                .declaration
                .values
                .iter()
                .map(|value| (&value.iri, &value.name, value.number)))
}

fn change(id: &str, name: &str, kind: &str, category: &str) -> Change {
    Change {
        entity_iri: id.to_owned(),
        name: name.to_owned(),
        kind: kind.to_owned(),
        category: category.to_owned(),
    }
}

fn reservations_preserved(
    original: &Reservations,
    updated: &Reservations,
    name: &str,
    diagnostics: &mut Vec<Diagnostic>,
) {
    for previous in original.names.difference(&updated.names) {
        diagnostics.push(Diagnostic::error(
            "PROTOBUF_RESERVATION",
            format!("{name} must keep the reserved name {previous}"),
            None,
        ));
    }
    for range in &original.tags {
        let mut intervals = updated.tags.clone();
        intervals.sort_by_key(|interval| interval.start);
        let mut cursor = i64::from(range.start);
        for interval in intervals {
            if i64::from(interval.start) > cursor {
                break;
            }
            cursor = cursor.max(i64::from(interval.end) + 1);
        }
        if cursor <= i64::from(range.end) {
            diagnostics.push(Diagnostic::error(
                "PROTOBUF_RESERVATION",
                format!(
                    "{name} must keep reserved numbers {} through {}",
                    range.start, range.end
                ),
                None,
            ));
        }
    }
}

fn check_wire_reservations<'a>(
    original: impl Iterator<Item = (&'a str, &'a str, i32)>,
    updated: impl Iterator<Item = (&'a str, &'a str, i32)>,
    reservations: &Reservations,
    declaration: &str,
    diagnostics: &mut Vec<Diagnostic>,
) {
    let updated: BTreeMap<_, _> = updated
        .map(|(iri, name, number)| (iri, (name, number)))
        .collect();
    for (iri, name, number) in original {
        match updated.get(iri) {
            Some((updated_name, updated_number)) => {
                if *updated_number != number {
                    diagnostics.push(Diagnostic::error(
                        "PROTOBUF_RENUMBER",
                        format!("{declaration}.{name} must retain its Protobuf number {number}"),
                        None,
                    ));
                }
                if *updated_name != name && !reservations.names.contains(name) {
                    diagnostics.push(Diagnostic::error(
                        "PROTOBUF_RESERVATION",
                        format!("{declaration} must reserve former name {name}"),
                        None,
                    ));
                }
            }
            None => {
                if !reservations.names.contains(name)
                    || !reservations
                        .tags
                        .iter()
                        .any(|range| range.start <= number && range.end >= number)
                {
                    diagnostics.push(Diagnostic::error(
                        "PROTOBUF_RESERVATION",
                        format!(
                            "{declaration} must reserve removed name {name} and number {number}"
                        ),
                        None,
                    ));
                }
            }
        }
    }
}
