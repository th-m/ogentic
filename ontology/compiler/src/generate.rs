use std::{collections::BTreeMap, fmt::Write as _};

use serde_json::{Map, Value, json};

use crate::{
    VerifiedManifest,
    model::{Entity, Field, FieldType, Model},
};

pub(crate) fn generate(model: &Model, manifest: &VerifiedManifest) -> BTreeMap<String, String> {
    BTreeMap::from([
        ("generated/types.ts".into(), typescript(model, manifest)),
        ("generated/types.rs".into(), rust(model, manifest)),
        ("generated/postgres.sql".into(), postgres(model)),
        (
            "generated/json-schemas.json".into(),
            json_schemas(model, manifest),
        ),
    ])
}

fn json_schemas(model: &Model, manifest: &VerifiedManifest) -> String {
    let projections: BTreeMap<_, _> = model
        .entities
        .values()
        .map(|entity| {
            let mut definitions = Map::new();
            let mut schema = json_entity(model, entity, &mut definitions);
            schema["$schema"] = json!("https://json-schema.org/draft/2020-12/schema");
            if !definitions.is_empty() {
                schema["$defs"] = Value::Object(definitions);
            }
            (
                &entity.iri,
                json!({
                    "compatibilityVersion": manifest.entities[&entity.iri].compatibility_version,
                    "projectionId": "domain-json-v1",
                    "schema": schema,
                }),
            )
        })
        .collect();

    format!(
        "{}\n",
        serde_json::to_string_pretty(&json!({
            "ontologyDigest": manifest.revision,
            "projections": projections,
        }))
        .expect("JSON Schema projections are serializable")
    )
}

fn json_entity(model: &Model, entity: &Entity, definitions: &mut Map<String, Value>) -> Value {
    let mut required = Vec::new();
    let mut properties = Map::new();
    for field in &entity.fields {
        if field.required {
            required.push(&field.json_name);
        }
        let scalar = match resolved_type(model, &field.kind) {
            FieldType::String if nonblank(model, field) => {
                json!({"type": "string", "pattern": r"\S"})
            }
            FieldType::String => json!({"type": "string"}),
            FieldType::Boolean => json!({"type": "boolean"}),
            FieldType::Int32 => {
                json!({"type": "integer", "minimum": i32::MIN, "maximum": i32::MAX})
            }
            FieldType::Double => json!({"type": "number"}),
            FieldType::Timestamp => json!({"type": "string", "format": "date-time"}),
            FieldType::Uuid => json!({"type": "string", "format": "uuid"}),
            FieldType::Enum(iri) => json!({
                "type": "string",
                "enum": model.enums[iri].values.iter().map(|value| &value.name).collect::<Vec<_>>(),
            }),
            FieldType::Value(iri) => {
                let value = &model.entities[iri];
                if !definitions.contains_key(&value.name) {
                    definitions.insert(value.name.clone(), Value::Null);
                    let schema = json_entity(model, value, definitions);
                    definitions.insert(value.name.clone(), schema);
                }
                json!({"$ref": format!("#/$defs/{}", value.name)})
            }
            FieldType::Reference(_) => unreachable!("references have scalar keys"),
        };
        let schema = if field.repeated {
            json!({"type": "array", "items": scalar, "uniqueItems": true, "minItems": u32::from(field.required)})
        } else {
            scalar
        };
        properties.insert(field.json_name.clone(), schema);
    }

    let mut dependencies = BTreeMap::<&str, Vec<&str>>::new();
    for pair in &entity.pairs {
        let json_name = |name: &str| {
            entity
                .fields
                .iter()
                .find(|field| field.name == name)
                .expect("validated pair")
                .json_name
                .as_str()
        };
        let (left, right) = (json_name(&pair.left), json_name(&pair.right));
        dependencies.entry(left).or_default().push(right);
        dependencies.entry(right).or_default().push(left);
    }
    json!({
        "type": "object",
        "properties": properties,
        "required": required,
        "dependentRequired": dependencies,
        "additionalProperties": false,
    })
}

fn string(value: &str) -> String {
    serde_json::to_string(value).expect("string serialization cannot fail")
}

fn lower_initial(name: &str) -> String {
    let (initial, rest) = name.split_at(1);
    initial.to_ascii_lowercase() + rest
}

pub(crate) fn constant_name(name: &str) -> String {
    let mut result = String::new();
    let characters: Vec<_> = name.chars().collect();
    for (index, character) in characters.iter().enumerate() {
        if index > 0 && character.is_ascii_uppercase() {
            let after_lower = characters[index - 1].is_ascii_lowercase();
            let before_lower = characters
                .get(index + 1)
                .is_some_and(char::is_ascii_lowercase);
            if after_lower || before_lower {
                result.push('_');
            }
        }
        result.push(character.to_ascii_uppercase());
    }
    result
}

fn rust_field(name: &str) -> String {
    match name {
        "as" | "async" | "await" | "break" | "const" | "continue" | "dyn" | "else" | "enum"
        | "extern" | "false" | "fn" | "for" | "if" | "impl" | "in" | "let" | "loop" | "match"
        | "mod" | "move" | "mut" | "pub" | "ref" | "return" | "static" | "struct" | "trait"
        | "true" | "type" | "unsafe" | "use" | "where" | "while" | "abstract" | "become"
        | "box" | "do" | "final" | "gen" | "macro" | "override" | "priv" | "try" | "typeof"
        | "unsized" | "virtual" | "yield" => format!("r#{name}"),
        _ => name.to_owned(),
    }
}

fn resolved_type<'a>(model: &'a Model, kind: &'a FieldType) -> &'a FieldType {
    let FieldType::Reference(target) = kind else {
        return kind;
    };
    primary_key(&model.entities[target]).map_or(&FieldType::Uuid, |field| &field.kind)
}

fn primary_key(entity: &Entity) -> Option<&Field> {
    entity.fields.iter().find(|field| field.primary_key)
}

fn nonblank(model: &Model, field: &Field) -> bool {
    field.nonblank
        || matches!(&field.kind, FieldType::Reference(target)
        if primary_key(&model.entities[target]).is_some_and(|field| field.nonblank))
}

fn ts_scalar(model: &Model, kind: &FieldType) -> String {
    match resolved_type(model, kind) {
        FieldType::String | FieldType::Timestamp | FieldType::Uuid => "string".into(),
        FieldType::Boolean => "boolean".into(),
        FieldType::Int32 | FieldType::Double => "number".into(),
        FieldType::Enum(iri) => model.enums[iri].name.clone(),
        FieldType::Value(iri) => model.entities[iri].name.clone(),
        FieldType::Reference(_) => unreachable!("references have scalar keys"),
    }
}

fn ts_field_type(model: &Model, field: &Field) -> String {
    let scalar = ts_scalar(model, &field.kind);
    if field.repeated {
        format!("{scalar}[]")
    } else {
        scalar
    }
}

fn ts_decoder(model: &Model, field: &Field) -> String {
    match resolved_type(model, &field.kind) {
        FieldType::String if nonblank(model, field) => "ontologyNonblank".into(),
        FieldType::String => "ontologyString".into(),
        FieldType::Boolean => "ontologyBoolean".into(),
        FieldType::Int32 => "ontologyInteger".into(),
        FieldType::Double => "ontologyNumber".into(),
        FieldType::Timestamp => "ontologyTimestamp".into(),
        FieldType::Uuid => "ontologyUuid".into(),
        FieldType::Enum(iri) => format!("decode{}", model.enums[iri].name),
        FieldType::Value(iri) => format!("decode{}", model.entities[iri].name),
        FieldType::Reference(_) => unreachable!("references have scalar keys"),
    }
}

fn optional(field: &Field) -> bool {
    !field.required && !field.repeated
}

fn typescript(model: &Model, manifest: &VerifiedManifest) -> String {
    let mut output = String::from("// Generated by `ogentic-ontology generate`.\n\n");
    output.push_str(TS_COMMON);
    let decoders: std::collections::BTreeSet<_> = model
        .entities
        .values()
        .flat_map(|entity| &entity.fields)
        .map(|field| ts_decoder(model, field))
        .collect();
    for (names, helper) in [
        (
            &[
                "ontologyString",
                "ontologyNonblank",
                "ontologyTimestamp",
                "ontologyUuid",
            ][..],
            TS_STRING,
        ),
        (&["ontologyNumber", "ontologyInteger"][..], TS_NUMBER),
        (&["ontologyBoolean"][..], TS_BOOLEAN),
        (&["ontologyInteger"][..], TS_INTEGER),
        (&["ontologyNonblank"][..], TS_NONBLANK),
        (&["ontologyTimestamp"][..], TS_TIMESTAMP),
        (&["ontologyUuid"][..], TS_UUID),
    ] {
        if names.iter().any(|name| decoders.contains(*name)) {
            output.push_str(helper);
        }
    }
    if model
        .entities
        .values()
        .any(|entity| entity.fields.iter().any(|field| field.repeated))
    {
        output.push_str(TS_SET);
    }

    for enumeration in model.enums.values() {
        let name = &enumeration.name;
        let values = enumeration
            .values
            .iter()
            .map(|value| string(&value.name))
            .collect::<Vec<_>>()
            .join(", ");
        writeln!(output, "const {name}Values = [{values}] as const;\nexport type {name} = (typeof {name}Values)[number];").unwrap();
        writeln!(
            output,
            "export function decode{name}(value: unknown, path = {name:?}): {name} {{"
        )
        .unwrap();
        writeln!(output, "  const match = {name}Values.find((candidate) => candidate === value);\n  if (match === undefined) return ontologyInvalid(path, {name:?});\n  return match;\n}}\n").unwrap();
    }

    for entity in model.entities.values() {
        let name = &entity.name;
        let symbol = lower_initial(name);
        let version = &manifest.entities[&entity.iri].compatibility_version;
        writeln!(output, "export type {name} = {{").unwrap();
        for field in &entity.fields {
            let key = string(&field.json_name);
            let modifier = if optional(field) { "?" } else { "" };
            writeln!(
                output,
                "  {key}{modifier}: {};",
                ts_field_type(model, field)
            )
            .unwrap();
        }
        writeln!(output, "}};\n\nexport const {symbol}CompatibilityVersion = {version:?} as const;\nexport type {name}CompatibilityVersion = typeof {symbol}CompatibilityVersion;\n").unwrap();
        ts_postgres(model, entity, &symbol, &mut output);

        let keys = entity
            .fields
            .iter()
            .map(|field| string(&field.json_name))
            .collect::<Vec<_>>()
            .join(", ");
        writeln!(output, "export function decode{name}(input: unknown, path = {name:?}): {name} {{\n  const record = ontologyRecord(input, path, [{keys}]);\n  const value: {name} = {{").unwrap();
        for field in entity.fields.iter().filter(|field| !optional(field)) {
            let key = string(&field.json_name);
            let decode = ts_decoder(model, field);
            let argument = format!(
                "ontologyGet(record, {key}), `${{path}}.{}`",
                field.json_name
            );
            if field.repeated {
                let defaulted = if field.required {
                    String::new()
                } else {
                    format!("!ontologyHas(record, {key}) ? [] : ")
                };
                writeln!(
                    output,
                    "    [{key}]: {defaulted}ontologySet({argument}, {decode}, {}),",
                    field.required
                )
                .unwrap();
            } else {
                writeln!(output, "    [{key}]: {decode}({argument}),").unwrap();
            }
        }
        output.push_str("  };\n");
        for field in entity.fields.iter().filter(|field| optional(field)) {
            let key = string(&field.json_name);
            let decode = ts_decoder(model, field);
            writeln!(output, "  if (ontologyHas(record, {key})) value[{key}] = {decode}(record[{key}], `${{path}}.{}`);", field.json_name).unwrap();
        }
        for pair in &entity.pairs {
            let left = &entity
                .fields
                .iter()
                .find(|field| field.name == pair.left)
                .expect("validated pair")
                .json_name;
            let right = &entity
                .fields
                .iter()
                .find(|field| field.name == pair.right)
                .expect("validated pair")
                .json_name;
            writeln!(output, "  if ((value[{}] === undefined) !== (value[{}] === undefined)) {{\n    return ontologyInvalid(path, \"{left} and {right} together\");\n  }}", string(left), string(right)).unwrap();
        }
        output.push_str("  return value;\n}\n\n");
    }
    output
}

fn ts_postgres(model: &Model, entity: &Entity, symbol: &str, output: &mut String) {
    let (Some(schema), Some(table)) = (&entity.schema, &entity.table) else {
        return;
    };
    let fields = entity
        .fields
        .iter()
        .filter_map(|field| field.column.as_ref().map(|column| (field, column)));
    writeln!(output, "export const {symbol}Postgres = {{\n  schema: {schema:?},\n  table: {table:?},\n  columns: {{").unwrap();
    for (field, column) in fields.clone() {
        writeln!(output, "    [{}]: {column:?},", string(&field.json_name)).unwrap();
    }
    output.push_str("  },\n  properties: {\n");
    for (field, _) in fields {
        let reference = if let FieldType::Reference(iri) = &field.kind {
            let (schema, table, column) = postgres_reference(&model.entities[iri]);
            format!(", reference: {{ schema: {schema:?}, table: {table:?}, column: {column:?} }}")
        } else {
            String::new()
        };
        writeln!(output, "    [{}]: {{ dataType: {:?}, nullable: {}, primaryKey: {}, nonblank: {}{reference} }},", string(&field.json_name), sql_field_type(model, field), optional(field), field.primary_key, nonblank(model, field)).unwrap();
    }
    output.push_str("  },\n} as const;\n\n");
}

const TS_COMMON: &str = r#"function ontologyInvalid(path: string, expected: string): never {
  throw new TypeError(`${path}: expected ${expected}`);
}

function ontologyHas(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function ontologyGet(record: Record<string, unknown>, key: string): unknown {
  return ontologyHas(record, key) ? record[key] : undefined;
}

function ontologyRecord(value: unknown, path: string, keys: string[]): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return ontologyInvalid(path, "an object");
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return ontologyInvalid(path, "a plain object");
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!keys.includes(key)) return ontologyInvalid(`${path}.${key}`, "a declared field");
  }
  return record;
}

"#;

const TS_STRING: &str = r#"function ontologyString(value: unknown, path: string): string {
  if (typeof value !== "string") return ontologyInvalid(path, "a string");
  return value;
}

"#;

const TS_NUMBER: &str = r#"function ontologyNumber(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return ontologyInvalid(path, "a finite number");
  return value;
}

"#;

const TS_BOOLEAN: &str = r#"function ontologyBoolean(value: unknown, path: string): boolean {
  if (typeof value !== "boolean") return ontologyInvalid(path, "a boolean");
  return value;
}

"#;

const TS_INTEGER: &str = r#"function ontologyInteger(value: unknown, path: string): number {
  const number = ontologyNumber(value, path);
  if (!Number.isInteger(number) || number < -2147483648 || number > 2147483647) {
    return ontologyInvalid(path, "a signed 32-bit integer");
  }
  return number;
}

"#;

const TS_NONBLANK: &str = r#"function ontologyNonblank(value: unknown, path: string): string {
  const content = ontologyString(value, path);
  if (!/[^\p{White_Space}]/u.test(content)) return ontologyInvalid(path, "a nonblank string");
  return content;
}

"#;

const TS_TIMESTAMP: &str = r#"function ontologyTimestamp(value: unknown, path: string): string {
  const content = ontologyString(value, path);
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(?:Z|[+-](\d{2}):(\d{2}))$/.exec(content);
  if (!parts || parts[0] !== content) return ontologyInvalid(path, "an RFC 3339 timestamp with up to six fractional digits");
  const [, y, m, d, hh, mm, ss, zh = "0", zm = "0"] = parts;
  const [year, month, day, hour, minute, second, offsetHour, offsetMinute] =
    [Number(y), Number(m), Number(d), Number(hh), Number(mm), Number(ss), Number(zh), Number(zm)] as const;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (year === 0 || month < 1 || month > 12 || day < 1 || day > (days[month - 1] ?? 0) ||
      hour > 23 || minute > 59 || second > 59 || offsetHour > 14 || offsetMinute > 59 ||
      (offsetHour === 14 && offsetMinute !== 0)) {
    return ontologyInvalid(path, "a valid timestamp date and time");
  }
  return content;
}

"#;

fn rust_scalar(model: &Model, kind: &FieldType) -> String {
    match resolved_type(model, kind) {
        FieldType::String | FieldType::Timestamp | FieldType::Uuid => "String".into(),
        FieldType::Boolean => "bool".into(),
        FieldType::Int32 => "i32".into(),
        FieldType::Double => "f64".into(),
        FieldType::Enum(iri) => model.enums[iri].name.clone(),
        FieldType::Value(iri) => model.entities[iri].name.clone(),
        FieldType::Reference(_) => unreachable!("references have scalar keys"),
    }
}

fn rust_field_type(model: &Model, field: &Field) -> String {
    rust_field_container(rust_scalar(model, &field.kind), field)
}

fn rust_field_container(scalar: String, field: &Field) -> String {
    if field.repeated {
        format!("Vec<{scalar}>")
    } else if optional(field) {
        format!("Option<{scalar}>")
    } else {
        scalar
    }
}

fn rust_validation(model: &Model, field: &Field) -> Option<(&'static str, &'static str)> {
    match resolved_type(model, &field.kind) {
        FieldType::String if nonblank(model, field) => {
            Some(("VALUE.trim().is_empty()", "a nonblank string"))
        }
        FieldType::Double => Some(("!VALUE.is_finite()", "a finite number")),
        FieldType::Timestamp => Some((
            "!ontology_timestamp(VALUE)",
            "an RFC 3339 timestamp with up to six fractional digits",
        )),
        FieldType::Uuid => Some(("!ontology_uuid(VALUE)", "a lowercase UUID")),
        _ => None,
    }
}

fn rust(model: &Model, manifest: &VerifiedManifest) -> String {
    let mut output = String::from(
        "// Generated by `ogentic-ontology generate`.\n\nuse serde::{Deserialize, Serialize};\n\n",
    );
    output.push_str("#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]\npub struct OntologyCompatibilityVersion<const A: u64, const B: u64, const C: u64, const D: u64>;\n\n");
    if model
        .entities
        .values()
        .any(|entity| entity.fields.iter().any(optional))
    {
        output.push_str(RUST_PRESENT);
    }
    if model
        .entities
        .values()
        .any(|entity| entity.fields.iter().any(|field| field.repeated))
    {
        output.push_str(RUST_DISTINCT);
    }
    if model
        .entities
        .values()
        .flat_map(|entity| &entity.fields)
        .any(|field| resolved_type(model, &field.kind) == &FieldType::Timestamp)
    {
        output.push_str(RUST_TIMESTAMP);
    }
    if model
        .entities
        .values()
        .flat_map(|entity| &entity.fields)
        .any(|field| resolved_type(model, &field.kind) == &FieldType::Uuid)
    {
        output.push_str(RUST_UUID);
    }
    if model
        .entities
        .values()
        .flat_map(|entity| &entity.fields)
        .any(|field| resolved_type(model, &field.kind) == &FieldType::Int32)
    {
        output.push_str(RUST_INTEGER);
    }

    for enumeration in model.enums.values() {
        writeln!(output, "#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]\n#[allow(non_camel_case_types)]\npub enum {} {{", enumeration.name).unwrap();
        for value in &enumeration.values {
            writeln!(
                output,
                "    #[serde(rename = {:?})]\n    {},",
                value.name,
                rust_field(&value.name)
            )
            .unwrap();
        }
        output.push_str("}\n\n");
    }
    for entity in model.entities.values() {
        let name = &entity.name;
        let constant = constant_name(name);
        let version = &manifest.entities[&entity.iri].compatibility_version;
        let version_words = [0, 16, 32, 48]
            .map(|index| format!("0x{}", &version[index..index + 16]))
            .join(", ");
        writeln!(output, "pub const {constant}_COMPATIBILITY_VERSION: &str = {version:?};\npub type {name}CompatibilityVersion = OntologyCompatibilityVersion<{version_words}>;\n").unwrap();
        if let (Some(schema), Some(table)) = (&entity.schema, &entity.table) {
            writeln!(output, "pub const {constant}_POSTGRES_TABLE: (&str, &str) = ({schema:?}, {table:?});\npub const {constant}_POSTGRES_COLUMNS: &[(&str, &str)] = &[").unwrap();
            for field in &entity.fields {
                if let Some(column) = &field.column {
                    writeln!(output, "    ({:?}, {column:?}),", field.json_name).unwrap();
                }
            }
            output.push_str("];\n\n");
        }
        writeln!(output, "#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]\n#[serde(try_from = \"ontology_raw::{name}\")]\npub struct {name} {{").unwrap();
        for field in &entity.fields {
            if optional(field) {
                writeln!(
                    output,
                    "    #[serde(rename = {:?}, skip_serializing_if = \"Option::is_none\")]",
                    field.json_name
                )
                .unwrap();
            } else {
                writeln!(output, "    #[serde(rename = {:?})]", field.json_name).unwrap();
            }
            writeln!(
                output,
                "    pub {}: {},",
                rust_field(&field.name),
                rust_field_type(model, field)
            )
            .unwrap();
        }
        output.push_str("}\n\n");
        rust_validate(model, entity, &mut output);
        writeln!(output, "impl TryFrom<ontology_raw::{name}> for {name} {{\n    type Error = String;\n\n    fn try_from(raw: ontology_raw::{name}) -> Result<Self, Self::Error> {{\n        let value = Self {{").unwrap();
        for field in &entity.fields {
            let key = rust_field(&field.name);
            let raw = format!("raw.{key}");
            let value = if resolved_type(model, &field.kind) != &FieldType::Int32 {
                raw
            } else if field.repeated {
                format!("{raw}.into_iter().map(|value| value.0).collect()")
            } else if optional(field) {
                format!("{raw}.map(|value| value.0)")
            } else {
                format!("{raw}.0")
            };
            writeln!(output, "            {key}: {value},").unwrap();
        }
        output.push_str("        };\n        value.validate()?;\n        Ok(value)\n    }\n}\n\n");
    }

    output.push_str("mod ontology_raw {\n    use serde::Deserialize;\n");
    for entity in model.entities.values() {
        writeln!(
            output,
            "\n    #[derive(Deserialize)]\n    #[serde(deny_unknown_fields)]\n    pub struct {} {{",
            entity.name
        )
        .unwrap();
        for field in &entity.fields {
            let attributes = if optional(field) {
                ", default, deserialize_with = \"super::ontology_present\""
            } else if field.repeated && !field.required {
                ", default"
            } else {
                ""
            };
            let scalar = rust_scalar(model, &field.kind);
            let scalar = match resolved_type(model, &field.kind) {
                FieldType::Int32 => "super::OntologyInteger".into(),
                FieldType::Value(_) | FieldType::Enum(_) => format!("super::{scalar}"),
                _ => scalar,
            };
            let field_type = rust_field_container(scalar, field);
            writeln!(
                output,
                "        #[serde(rename = {:?}{attributes})]\n        pub(super) {}: {field_type},",
                field.json_name,
                rust_field(&field.name)
            )
            .unwrap();
        }
        output.push_str("    }\n");
    }
    output.push_str("}\n");
    output
}

fn rust_validate(model: &Model, entity: &Entity, output: &mut String) {
    writeln!(
        output,
        "impl {} {{\n    pub fn validate(&self) -> Result<(), String> {{",
        entity.name
    )
    .unwrap();
    for field in &entity.fields {
        let key = rust_field(&field.name);
        let path = format!("{}.{}", entity.name, field.json_name);
        let validation = rust_validation(model, field);
        let nested = matches!(field.kind, FieldType::Value(_));
        if field.repeated {
            if field.required {
                writeln!(output, "        if self.{key}.is_empty() {{\n            return Err(\"{path}: expected a nonempty array\".into());\n        }}").unwrap();
            }
            writeln!(output, "        if !ontology_distinct(&self.{key}) {{\n            return Err(\"{path}: expected distinct values\".into());\n        }}").unwrap();
            if validation.is_some() || nested {
                writeln!(output, "        for value in &self.{key} {{").unwrap();
                rust_validate_value(output, validation, nested, "value", &path, "            ");
                output.push_str("        }\n");
            }
        } else if validation.is_some() || nested {
            if optional(field) {
                writeln!(output, "        if let Some(value) = &self.{key} {{").unwrap();
                rust_validate_value(output, validation, nested, "value", &path, "            ");
                output.push_str("        }\n");
            } else {
                let accessor = match resolved_type(model, &field.kind) {
                    FieldType::Timestamp | FieldType::Uuid => format!("&self.{key}"),
                    _ => format!("self.{key}"),
                };
                rust_validate_value(output, validation, nested, &accessor, &path, "        ");
            }
        }
    }
    for pair in &entity.pairs {
        writeln!(output, "        if self.{}.is_some() != self.{}.is_some() {{\n            return Err({:?}.into());\n        }}", rust_field(&pair.left), rust_field(&pair.right), format!("{}: expected {} and {} together", entity.name, pair.left, pair.right)).unwrap();
    }
    output.push_str("        Ok(())\n    }\n}\n\n");
}

fn rust_validate_value(
    output: &mut String,
    validation: Option<(&str, &str)>,
    nested: bool,
    accessor: &str,
    path: &str,
    indent: &str,
) {
    if let Some((expression, expected)) = validation {
        let expression = expression.replace("VALUE", accessor);
        writeln!(output, "{indent}if {expression} {{\n{indent}    return Err(\"{path}: expected {expected}\".into());\n{indent}}}").unwrap();
    }
    if nested {
        writeln!(output, "{indent}{accessor}.validate()?;").unwrap();
    }
}

const RUST_PRESENT: &str = r#"fn ontology_present<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    T::deserialize(deserializer).map(Some)
}

"#;

const RUST_DISTINCT: &str = r#"fn ontology_distinct<T: PartialEq>(values: &[T]) -> bool {
    values.iter().enumerate().all(|(index, value)| !values[..index].contains(value))
}

"#;

const RUST_INTEGER: &str = r#"#[derive(Deserialize)]
#[serde(try_from = "f64")]
struct OntologyInteger(i32);

impl TryFrom<f64> for OntologyInteger {
    type Error = &'static str;

    fn try_from(number: f64) -> Result<Self, Self::Error> {
        if number.fract() == 0.0 && number >= f64::from(i32::MIN) && number <= f64::from(i32::MAX) {
            return Ok(Self(number as i32));
        }
        Err("expected a signed 32-bit integer")
    }
}

"#;

const RUST_TIMESTAMP: &str = r#"fn ontology_timestamp(value: &str) -> bool {
    let bytes = value.as_bytes();
    if bytes.len() < 20 || bytes.len() > 32 || bytes[4] != b'-' || bytes[7] != b'-' ||
        bytes[10] != b'T' || bytes[13] != b':' || bytes[16] != b':' {
        return false;
    }
    let number = |start: usize, end: usize| -> Option<u16> {
        bytes.get(start..end)?.iter().try_fold(0, |number, digit| {
            digit.is_ascii_digit().then(|| number * 10 + (digit - b'0') as u16)
        })
    };
    let (Some(year), Some(month), Some(day), Some(hour), Some(minute), Some(second)) =
        (number(0, 4), number(5, 7), number(8, 10), number(11, 13), number(14, 16), number(17, 19)) else {
        return false;
    };
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let days = [31, if leap { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if year == 0 || month == 0 || month > 12 || day == 0 || day > days[(month - 1) as usize] ||
        hour > 23 || minute > 59 || second > 59 {
        return false;
    }
    let mut zone = 19;
    if bytes[zone] == b'.' {
        zone += 1;
        let digits = bytes[zone..].iter().take_while(|byte| byte.is_ascii_digit()).count();
        if !(1..=6).contains(&digits) {
            return false;
        }
        zone += digits;
    }
    match bytes.get(zone..) {
        Some([b'Z']) => true,
        Some([b'+' | b'-', _, _, b':', _, _]) => {
            match (number(zone + 1, zone + 3), number(zone + 4, zone + 6)) {
                (Some(hour), Some(minute)) => hour < 14 && minute <= 59 || hour == 14 && minute == 0,
                _ => false,
            }
        }
        _ => false,
    }
}

"#;

const RUST_UUID: &str = r#"fn ontology_uuid(value: &str) -> bool {
    value.len() == 36 && value.bytes().enumerate().all(|(index, byte)| {
        if matches!(index, 8 | 13 | 18 | 23) { byte == b'-' }
        else { byte.is_ascii_digit() || matches!(byte, b'a'..=b'f') }
    })
}

"#;

fn sql_type(model: &Model, kind: &FieldType) -> &'static str {
    match resolved_type(model, kind) {
        FieldType::String | FieldType::Enum(_) => "text",
        FieldType::Boolean => "boolean",
        FieldType::Int32 => "integer",
        FieldType::Double => "double precision",
        FieldType::Timestamp => "timestamp with time zone",
        FieldType::Uuid => "uuid",
        FieldType::Value(_) => "jsonb",
        FieldType::Reference(_) => unreachable!("references have scalar keys"),
    }
}

fn sql_field_type(model: &Model, field: &Field) -> String {
    let scalar = sql_type(model, &field.kind);
    if field.repeated {
        format!("{scalar}[]")
    } else {
        scalar.into()
    }
}

fn sql_id(value: &str) -> String {
    format!("\"{}\"", value.replace('"', "\"\""))
}

fn sql_literal(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

fn sql_table(entity: &Entity) -> Option<String> {
    let schema = entity.schema.as_ref()?;
    let table = entity.table.as_ref()?;
    Some(format!("{}.{}", sql_id(schema), sql_id(table)))
}

fn postgres_reference(entity: &Entity) -> (&str, &str, &str) {
    (
        entity
            .schema
            .as_deref()
            .expect("mapped references have mapped schemas"),
        entity
            .table
            .as_deref()
            .expect("mapped references have mapped tables"),
        primary_key(entity)
            .and_then(|field| field.column.as_deref())
            .expect("mapped references have mapped keys"),
    )
}

fn postgres(model: &Model) -> String {
    let mut output = String::from(
        "-- Generated by ogentic-ontology. Review this target schema when preparing migrations.\n",
    );
    let mut references = Vec::new();
    for entity in model.entities.values() {
        let Some(table) = sql_table(entity) else {
            continue;
        };
        let mut definitions = Vec::new();
        for field in &entity.fields {
            let Some(column) = &field.column else {
                continue;
            };
            let column = sql_id(column);
            let data_type = sql_field_type(model, field);
            let mut definition = format!("{column} {data_type}");
            if !optional(field) {
                definition.push_str(" NOT NULL");
            }
            if field.primary_key {
                definition.push_str(" PRIMARY KEY");
            }
            if field.repeated {
                if field.required {
                    write!(definition, " CHECK (cardinality({column}) > 0)").unwrap();
                } else {
                    definition.push_str(" DEFAULT '{}'");
                }
                write!(
                    definition,
                    " CHECK (array_position({column}, NULL) IS NULL)"
                )
                .unwrap();
            }
            if nonblank(model, field) && !field.repeated {
                write!(definition, " CHECK ({column} ~ '[^[:space:]]')").unwrap();
            }
            if matches!(resolved_type(model, &field.kind), FieldType::Double) && !field.repeated {
                write!(definition, " CHECK ({column} > '-Infinity'::double precision AND {column} < 'Infinity'::double precision)").unwrap();
            }
            if let FieldType::Enum(iri) = &field.kind {
                let values = model.enums[iri]
                    .values
                    .iter()
                    .map(|value| sql_literal(&value.name))
                    .collect::<Vec<_>>()
                    .join(", ");
                if field.repeated {
                    write!(definition, " CHECK ({column} <@ ARRAY[{values}]::text[])").unwrap();
                } else {
                    write!(definition, " CHECK ({column} IN ({values}))").unwrap();
                }
            }
            if let FieldType::Reference(iri) = &field.kind {
                let (schema, target_table, target_key) = postgres_reference(&model.entities[iri]);
                references.push(format!(
                    "ALTER TABLE {table} ADD FOREIGN KEY ({column}) REFERENCES {}.{} ({});",
                    sql_id(schema),
                    sql_id(target_table),
                    sql_id(target_key)
                ));
            }
            definitions.push(definition);
        }
        for pair in &entity.pairs {
            let column = |name: &str| {
                entity
                    .fields
                    .iter()
                    .find(|field| field.name == name)
                    .and_then(|field| field.column.as_ref())
                    .map(|column| sql_id(column))
            };
            if let (Some(left), Some(right)) = (column(&pair.left), column(&pair.right)) {
                definitions.push(format!("CHECK (({left} IS NULL) = ({right} IS NULL))"));
            }
        }
        writeln!(
            output,
            "\nCREATE TABLE {table} (\n  {}\n);",
            definitions.join(",\n  ")
        )
        .unwrap();
    }
    if !references.is_empty() {
        writeln!(output, "\n{}", references.join("\n")).unwrap();
    }
    output
}

const TS_UUID: &str = r#"function ontologyUuid(value: unknown, path: string): string {
  const content = ontologyString(value, path);
  if (content.length !== 36 || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(content)) {
    return ontologyInvalid(path, "a lowercase UUID");
  }
  return content;
}

"#;

const TS_SET: &str = r#"function ontologySet<T>(input: unknown, path: string, decode: (value: unknown, path: string) => T, nonempty: boolean): T[] {
  if (!Array.isArray(input) || (nonempty && input.length === 0)) {
    return ontologyInvalid(path, nonempty ? "a nonempty array" : "an array");
  }
  const seen = new Set<string>();
  return Array.from(input, (item, index) => {
    const value = decode(item, `${path}[${index}]`);
    const key = JSON.stringify(value);
    if (seen.has(key)) return ontologyInvalid(path, "distinct values");
    seen.add(key);
    return value;
  });
}

"#;
