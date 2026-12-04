use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;
use std::io::Cursor;

use oxigraph::io::RdfFormat;
use oxigraph::model::{GraphName, Literal, NamedNode, Quad, Triple};
use oxigraph::sparql::{QueryResults, SparqlEvaluator};
use oxigraph::store::Store;
use reasonable::reasoner::Reasoner;
use rudof_rdf::rdf_core::RDFFormat;
use rudof_rdf::rdf_impl::{OxigraphInMemory, ReaderMode};
use serde::Deserialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use shacl::ir::IRSchema;
use shacl::validator::processor::{GraphValidation, ShaclProcessor};
use shacl::validator::report::ValidationReport;
use shacl::validator::store::{Graph, ShaclDataManager};
use shacl::validator::{ShaclConfig, ShaclValidationMode};

use crate::Diagnostic;
use crate::model::{Entity, EntityKind, Field, FieldType, Metadata, Model, Source};

const RDF_TYPE: &str = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const PREFIXES: &str = concat!(
    "@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .\n",
    "@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .\n",
    "@prefix owl: <http://www.w3.org/2002/07/owl#> .\n",
    "@prefix sh: <http://www.w3.org/ns/shacl#> .\n",
    "@prefix skos: <http://www.w3.org/2004/02/skos/core#> .\n",
    "@prefix prov: <http://www.w3.org/ns/prov#> .\n",
    "@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .\n\n"
);
const MAX_CASES: usize = 32;
const MAX_INSTANCES: usize = 128;
const MAX_ASSERTIONS: usize = 4096;
const MAX_EXPECTATIONS: usize = 128;
const WHITE_SPACE: &str =
    r"\u0009-\u000D\u0020\u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000";

pub(crate) struct SemanticOutput {
    pub ontology: String,
    pub shapes: String,
    pub diagnostics: Vec<Diagnostic>,
}

pub(crate) fn verify(model: &Model, fixtures: Option<&str>, revision: &str) -> SemanticOutput {
    let ontology = ontology_graph(model, revision);
    let (shapes, shape_sources) = shapes_graph(model);
    let mut output = SemanticOutput {
        ontology,
        shapes,
        diagnostics: Vec::new(),
    };

    let shapes_schema = match ShaclDataManager::load(
        &mut Cursor::new(output.shapes.as_bytes()),
        "generated/shapes.ttl",
        &RDFFormat::Turtle,
        None,
    ) {
        Ok(schema) => schema,
        Err(error) => {
            output.diagnostics.push(diagnostic(
                "SHACL_SCHEMA",
                error.to_string(),
                Some("generated/shapes.ttl"),
            ));
            return output;
        }
    };
    if let Err(error) = materialize(&output.ontology) {
        output.diagnostics.push(diagnostic(
            "OWL_SCHEMA",
            error,
            Some("generated/ontology.ttl"),
        ));
        return output;
    }

    let Some(fixtures) = fixtures else {
        return output;
    };
    let fixtures = match serde_json::from_str::<Fixtures>(fixtures) {
        Ok(fixtures) => fixtures,
        Err(error) => {
            let mut finding = diagnostic("FIXTURE_JSON", error.to_string(), Some("fixtures.json"));
            finding.line = u32::try_from(error.line()).ok();
            output.diagnostics.push(finding);
            return output;
        }
    };
    if fixtures.cases.len() > MAX_CASES {
        output.diagnostics.push(fixture_diagnostic(
            "FIXTURE_LIMIT",
            format!("At most {MAX_CASES} fixture cases are supported"),
        ));
        return output;
    }

    let mut names = BTreeSet::new();
    for case in fixtures.cases {
        if case.name.trim().is_empty() || !names.insert(case.name.clone()) {
            output.diagnostics.push(fixture_diagnostic(
                "FIXTURE_NAME",
                format!(
                    "Fixture case names must be nonempty and unique: {:?}",
                    case.name
                ),
            ));
            continue;
        }
        check_case(
            model,
            &output.ontology,
            &shapes_schema,
            &shape_sources,
            case,
            &mut output.diagnostics,
        );
    }
    output
}

fn ontology_graph(model: &Model, revision: &str) -> String {
    let mut graph = String::from(PREFIXES);
    let ontology = iri(&model.ontology_iri);
    writeln!(
        graph,
        "{ontology} a owl:Ontology ; owl:versionIRI <urn:ogentic:ontology:revision:{revision}> ."
    )
    .unwrap();
    let mut properties = BTreeSet::new();
    let mut property_metadata = BTreeMap::<&str, Metadata>::new();
    for field in model.entities.values().flat_map(|entity| &entity.fields) {
        let metadata = property_metadata.entry(&field.iri).or_default();
        if field.metadata.label.is_some() {
            metadata.label.clone_from(&field.metadata.label);
        }
        metadata
            .aliases
            .extend(field.metadata.aliases.iter().cloned());
        metadata
            .provenance
            .extend(field.metadata.provenance.iter().cloned());
    }
    for entity in model.entities.values() {
        let class = iri(&entity.iri);
        writeln!(
            graph,
            "\n{class} a owl:Class ; rdfs:label {} .",
            literal(&entity.name)
        )
        .unwrap();
        if !entity.description.is_empty() {
            writeln!(
                graph,
                "{class} rdfs:comment {} .",
                literal(&entity.description)
            )
            .unwrap();
        }
        write_metadata(&mut graph, &class, &entity.metadata);
        for parent in &entity.implements {
            writeln!(graph, "{class} rdfs:subClassOf {} .", iri(parent)).unwrap();
        }
        for field in &entity.fields {
            let property = iri(&field.iri);
            if properties.insert(field.iri.as_str()) {
                let (kind, range) = match datatype(&field.kind) {
                    Some(datatype) => ("owl:DatatypeProperty", datatype.to_owned()),
                    None => ("owl:ObjectProperty", iri(object_type(&field.kind))),
                };
                writeln!(
                    graph,
                    "{property} a {kind} ; rdfs:label {} ; rdfs:range {range} .",
                    literal(&field.name)
                )
                .unwrap();
                if !field.description.is_empty() {
                    writeln!(
                        graph,
                        "{property} rdfs:comment {} .",
                        literal(&field.description)
                    )
                    .unwrap();
                }
                write_metadata(
                    &mut graph,
                    &property,
                    &property_metadata[field.iri.as_str()],
                );
            }
            if let Some(reverse) = &field.inverse {
                writeln!(graph, "{property} owl:inverseOf {} .", iri(reverse)).unwrap();
            }
            if field.transitive {
                writeln!(graph, "{property} a owl:TransitiveProperty .").unwrap();
            }
            if let Some(parent) = &field.sub_property_of {
                writeln!(graph, "{property} rdfs:subPropertyOf {} .", iri(parent)).unwrap();
            }
        }
    }
    for enumeration in model.enums.values() {
        let class = iri(&enumeration.iri);
        writeln!(
            graph,
            "\n{class} a owl:Class ; rdfs:label {} .",
            literal(&enumeration.name)
        )
        .unwrap();
        for value in &enumeration.values {
            writeln!(
                graph,
                "{} a owl:NamedIndividual, {class} ; rdfs:label {} .",
                iri(&value.iri),
                literal(&value.name)
            )
            .unwrap();
        }
    }
    graph
}

fn write_metadata(graph: &mut String, subject: &str, metadata: &Metadata) {
    if let Some(label) = &metadata.label {
        writeln!(graph, "{subject} skos:prefLabel {} .", literal(label)).unwrap();
    }
    for alias in metadata.aliases.iter().collect::<BTreeSet<_>>() {
        if metadata.label.as_ref() != Some(alias) {
            writeln!(graph, "{subject} skos:altLabel {} .", literal(alias)).unwrap();
        }
    }
    for source in metadata.provenance.iter().collect::<BTreeSet<_>>() {
        writeln!(graph, "{subject} prov:wasDerivedFrom {} .", iri(source)).unwrap();
    }
}

fn shapes_graph(model: &Model) -> (String, BTreeMap<String, &Source>) {
    let mut graph = String::from(PREFIXES);
    let mut sources = BTreeMap::new();
    for entity in model.entities.values() {
        let shape = shape_id(&entity.iri);
        let shape_iri = iri(&shape);
        writeln!(
            graph,
            "{shape_iri} a sh:NodeShape ; sh:targetClass {} .",
            iri(&entity.iri)
        )
        .unwrap();
        sources.insert(shape.clone(), &entity.source);
        for field in &entity.fields {
            let property = format!("{shape}/{}", field.tag);
            let property_iri = iri(&property);
            sources.insert(property, &field.source);
            writeln!(graph, "{shape_iri} sh:property {property_iri} .").unwrap();
            write!(
                graph,
                "{property_iri} a sh:PropertyShape ; sh:path {}",
                iri(&field.iri)
            )
            .unwrap();
            if field.required {
                graph.push_str(" ; sh:minCount 1");
            }
            if !field.repeated {
                graph.push_str(" ; sh:maxCount 1");
            }
            if let Some(datatype) = datatype(&field.kind) {
                write!(graph, " ; sh:datatype {datatype}").unwrap();
            }
            match &field.kind {
                FieldType::Enum(enumeration) => {
                    graph.push_str(" ; sh:in (");
                    for value in &model.enums[enumeration].values {
                        write!(graph, " {}", iri(&value.iri)).unwrap();
                    }
                    graph.push_str(" )");
                }
                FieldType::Value(target) | FieldType::Reference(target) => {
                    write!(graph, " ; sh:nodeKind sh:IRI ; sh:class {}", iri(target)).unwrap();
                }
                FieldType::Uuid => {
                    graph.push_str(" ; sh:pattern \"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$\"");
                }
                FieldType::Timestamp => {
                    graph.push_str(r#" ; sh:pattern "^([1-9][0-9]{3}|0[1-9][0-9]{2}|00[1-9][0-9]|000[1-9])-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\\.[0-9]{1,6})?(Z|[+-](0[0-9]|1[0-3]):[0-5][0-9]|[+-]14:00)$""#);
                }
                _ => {}
            }
            if field.nonblank && matches!(field.kind, FieldType::String) {
                write!(graph, " ; sh:pattern \"[^{WHITE_SPACE}]\"").unwrap();
            }
            graph.push_str(" .\n");
        }
        for (index, pair) in entity.pairs.iter().enumerate() {
            let left = entity
                .fields
                .iter()
                .find(|field| field.name == pair.left)
                .expect("verified pair left field");
            let right = entity
                .fields
                .iter()
                .find(|field| field.name == pair.right)
                .expect("verified pair right field");
            let pair_shape = format!("{shape}/pair/{index}");
            let paired = iri(&pair_shape);
            sources.insert(pair_shape, &entity.source);
            let left = iri(&left.iri);
            let right = iri(&right.iri);
            writeln!(graph, "{shape_iri} sh:node {paired} .").unwrap();
            writeln!(graph, "{paired} a sh:NodeShape ; sh:or (\n  [ sh:property [ sh:path {left} ; sh:minCount 1 ], [ sh:path {right} ; sh:minCount 1 ] ]\n  [ sh:property [ sh:path {left} ; sh:maxCount 0 ], [ sh:path {right} ; sh:maxCount 0 ] ]\n) .").unwrap();
        }
        graph.push('\n');
    }
    (graph, sources)
}

fn shape_id(iri: &str) -> String {
    format!(
        "urn:ogentic:ontology:shape:{:x}",
        Sha256::digest(iri.as_bytes())
    )
}

fn iri(value: &str) -> String {
    format!("<{value}>")
}

fn literal(value: &str) -> String {
    Literal::new_simple_literal(value).to_string()
}

fn datatype(kind: &FieldType) -> Option<&'static str> {
    match kind {
        FieldType::String | FieldType::Uuid => Some("xsd:string"),
        FieldType::Boolean => Some("xsd:boolean"),
        FieldType::Int32 => Some("xsd:int"),
        FieldType::Double => Some("xsd:double"),
        FieldType::Timestamp => Some("xsd:dateTime"),
        FieldType::Enum(_) | FieldType::Value(_) | FieldType::Reference(_) => None,
    }
}

fn object_type(kind: &FieldType) -> &str {
    match kind {
        FieldType::Enum(iri) | FieldType::Value(iri) | FieldType::Reference(iri) => iri,
        _ => unreachable!("datatype properties have no object class"),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Fixtures {
    cases: Vec<FixtureCase>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FixtureCase {
    name: String,
    instances: Vec<FixtureInstance>,
    #[serde(default = "default_conforms")]
    conforms: bool,
    #[serde(default)]
    entails: Vec<FixtureTriple>,
    #[serde(default)]
    not_entails: Vec<FixtureTriple>,
}

fn default_conforms() -> bool {
    true
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FixtureInstance {
    iri: String,
    entity: String,
    fields: BTreeMap<String, Value>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FixtureTriple {
    subject: String,
    predicate: String,
    object: String,
}

fn check_case(
    model: &Model,
    ontology: &str,
    shapes: &IRSchema,
    shape_sources: &BTreeMap<String, &Source>,
    case: FixtureCase,
    diagnostics: &mut Vec<Diagnostic>,
) {
    let asserted = match project_instances(model, &case.instances) {
        Ok(asserted) => format!("{ontology}\n{asserted}"),
        Err(error) => {
            diagnostics.push(fixture_diagnostic(
                "FIXTURE_DATA",
                format!("{}: {error}", case.name),
            ));
            return;
        }
    };
    let report = match validate_assertions(&asserted, shapes) {
        Ok(report) => report,
        Err(error) => {
            diagnostics.push(fixture_diagnostic(
                "SHACL_ENGINE",
                format!("{}: {error}", case.name),
            ));
            return;
        }
    };
    if case.conforms != report.conforms() {
        if report.conforms() || report.results().is_empty() {
            diagnostics.push(fixture_diagnostic(
                "SHACL_CONFORMANCE",
                format!(
                    "{}: expected conforms={}, got {}",
                    case.name,
                    case.conforms,
                    report.conforms()
                ),
            ));
        }
        for result in report.results() {
            let mut finding = fixture_diagnostic(
                "SHACL_CONFORMANCE",
                format!(
                    "{}: focus node {} violates {}{}",
                    case.name,
                    result.focus_node(),
                    result.constraint_component(),
                    result
                        .path()
                        .map_or_else(String::new, |path| format!(" at {path}"))
                ),
            );
            if let Some(shape) = result.source() {
                let key = shape.to_string();
                let key = key
                    .strip_prefix('<')
                    .and_then(|key| key.strip_suffix('>'))
                    .unwrap_or(&key);
                if let Some(source) = shape_sources.get(key) {
                    finding.path = Some(source.path.clone());
                    finding.line = source.line;
                }
            }
            diagnostics.push(finding);
        }
    }
    if !report.conforms() && case.entails.is_empty() && case.not_entails.is_empty() {
        return;
    }
    if case.entails.len() + case.not_entails.len() > MAX_EXPECTATIONS {
        diagnostics.push(fixture_diagnostic(
            "FIXTURE_LIMIT",
            format!(
                "{}: at most {MAX_EXPECTATIONS} entailment expectations are supported",
                case.name
            ),
        ));
        return;
    }
    let completed = match materialize(&asserted) {
        Ok(completed) => completed,
        Err(error) => {
            diagnostics.push(fixture_diagnostic(
                "OWL_REASONING",
                format!("{}: {error}", case.name),
            ));
            return;
        }
    };
    for (triples, expected) in [(case.entails, true), (case.not_entails, false)] {
        for triple in triples {
            match is_entailed(&completed, &triple) {
                Ok(actual) if actual == expected => {}
                Ok(actual) => diagnostics.push(fixture_diagnostic(
                    "OWL_ENTAILMENT",
                    format!(
                        "{}: {} {} {} expected entailed={expected}, got {actual}",
                        case.name, triple.subject, triple.predicate, triple.object
                    ),
                )),
                Err(error) => diagnostics.push(fixture_diagnostic(
                    "OWL_QUERY",
                    format!("{}: {error}", case.name),
                )),
            }
        }
    }
}

fn validate_assertions(asserted: &str, shapes: &IRSchema) -> Result<ValidationReport, String> {
    let data = OxigraphInMemory::from_reader(
        &mut Cursor::new(asserted.as_bytes()),
        "asserted fixture",
        &RDFFormat::Turtle,
        None,
        &ReaderMode::Strict,
    )
    .map_err(|error| error.to_string())?;
    let mut validation = GraphValidation::new(Graph::from(data));
    validation
        .validate(
            shapes,
            &ShaclValidationMode::Native,
            &ShaclConfig::default(),
        )
        .map_err(|error| error.to_string())
}

fn materialize(asserted: &str) -> Result<Store, String> {
    let graph = Store::new().map_err(|error| error.to_string())?;
    graph
        .load_from_reader(RdfFormat::Turtle, Cursor::new(asserted.as_bytes()))
        .map_err(|error| error.to_string())?;
    let triples = graph
        .iter()
        .map(|quad| {
            quad.map(|quad| Triple::new(quad.subject, quad.predicate, quad.object))
                .map_err(|error| error.to_string())
        })
        .collect::<Result<Vec<_>, _>>()?;
    let mut reasoner = Reasoner::new();
    reasoner.load_triples(triples);
    reasoner.reason();
    // Reasonable's datatype-range diagnostic also fires on legitimate object-property
    // class ranges. Asserted datatype and class constraints are checked by SHACL.
    let findings: BTreeSet<_> = reasoner
        .errors()
        .iter()
        .filter(|error| error.code() != "RDFS.DATATYPE_RANGE")
        .map(|error| format!("{}: {}", error.code(), error.message()))
        .collect();
    if !findings.is_empty() {
        return Err(findings.into_iter().collect::<Vec<_>>().join("; "));
    }
    for triple in reasoner.view_output() {
        graph
            .insert(&Quad::new(
                triple.subject.clone(),
                triple.predicate.clone(),
                triple.object.clone(),
                GraphName::DefaultGraph,
            ))
            .map_err(|error| error.to_string())?;
    }
    Ok(graph)
}

fn is_entailed(graph: &Store, triple: &FixtureTriple) -> Result<bool, String> {
    let subject = named(&triple.subject)?;
    let predicate = named(&triple.predicate)?;
    let object = named(&triple.object)?;
    let query = format!("ASK {{ {subject} {predicate} {object} }}");
    let result = SparqlEvaluator::new()
        .parse_query(&query)
        .map_err(|error| error.to_string())?
        .on_store(graph)
        .execute()
        .map_err(|error| error.to_string())?;
    match result {
        QueryResults::Boolean(result) => Ok(result),
        _ => Err("Entailment query did not return a boolean".to_owned()),
    }
}

fn named(iri: &str) -> Result<NamedNode, String> {
    NamedNode::new(iri).map_err(|error| format!("Invalid absolute IRI {iri:?}: {error}"))
}

fn project_instances(model: &Model, instances: &[FixtureInstance]) -> Result<String, String> {
    if instances.len() > MAX_INSTANCES {
        return Err(format!(
            "At most {MAX_INSTANCES} asserted instances are supported"
        ));
    }
    let mut triples = Vec::new();
    let mut subjects = BTreeSet::new();
    for instance in instances {
        let entity = model
            .entities
            .get(&instance.entity)
            .ok_or_else(|| format!("Unknown entity IRI {:?}", instance.entity))?;
        if matches!(entity.kind, EntityKind::Value | EntityKind::Interface) {
            return Err(format!("{} is not a concrete entity", entity.iri));
        }
        let subject = named(&instance.iri)?;
        if !subjects.insert(&instance.iri) {
            return Err(format!("Duplicate instance IRI {}", instance.iri));
        }
        project_fields(model, entity, &subject, &instance.fields, &mut triples)?;
    }
    Ok(triples.join("\n"))
}

fn project_fields(
    model: &Model,
    entity: &Entity,
    subject: &NamedNode,
    fields: &BTreeMap<String, Value>,
    triples: &mut Vec<String>,
) -> Result<(), String> {
    triples.push(format!("{subject} <{RDF_TYPE}> {} .", iri(&entity.iri)));
    for (name, value) in fields {
        let field = entity
            .fields
            .iter()
            .find(|field| &field.json_name == name)
            .ok_or_else(|| format!("{subject}: {} has no field {name:?}", entity.name))?;
        let values = if field.repeated {
            value
                .as_array()
                .map(Vec::as_slice)
                .ok_or_else(|| format!("{subject}: {name} must be an array"))?
        } else {
            std::slice::from_ref(value)
        };
        let mut distinct = BTreeSet::new();
        for value in values {
            let key = value.to_string();
            let object = project_value(model, subject, field, value, &key, triples)?;
            if !distinct.insert(object.clone()) {
                return Err(format!("{subject}: {name} has a duplicate value"));
            }
            triples.push(format!("{subject} {} {object} .", iri(&field.iri)));
            if triples.len() > MAX_ASSERTIONS {
                return Err(format!(
                    "At most {MAX_ASSERTIONS} asserted triples are supported"
                ));
            }
        }
    }
    Ok(())
}

fn project_value(
    model: &Model,
    subject: &NamedNode,
    field: &Field,
    value: &Value,
    key: &str,
    triples: &mut Vec<String>,
) -> Result<String, String> {
    let lexical = match &field.kind {
        FieldType::String | FieldType::Uuid | FieldType::Timestamp => {
            value.as_str().map(str::to_owned)
        }
        FieldType::Boolean => value.as_bool().map(|value| value.to_string()),
        FieldType::Int32 => value
            .as_f64()
            .filter(|value| {
                value.fract() == 0.0
                    && f64::from(i32::MIN) <= *value
                    && *value <= f64::from(i32::MAX)
            })
            .map(|value| (value as i32).to_string()),
        FieldType::Double => value.as_f64().map(|value| value.to_string()),
        FieldType::Reference(_) => {
            return match value.as_str() {
                Some(value) => Ok(named(value)?.to_string()),
                None => Ok(literal(key)),
            };
        }
        FieldType::Enum(enumeration) => {
            return Ok(model.enums[enumeration]
                .values
                .iter()
                .find(|entry| Some(entry.name.as_str()) == value.as_str())
                .map_or_else(|| literal(key), |entry| iri(&entry.iri)));
        }
        FieldType::Value(value_type) => {
            let Some(object) = value.as_object() else {
                return Ok(literal(key));
            };
            let node_key = format!("{}\0{}\0{key}", subject.as_str(), field.iri);
            let node = named(&format!(
                "urn:ogentic:ontology:fixture-value:{:x}",
                Sha256::digest(node_key)
            ))?;
            let fields = object
                .iter()
                .map(|(key, value)| (key.clone(), value.clone()))
                .collect();
            project_fields(model, &model.entities[value_type], &node, &fields, triples)?;
            return Ok(node.to_string());
        }
    };
    match lexical {
        Some(lexical) => Ok(format!(
            "{}^^{}",
            literal(&lexical),
            datatype(&field.kind).expect("scalar field")
        )),
        None if matches!(field.kind, FieldType::String | FieldType::Uuid) => Ok(invalid_value(key)),
        None => Ok(literal(key)),
    }
}

fn invalid_value(value: &str) -> String {
    format!(
        "{}^^<urn:ogentic:ontology:invalid-fixture-value>",
        literal(value)
    )
}

fn fixture_diagnostic(code: &str, message: String) -> Diagnostic {
    diagnostic(code, message, Some("fixtures.json"))
}

fn diagnostic(code: &str, message: String, path: Option<&str>) -> Diagnostic {
    Diagnostic {
        severity: "error".to_owned(),
        code: code.to_owned(),
        message,
        path: path.map(str::to_owned),
        line: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TEAM: &str = "urn:test:Team";
    const GROUP: &str = "urn:test:Group";
    const EXTERNAL: &str = "urn:test:External";
    const NAME: &str = "urn:test:name";
    const CHILD: &str = "urn:test:child";
    const PARENT: &str = "urn:test:parent";

    fn field(iri: &str, name: &str, tag: u32, kind: FieldType) -> Field {
        Field {
            iri: iri.to_owned(),
            name: name.to_owned(),
            json_name: name.to_owned(),
            tag,
            kind,
            repeated: false,
            required: false,
            nonblank: false,
            primary_key: false,
            column: None,
            inverse: None,
            transitive: false,
            sub_property_of: None,
            description: String::new(),
            metadata: Metadata::default(),
            source: Source {
                path: "teams.proto".to_owned(),
                line: Some(tag + 10),
            },
        }
    }

    fn entity(
        iri: &str,
        name: &str,
        kind: EntityKind,
        fields: Vec<Field>,
        implements: Vec<String>,
    ) -> Entity {
        Entity {
            iri: iri.to_owned(),
            name: name.to_owned(),
            kind,
            fields,
            implements,
            description: String::new(),
            metadata: Metadata::default(),
            schema: None,
            table: None,
            pairs: Vec::new(),
            source: Source {
                path: "teams.proto".to_owned(),
                line: Some(1),
            },
        }
    }

    #[test]
    fn shacl_checks_assertions_and_owl_proves_declared_entailments() {
        let name = Field {
            required: true,
            nonblank: true,
            ..field(NAME, "name", 1, FieldType::String)
        };
        let child = Field {
            inverse: Some(PARENT.to_owned()),
            transitive: true,
            ..field(CHILD, "child", 2, FieldType::Reference(TEAM.to_owned()))
        };
        let parent = field(PARENT, "parent", 3, FieldType::Reference(TEAM.to_owned()));
        let group = entity(
            GROUP,
            "Group",
            EntityKind::Interface,
            vec![name.clone()],
            vec![],
        );
        let team = entity(
            TEAM,
            "Team",
            EntityKind::Entity,
            vec![name, child, parent],
            vec![GROUP.to_owned()],
        );
        let external = entity(EXTERNAL, "External", EntityKind::Entity, vec![], vec![]);
        let model = Model {
            ontology_iri: "urn:test:ontology".to_owned(),
            entities: BTreeMap::from([
                (GROUP.to_owned(), group),
                (TEAM.to_owned(), team),
                (EXTERNAL.to_owned(), external),
            ]),
            enums: BTreeMap::new(),
        };
        let mut fixtures = serde_json::json!({"cases": [
            {"name":"entailed without affecting asserted max cardinality","instances":[
                {"iri":"urn:test:a","entity":TEAM,"fields":{"name":"A","child":"urn:test:b"}},
                {"iri":"urn:test:b","entity":TEAM,"fields":{"name":"B","child":"urn:test:c"}},
                {"iri":"urn:test:c","entity":TEAM,"fields":{"name":"C"}}
            ], "entails":[
                {"subject":"urn:test:a","predicate":RDF_TYPE,"object":GROUP},
                {"subject":"urn:test:b","predicate":PARENT,"object":"urn:test:a"},
                {"subject":"urn:test:a","predicate":CHILD,"object":"urn:test:c"}
            ], "notEntails":[{"subject":"urn:test:c","predicate":CHILD,"object":"urn:test:a"}]},
            {"name":"missing required name","conforms":false,"instances":[
                {"iri":"urn:test:d","entity":TEAM,"fields":{}}
            ]},
            {"name":"inferred range does not satisfy asserted type","conforms":false,"instances":[
                {"iri":"urn:test:e","entity":TEAM,"fields":{"name":"E","child":"urn:test:external"}},
                {"iri":"urn:test:external","entity":EXTERNAL,"fields":{}}
            ]},
            {"name":"Unicode whitespace is blank","conforms":false,"instances":[
                {"iri":"urn:test:f","entity":TEAM,"fields":{"name":"\u{00a0}\u{3000}"}}
            ]}
        ]});
        let output = verify(&model, Some(&fixtures.to_string()), "revision");
        assert!(output.diagnostics.is_empty(), "{:#?}", output.diagnostics);

        fixtures["cases"][0]["entails"][2]["object"] = "urn:test:unknown".into();
        fixtures["cases"][1]["conforms"] = true.into();
        let output = verify(&model, Some(&fixtures.to_string()), "revision");
        assert!(
            output
                .diagnostics
                .iter()
                .any(|diagnostic| diagnostic.code == "OWL_ENTAILMENT")
        );
        assert!(
            output
                .diagnostics
                .iter()
                .any(|diagnostic| diagnostic.code == "SHACL_CONFORMANCE"
                    && diagnostic.path.as_deref() == Some("teams.proto")
                    && diagnostic.line == Some(11)),
            "{:#?}",
            output.diagnostics
        );
    }

    #[test]
    fn fixture_scalar_constraints_match_the_generated_wire_types() {
        let item = entity(
            "urn:test:Item",
            "Item",
            EntityKind::Entity,
            vec![
                field("urn:test:count", "count", 1, FieldType::Int32),
                field("urn:test:published", "published", 2, FieldType::Timestamp),
                field("urn:test:id", "id", 3, FieldType::Uuid),
            ],
            vec![],
        );
        let model = Model {
            ontology_iri: "urn:test:ontology".to_owned(),
            entities: BTreeMap::from([(item.iri.clone(), item)]),
            enums: BTreeMap::new(),
        };
        let fixtures = serde_json::json!({"cases": [
            {"name":"valid scalars","instances":[
                {"iri":"urn:test:item:1","entity":"urn:test:Item","fields":{
                    "id":"d2708b7b-2316-4e05-8ba9-0c876a9e8e90","count":5.0,
                    "published":"2024-02-29T12:34:56.123456+14:00"
                }}
            ]},
            {"name":"invalid calendar date","conforms":false,"instances":[
                {"iri":"urn:test:item:2","entity":"urn:test:Item","fields":{"published":"2023-02-29T00:00:00Z"}}
            ]},
            {"name":"fraction beyond PostgreSQL precision","conforms":false,"instances":[
                {"iri":"urn:test:item:3","entity":"urn:test:Item","fields":{"published":"2024-02-29T00:00:00.0000001Z"}}
            ]},
            {"name":"UUID must be lowercase","conforms":false,"instances":[
                {"iri":"urn:test:item:4","entity":"urn:test:Item","fields":{"id":"D2708B7B-2316-4E05-8BA9-0C876A9E8E90"}}
            ]},
            {"name":"invalid signed 32-bit range","conforms":false,"instances":[
                {"iri":"urn:test:item:5","entity":"urn:test:Item","fields":{"count":2147483648i64}}
            ]}
        ]});
        let output = verify(&model, Some(&fixtures.to_string()), "revision");
        assert!(output.diagnostics.is_empty(), "{:#?}", output.diagnostics);
    }
}
