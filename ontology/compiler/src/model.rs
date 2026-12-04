use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

#[derive(Debug)]
pub(crate) struct Model {
    pub ontology_iri: String,
    pub entities: BTreeMap<String, Entity>,
    pub enums: BTreeMap<String, Enumeration>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entity {
    pub iri: String,
    pub name: String,
    pub kind: EntityKind,
    pub fields: Vec<Field>,
    pub implements: Vec<String>,
    pub description: String,
    pub metadata: Metadata,
    pub schema: Option<String>,
    pub table: Option<String>,
    pub pairs: Vec<FieldPair>,
    pub source: Source,
}

#[derive(Debug, Clone, Copy, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EntityKind {
    Entity,
    Value,
    Interface,
    Association,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Field {
    pub iri: String,
    pub name: String,
    pub json_name: String,
    pub tag: u32,
    pub kind: FieldType,
    pub repeated: bool,
    pub required: bool,
    pub nonblank: bool,
    pub primary_key: bool,
    pub column: Option<String>,
    pub inverse: Option<String>,
    pub transitive: bool,
    pub sub_property_of: Option<String>,
    pub description: String,
    #[serde(default)]
    pub metadata: Metadata,
    pub source: Source,
}

#[derive(Debug, Clone, Eq, PartialEq, Ord, PartialOrd, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind", content = "iri")]
pub enum FieldType {
    String,
    Boolean,
    Int32,
    Double,
    Timestamp,
    Uuid,
    Enum(String),
    Value(String),
    Reference(String),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Enumeration {
    pub iri: String,
    pub name: String,
    pub values: Vec<EnumValue>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnumValue {
    pub iri: String,
    pub name: String,
    pub number: i32,
}

#[derive(Debug, Clone, Eq, PartialEq, Ord, PartialOrd, Serialize, Deserialize)]
pub struct FieldPair {
    pub left: String,
    pub right: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Source {
    pub path: String,
    pub line: Option<u32>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Metadata {
    pub label: Option<String>,
    pub aliases: Vec<String>,
    pub provenance: Vec<String>,
}
