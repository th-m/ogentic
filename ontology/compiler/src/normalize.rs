use std::collections::{BTreeMap, BTreeSet};

use oxigraph::model::NamedNode;
use prost_reflect::{
    DescriptorPool, DynamicMessage, FieldDescriptor, Kind, MessageDescriptor, Syntax, Value,
};

use crate::{Diagnostic, OntologyInput, Reservations, TagRange, descriptor as proto, model::*};

pub struct Schema {
    pub model: Model,
    pub imports: BTreeMap<String, String>,
    pub entity_reservations: BTreeMap<String, Reservations>,
    pub enum_reservations: BTreeMap<String, Reservations>,
}

pub fn normalize(
    pool: &DescriptorPool,
    input: &OntologyInput,
    imports: &BTreeMap<String, String>,
) -> Result<Schema, Vec<Diagnostic>> {
    let mut diagnostics = Vec::new();
    let mut ontology_iri = None;
    let mut message_options = BTreeMap::new();
    let mut enum_ids = BTreeMap::new();
    let mut entity_reservations = BTreeMap::new();
    let mut enum_reservations = BTreeMap::new();
    let mut enums = BTreeMap::new();
    let mut names = BTreeSet::new();
    let mut iris = BTreeSet::new();

    for file in pool
        .files()
        .filter(|file| input.files.contains_key(file.name()))
    {
        let source = proto::location(&file, &[]);
        let pinned = imports.contains_key(file.name());
        if file.syntax() != Syntax::Proto3 || file.package_name().is_empty() {
            error(
                &mut diagnostics,
                "PROTOBUF_PROFILE",
                "Ontology sources require proto3 and a package",
                &source,
            );
        }
        for dependency in file.dependencies() {
            if dependency.name() != proto::PROFILE_PATH
                && !input.files.contains_key(dependency.name())
            {
                error(
                    &mut diagnostics,
                    "IMPORT_PROFILE",
                    format!(
                        "Import {} is outside the project sources and ontology profile",
                        dependency.name()
                    ),
                    &source,
                );
            }
            if pinned
                && dependency.name() != proto::PROFILE_PATH
                && !imports.contains_key(dependency.name())
            {
                error(
                    &mut diagnostics,
                    "IMPORT_UNPINNED",
                    format!(
                        "Vendored import {} depends on unpinned source {}",
                        file.name(),
                        dependency.name()
                    ),
                    &source,
                );
            }
        }
        if file.services().next().is_some() || file.extensions().next().is_some() {
            error(
                &mut diagnostics,
                "PROTOBUF_PROFILE",
                "Services and custom extension definitions are outside the ontology profile",
                &source,
            );
        }
        if let Some(options) = proto::option(pool, &file.options(), "ontology") {
            match iri(&options, "iri") {
                Some(_) if pinned => {}
                Some(iri) if ontology_iri.as_ref().is_none_or(|current| *current == iri) => {
                    ontology_iri = Some(iri)
                }
                Some(_) => error(
                    &mut diagnostics,
                    "ONTOLOGY_IRI",
                    "All ontology files must use the same ontology IRI",
                    &source,
                ),
                None => error(
                    &mut diagnostics,
                    "ONTOLOGY_IRI",
                    "Ontology option requires an absolute IRI",
                    &source,
                ),
            }
        }

        for enumeration in file.enums() {
            let source = proto::location(&file, enumeration.path());
            let Some(options) = proto::option(pool, &enumeration.options(), "enumeration") else {
                error(
                    &mut diagnostics,
                    "ENUM_OPTION",
                    "Every ontology enum requires an enumeration annotation",
                    &source,
                );
                continue;
            };
            let Some(id) = iri(&options, "iri") else {
                error(
                    &mut diagnostics,
                    "ENUM_IRI",
                    "An enum requires an absolute IRI",
                    &source,
                );
                continue;
            };
            declare(
                enumeration.name(),
                &id,
                &mut names,
                &mut iris,
                &mut diagnostics,
                &source,
            );
            let mut values = Vec::new();
            let mut numbers = BTreeSet::new();
            for value in enumeration.values() {
                let source = proto::location(&file, value.path());
                if !upper_snake_name(value.name()) {
                    error(
                        &mut diagnostics,
                        "ENUM_VALUE_NAME",
                        "Enum members use UPPER_SNAKE_CASE",
                        &source,
                    );
                }
                if !numbers.insert(value.number()) {
                    error(
                        &mut diagnostics,
                        "ENUM_ALIAS",
                        "Ontology enum wire numbers must be unique",
                        &source,
                    );
                }
                if value.number() == 0 {
                    if !value.name().ends_with("_UNSPECIFIED") {
                        error(
                            &mut diagnostics,
                            "ENUM_ZERO",
                            "The zero enum member must be an _UNSPECIFIED sentinel",
                            &source,
                        );
                    }
                    continue;
                }
                let id = proto::option(pool, &value.options(), "enum_value")
                    .and_then(|option| iri(&option, "iri"));
                let Some(id) = id else {
                    error(
                        &mut diagnostics,
                        "ENUM_VALUE_IRI",
                        "Every nonzero enum member requires an absolute IRI",
                        &source,
                    );
                    continue;
                };
                if !iris.insert(id.clone()) {
                    error(
                        &mut diagnostics,
                        "IRI_CONFLICT",
                        format!("Duplicate declaration IRI {id}"),
                        &source,
                    );
                }
                values.push(EnumValue {
                    iri: id,
                    name: value.name().to_owned(),
                    number: value.number(),
                });
            }
            if values.is_empty() {
                error(
                    &mut diagnostics,
                    "ENUM_EMPTY",
                    "An ontology enum requires at least one nonzero domain value",
                    &source,
                );
            }
            values.sort_by_key(|value| value.number);
            enum_ids.insert(enumeration.full_name().to_owned(), id.clone());
            let descriptor = enumeration.enum_descriptor_proto();
            enum_reservations.insert(
                id.clone(),
                Reservations {
                    names: descriptor.reserved_name.iter().cloned().collect(),
                    tags: descriptor
                        .reserved_range
                        .iter()
                        .map(|range| TagRange {
                            start: range.start(),
                            end: range.end(),
                        })
                        .collect(),
                },
            );
            enums.insert(
                id.clone(),
                Enumeration {
                    iri: id,
                    name: enumeration.name().to_owned(),
                    values,
                },
            );
        }

        for message in file.messages() {
            let source = proto::location(&file, message.path());
            let Some(options) = proto::option(pool, &message.options(), "entity") else {
                error(
                    &mut diagnostics,
                    "ENTITY_OPTION",
                    "Every ontology message requires an entity annotation",
                    &source,
                );
                continue;
            };
            let Some(id) = iri(&options, "iri") else {
                error(
                    &mut diagnostics,
                    "ENTITY_IRI",
                    "An ontology message requires an absolute IRI",
                    &source,
                );
                continue;
            };
            declare(
                message.name(),
                &id,
                &mut names,
                &mut iris,
                &mut diagnostics,
                &source,
            );
            let kind = match proto::enum_number(&options, "kind") {
                1 => EntityKind::Entity,
                2 => EntityKind::Value,
                3 => EntityKind::Interface,
                4 => EntityKind::Association,
                _ => {
                    error(
                        &mut diagnostics,
                        "ENTITY_KIND",
                        "Use ENTITY, VALUE, INTERFACE, or ASSOCIATION",
                        &source,
                    );
                    continue;
                }
            };
            let descriptor = message.descriptor_proto();
            entity_reservations.insert(
                id.clone(),
                Reservations {
                    names: descriptor.reserved_name.iter().cloned().collect(),
                    tags: descriptor
                        .reserved_range
                        .iter()
                        .map(|range| TagRange {
                            start: range.start(),
                            end: range.end() - 1,
                        })
                        .collect(),
                },
            );
            message_options.insert(message.full_name().to_owned(), (message, id, kind, options));
        }
    }

    let Some(ontology_iri) = ontology_iri else {
        diagnostics.push(Diagnostic::error(
            "ONTOLOGY_IRI",
            "Declare the ontology IRI with the file ontology option",
            None,
        ));
        return Err(diagnostics);
    };
    if message_options.is_empty() {
        diagnostics.push(Diagnostic::error(
            "ENTITY_REQUIRED",
            "Declare at least one ontology message",
            None,
        ));
    }
    if iris.contains(&ontology_iri) {
        diagnostics.push(Diagnostic::error(
            "IRI_CONFLICT",
            "The ontology IRI must differ from its declarations",
            None,
        ));
    }
    if message_options.len() + enums.len() > 256 {
        diagnostics.push(Diagnostic::error(
            "ENTITY_LIMIT",
            "An ontology accepts up to 256 message and enum declarations",
            None,
        ));
    }
    if !diagnostics.is_empty() {
        return Err(diagnostics);
    }

    let mut entities = BTreeMap::new();
    for (message, id, kind, options) in message_options.values() {
        let source = proto::location(&message.parent_file(), message.path());
        let fields = normalize_fields(pool, message, &message_options, &enum_ids, &mut diagnostics);
        let mut implements = proto::list(options, "implements", value_string);
        implements.sort();
        if implements.windows(2).any(|pair| pair[0] == pair[1]) {
            error(
                &mut diagnostics,
                "INTERFACE_DUPLICATE",
                "An interface may be implemented once",
                &source,
            );
        }
        let mut pairs = proto::list(options, "paired_fields", |value| match value {
            Value::Message(pair) => Some(FieldPair {
                left: proto::string(&pair, "left").unwrap_or_default(),
                right: proto::string(&pair, "right").unwrap_or_default(),
            }),
            _ => None,
        });
        for pair in &mut pairs {
            if pair.right < pair.left {
                std::mem::swap(&mut pair.left, &mut pair.right);
            }
        }
        pairs.sort();
        if pairs.windows(2).any(|pair| pair[0] == pair[1]) {
            error(
                &mut diagnostics,
                "PAIRED_FIELDS",
                "A paired field constraint must be unique",
                &source,
            );
        }

        entities.insert(
            id.clone(),
            Entity {
                iri: id.clone(),
                name: message.name().to_owned(),
                kind: *kind,
                fields,
                implements,
                description: proto::string(options, "description").unwrap_or_default(),
                metadata: metadata(options, &source, &mut diagnostics),
                schema: proto::string(options, "schema"),
                table: proto::string(options, "table"),
                pairs,
                source,
            },
        );
    }

    let generated_aliases: BTreeSet<_> = entities
        .values()
        .map(|entity| format!("{}CompatibilityVersion", entity.name))
        .collect();
    let mut constant_names = BTreeSet::new();
    for entity in entities.values() {
        if !constant_names.insert(crate::generate::constant_name(&entity.name)) {
            error(
                &mut diagnostics,
                "DECLARATION_NAME",
                "Entity name collides with another generated compatibility version constant",
                &entity.source,
            );
        }
    }
    for (message, _, _, _) in message_options.values() {
        if generated_aliases.contains(message.name()) {
            error(
                &mut diagnostics,
                "DECLARATION_NAME",
                "Entity name collides with a generated compatibility version type",
                &proto::location(&message.parent_file(), message.path()),
            );
        }
    }
    for enumeration in enums.values() {
        if generated_aliases.contains(&enumeration.name) {
            diagnostics.push(Diagnostic::error(
                "DECLARATION_NAME",
                "Enum name collides with a generated compatibility version type",
                None,
            ));
        }
    }

    let reference_wire_types: BTreeMap<_, _> = message_options
        .values()
        .flat_map(|(message, id, _, _)| {
            message.fields().map(|field| {
                let integer = matches!(field.kind(), Kind::Int32);
                ((id.as_str(), field.number()), integer)
            })
        })
        .collect();
    let model = Model {
        ontology_iri,
        entities,
        enums,
    };
    validate_model(&model, &iris, &reference_wire_types, &mut diagnostics);
    if diagnostics.is_empty() {
        Ok(Schema {
            model,
            imports: imports.clone(),
            entity_reservations,
            enum_reservations,
        })
    } else {
        Err(diagnostics)
    }
}

fn normalize_fields(
    pool: &DescriptorPool,
    message: &MessageDescriptor,
    messages: &BTreeMap<String, (MessageDescriptor, String, EntityKind, DynamicMessage)>,
    enum_ids: &BTreeMap<String, String>,
    diagnostics: &mut Vec<Diagnostic>,
) -> Vec<Field> {
    let file = message.parent_file();
    let source = proto::location(&file, message.path());
    if message.child_messages().any(|child| !child.is_map_entry())
        || message.child_enums().next().is_some()
    {
        error(
            diagnostics,
            "NESTED_DECLARATION",
            "Declare reusable messages and enums at file scope",
            &source,
        );
    }
    if message.fields().len() > 128 {
        error(
            diagnostics,
            "FIELD_LIMIT",
            "An ontology message accepts up to 128 fields",
            &source,
        );
    }

    let mut fields = Vec::new();
    let mut property_ids = BTreeSet::new();
    let mut json_names = BTreeSet::new();
    for field in message.fields() {
        let source = proto::location(&file, field.path());
        let Some(options) = proto::option(pool, &field.options(), "property") else {
            error(
                diagnostics,
                "PROPERTY_OPTION",
                "Every ontology field requires a property annotation",
                &source,
            );
            continue;
        };
        let Some(id) = iri(&options, "iri") else {
            error(
                diagnostics,
                "PROPERTY_IRI",
                "Every ontology field requires an absolute property IRI",
                &source,
            );
            continue;
        };
        if !property_ids.insert(id.clone()) {
            error(
                diagnostics,
                "PROPERTY_DUPLICATE",
                format!("Property {id} is already declared in this message"),
                &source,
            );
        }
        if field.is_map()
            || field.is_group()
            || (field.containing_oneof().is_some()
                && !field.field_descriptor_proto().proto3_optional())
        {
            error(
                diagnostics,
                "FIELD_PROFILE",
                "Maps, groups, and oneofs are outside the v1 ontology profile",
                &source,
            );
            continue;
        }
        if !field.is_list()
            && !matches!(field.kind(), Kind::Message(_))
            && !field.field_descriptor_proto().proto3_optional()
        {
            error(
                diagnostics,
                "FIELD_PRESENCE",
                "Singular scalars and enums must use proto3 optional for explicit presence",
                &source,
            );
        }
        if !snake_name(field.name()) || ["self", "super", "crate"].contains(&field.name()) {
            error(
                diagnostics,
                "FIELD_NAME",
                "Use a snake_case field name supported by Rust and TypeScript",
                &source,
            );
        }
        if !json_name(field.json_name()) || !json_names.insert(field.json_name().to_owned()) {
            error(
                diagnostics,
                "JSON_NAME",
                format!(
                    "JSON field name {} is invalid or duplicated",
                    field.json_name()
                ),
                &source,
            );
        }

        let Some(kind) = field_kind(&field, &options, messages, enum_ids) else {
            error(
                diagnostics,
                "FIELD_TYPE",
                "Use a profile scalar, an annotated enum/value message, or a scalar reference to a concrete entity IRI",
                &source,
            );
            continue;
        };
        let nonblank = proto::flag(&options, "nonblank");
        if nonblank && (kind != FieldType::String || field.is_list()) {
            error(
                diagnostics,
                "NONBLANK_TYPE",
                "Nonblank is supported for singular string fields",
                &source,
            );
        }
        fields.push(Field {
            iri: id,
            name: field.name().to_owned(),
            json_name: field.json_name().to_owned(),
            tag: field.number(),
            kind,
            repeated: field.is_list(),
            required: proto::flag(&options, "required"),
            nonblank,
            primary_key: proto::flag(&options, "primary_key"),
            column: proto::string(&options, "column"),
            inverse: optional_iri(&options, "inverse_of", diagnostics, &source),
            transitive: proto::flag(&options, "transitive"),
            sub_property_of: optional_iri(&options, "sub_property_of", diagnostics, &source),
            description: proto::string(&options, "description").unwrap_or_default(),
            metadata: metadata(&options, &source, diagnostics),
            source,
        });
    }
    fields.sort_by_key(|field| field.tag);
    fields
}

fn field_kind(
    field: &FieldDescriptor,
    options: &DynamicMessage,
    messages: &BTreeMap<String, (MessageDescriptor, String, EntityKind, DynamicMessage)>,
    enum_ids: &BTreeMap<String, String>,
) -> Option<FieldType> {
    let format = proto::enum_number(options, "format");
    if let Some(reference) = proto::string(options, "reference") {
        let concrete = messages.values().any(|(_, id, kind, _)| {
            reference == *id && matches!(kind, EntityKind::Entity | EntityKind::Association)
        });
        return (concrete && matches!(field.kind(), Kind::String | Kind::Int32) && format == 0)
            .then_some(FieldType::Reference(reference));
    }
    if format != 0 {
        return match (field.kind(), format) {
            (Kind::String, 1) => Some(FieldType::Timestamp),
            (Kind::String, 2) => Some(FieldType::Uuid),
            _ => None,
        };
    }
    match field.kind() {
        Kind::String => Some(FieldType::String),
        Kind::Bool => Some(FieldType::Boolean),
        Kind::Int32 => Some(FieldType::Int32),
        Kind::Double => Some(FieldType::Double),
        Kind::Enum(enumeration) => enum_ids
            .get(enumeration.full_name())
            .cloned()
            .map(FieldType::Enum),
        Kind::Message(message) => messages
            .get(message.full_name())
            .and_then(|(_, id, kind, _)| {
                (*kind == EntityKind::Value).then_some(FieldType::Value(id.clone()))
            }),
        _ => None,
    }
}

fn validate_model(
    model: &Model,
    iris: &BTreeSet<String>,
    reference_wire_types: &BTreeMap<(&str, u32), bool>,
    diagnostics: &mut Vec<Diagnostic>,
) {
    let mut properties = BTreeMap::new();
    let mut property_labels = BTreeMap::new();
    let mut tables = BTreeSet::new();
    for entity in model.entities.values() {
        validate_storage(entity, model, &mut tables, diagnostics);

        for interface in &entity.implements {
            let Some(interface) = model
                .entities
                .get(interface)
                .filter(|target| target.kind == EntityKind::Interface)
            else {
                error(
                    diagnostics,
                    "INTERFACE_REFERENCE",
                    format!("Unknown interface {interface}"),
                    &entity.source,
                );
                continue;
            };
            if entity.kind == EntityKind::Value {
                error(
                    diagnostics,
                    "INTERFACE_COMPOSITION",
                    "Value messages compose by embedding",
                    &entity.source,
                );
            }
            for required in &interface.fields {
                if !entity
                    .fields
                    .iter()
                    .any(|field| field.iri == required.iri && shape_matches(field, required))
                {
                    error(
                        diagnostics,
                        "INTERFACE_FIELD",
                        format!(
                            "{} must declare a field matching interface property {}",
                            entity.name, required.iri
                        ),
                        &entity.source,
                    );
                }
            }
        }

        for pair in &entity.pairs {
            let valid = |name: &str| {
                entity
                    .fields
                    .iter()
                    .any(|field| field.name == name && !field.required && !field.repeated)
            };
            if pair.left == pair.right || !valid(&pair.left) || !valid(&pair.right) {
                error(
                    diagnostics,
                    "PAIRED_FIELDS",
                    "Paired fields must name two distinct optional singular fields",
                    &entity.source,
                );
            }
        }

        if entity.kind == EntityKind::Association {
            let endpoints = entity
                .fields
                .iter()
                .filter(|field| {
                    matches!(field.kind, FieldType::Reference(_))
                        && field.required
                        && !field.repeated
                })
                .count();
            if endpoints != 2 {
                error(
                    diagnostics,
                    "ASSOCIATION_ENDPOINTS",
                    "An association needs exactly two required singular references as endpoints",
                    &entity.source,
                );
            }
        }

        for field in &entity.fields {
            if let Some(label) = &field.metadata.label
                && let Some(previous) = property_labels.insert(field.iri.as_str(), label)
                && previous != label
            {
                error(
                    diagnostics,
                    "PROPERTY_LABEL_CONFLICT",
                    format!("Property {} has more than one preferred label", field.iri),
                    &field.source,
                );
            }
            if let FieldType::Reference(target) = &field.kind {
                let target_integer = model.entities[target]
                    .fields
                    .iter()
                    .any(|field| field.primary_key && field.kind == FieldType::Int32);
                if reference_wire_types[&(entity.iri.as_str(), field.tag)] != target_integer {
                    let expected = if target_integer { "int32" } else { "string" };
                    error(
                        diagnostics,
                        "REFERENCE_WIRE_TYPE",
                        format!(
                            "References to {target} must use {expected} to match the identity type"
                        ),
                        &field.source,
                    );
                }
            }
            if iris.contains(&field.iri) || field.iri == model.ontology_iri {
                error(
                    diagnostics,
                    "IRI_CONFLICT",
                    format!(
                        "Property IRI {} is already a class, enum or ontology IRI",
                        field.iri
                    ),
                    &field.source,
                );
            }
            if let Some((_, prior_field)) = properties.insert(field.iri.as_str(), (entity, field)) {
                if field.kind != prior_field.kind
                    || field.inverse != prior_field.inverse
                    || field.transitive != prior_field.transitive
                    || field.sub_property_of != prior_field.sub_property_of
                {
                    error(
                        diagnostics,
                        "PROPERTY_CONFLICT",
                        format!("Property {} has conflicting definitions", field.iri),
                        &field.source,
                    );
                }
            }
        }
    }

    for entity in model.entities.values() {
        if has_composition_cycle(model, &entity.iri) {
            error(
                diagnostics,
                "COMPOSITION_CYCLE",
                format!(
                    "Recursive value or interface composition through {}",
                    entity.name
                ),
                &entity.source,
            );
        }
        for field in &entity.fields {
            if field.transitive
                && !matches!(&field.kind, FieldType::Reference(target) if *target == entity.iri)
            {
                error(
                    diagnostics,
                    "TRANSITIVE_ENDPOINT",
                    "Transitive properties require a self-typed relationship",
                    &field.source,
                );
            }
            if let Some(inverse) = &field.inverse {
                let valid = matches!(&field.kind, FieldType::Reference(target) if properties.get(inverse.as_str()).is_some_and(|(owner, other)| {
                    owner.iri == *target && matches!(&other.kind, FieldType::Reference(other_target) if *other_target == entity.iri)
                        && other.inverse.as_ref().is_none_or(|inverse| *inverse == field.iri)
                }));
                if !valid {
                    error(
                        diagnostics,
                        "INVERSE_ENDPOINT",
                        format!(
                            "Inverse property {inverse} must reference the original entity from the opposite endpoint"
                        ),
                        &field.source,
                    );
                }
            }
            if let Some(parent) = &field.sub_property_of {
                let valid = parent != &field.iri
                    && properties
                        .get(parent.as_str())
                        .is_some_and(|(_, other)| other.kind == field.kind);
                if !valid {
                    error(
                        diagnostics,
                        "SUBPROPERTY_TYPE",
                        format!("Superproperty {parent} must exist with the same value type"),
                        &field.source,
                    );
                }
            }
        }
    }
}

fn validate_storage<'a>(
    entity: &'a Entity,
    model: &Model,
    tables: &mut BTreeSet<(&'a str, &'a str)>,
    diagnostics: &mut Vec<Diagnostic>,
) {
    let mapped = match (&entity.schema, &entity.table) {
        (None, None) => false,
        (Some(schema), Some(table))
            if sql_name(schema)
                && sql_name(table)
                && matches!(entity.kind, EntityKind::Entity | EntityKind::Association) =>
        {
            if !tables.insert((schema, table)) {
                error(
                    diagnostics,
                    "TABLE_DUPLICATE",
                    format!("Multiple entities map to {schema}.{table}"),
                    &entity.source,
                );
            }
            true
        }
        _ => {
            error(
                diagnostics,
                "TABLE_MAPPING",
                "Managed entities and associations require both valid SQL schema and table identifiers",
                &entity.source,
            );
            false
        }
    };
    let keys: Vec<_> = entity
        .fields
        .iter()
        .filter(|field| field.primary_key)
        .collect();
    if (mapped && keys.len() != 1) || keys.len() > 1 {
        error(
            diagnostics,
            "PRIMARY_KEY",
            "A mapped entity needs exactly one primary key",
            &entity.source,
        );
    }
    let mut columns = BTreeSet::new();
    for field in &entity.fields {
        if field.primary_key
            && (!field.required
                || field.repeated
                || !matches!(
                    field.kind,
                    FieldType::String | FieldType::Uuid | FieldType::Int32
                )
                || mapped && field.column.is_none())
        {
            error(
                diagnostics,
                "PRIMARY_KEY",
                "Primary keys need a required singular string, UUID, or int32 field and a column when mapped",
                &field.source,
            );
        }
        let Some(column) = &field.column else {
            continue;
        };
        if !mapped || !sql_name(column) || !columns.insert(column) {
            error(
                diagnostics,
                "COLUMN_MAPPING",
                format!("Column {column} must be unique and belong to a valid mapped table"),
                &field.source,
            );
        }
        if let FieldType::Reference(target) = &field.kind {
            let valid_target = model.entities.get(target).is_some_and(|entity| {
                entity.table.is_some()
                    && entity
                        .fields
                        .iter()
                        .any(|field| field.primary_key && field.column.is_some())
            });
            if field.repeated || !valid_target {
                error(
                    diagnostics,
                    "FOREIGN_KEY",
                    "Mapped references must be singular and target a mapped primary key",
                    &field.source,
                );
            }
        }
    }
}

fn has_composition_cycle(model: &Model, root: &str) -> bool {
    let mut visited = BTreeSet::new();
    let mut active = BTreeSet::new();
    let mut pending = vec![(root, false)];
    while let Some((id, leaving)) = pending.pop() {
        if leaving {
            active.remove(id);
            continue;
        }
        if active.contains(id) {
            return true;
        }
        if !visited.insert(id) {
            continue;
        }
        let Some(entity) = model.entities.get(id) else {
            continue;
        };
        active.insert(id);
        pending.push((id, true));
        pending.extend(entity.implements.iter().map(|id| (id.as_str(), false)));
        pending.extend(entity.fields.iter().filter_map(|field| match &field.kind {
            FieldType::Value(id) => Some((id.as_str(), false)),
            _ => None,
        }));
    }
    false
}

fn shape_matches(left: &Field, right: &Field) -> bool {
    left.kind == right.kind
        && left.required == right.required
        && left.repeated == right.repeated
        && left.nonblank == right.nonblank
}

fn optional_iri(
    options: &DynamicMessage,
    name: &str,
    diagnostics: &mut Vec<Diagnostic>,
    source: &Source,
) -> Option<String> {
    let value = proto::string(options, name)?;
    if NamedNode::new(&value).is_err() {
        error(
            diagnostics,
            "PROPERTY_IRI",
            format!("{name} must be an absolute IRI"),
            source,
        );
    }
    Some(value)
}

fn iri(options: &DynamicMessage, name: &str) -> Option<String> {
    let value = proto::string(options, name)?;
    NamedNode::new(&value).ok()?;
    Some(value)
}

fn value_string(value: Value) -> Option<String> {
    match value {
        Value::String(value) => Some(value),
        _ => None,
    }
}

fn metadata(
    options: &DynamicMessage,
    source: &Source,
    diagnostics: &mut Vec<Diagnostic>,
) -> Metadata {
    let Some(Value::Message(options)) = options
        .get_field_by_name("metadata")
        .map(|value| value.into_owned())
    else {
        return Metadata::default();
    };
    let clean = |value: String| value.trim().to_owned();
    let label = proto::string(&options, "label")
        .map(clean)
        .filter(|name| !name.is_empty());
    let aliases: BTreeSet<_> = proto::list(&options, "aliases", value_string)
        .into_iter()
        .map(clean)
        .filter(|name| !name.is_empty() && label.as_ref() != Some(name))
        .collect();
    let provenance: BTreeSet<_> = proto::list(&options, "provenance", value_string)
        .into_iter()
        .collect();
    for iri in &provenance {
        if NamedNode::new(iri).is_err() {
            error(
                diagnostics,
                "PROVENANCE_IRI",
                format!("Provenance source {iri:?} must be an absolute IRI"),
                source,
            );
        }
    }
    Metadata {
        label,
        aliases: aliases.into_iter().collect(),
        provenance: provenance.into_iter().collect(),
    }
}

fn declare(
    name: &str,
    id: &str,
    names: &mut BTreeSet<String>,
    iris: &mut BTreeSet<String>,
    diagnostics: &mut Vec<Diagnostic>,
    source: &Source,
) {
    let reserved = [
        "CompatibilityVersion",
        "OntologyCompatibilityVersion",
        "OntologyInteger",
        "TryFrom",
        "String",
        "Option",
        "Vec",
        "Result",
        "Some",
        "None",
        "Deserialize",
        "Serialize",
        "Self",
        "Box",
        "Decoder",
        "JsonValue",
        "SerdeJson",
        "Object",
        "Number",
        "Boolean",
        "Record",
    ];
    if !name
        .bytes()
        .next()
        .is_some_and(|byte| byte.is_ascii_uppercase())
        || !name.bytes().all(|byte| byte.is_ascii_alphanumeric())
        || reserved.contains(&name)
        || !names.insert(name.to_owned())
    {
        error(
            diagnostics,
            "DECLARATION_NAME",
            format!(
                "Declaration name {name} must uniquely identify the type in Rust and TypeScript"
            ),
            source,
        );
    }
    if !iris.insert(id.to_owned()) {
        error(
            diagnostics,
            "IRI_CONFLICT",
            format!("Duplicate declaration IRI {id}"),
            source,
        );
    }
}

fn snake_name(name: &str) -> bool {
    name.bytes()
        .next()
        .is_some_and(|byte| byte.is_ascii_lowercase())
        && name
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'_')
        && !name.ends_with('_')
        && !name.contains("__")
}

fn sql_name(name: &str) -> bool {
    name.len() <= 63 && snake_name(name)
}

fn upper_snake_name(name: &str) -> bool {
    name.bytes()
        .next()
        .is_some_and(|byte| byte.is_ascii_uppercase())
        && name
            .bytes()
            .all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit() || byte == b'_')
        && !name.ends_with('_')
        && !name.contains("__")
}

fn json_name(name: &str) -> bool {
    name.bytes()
        .next()
        .is_some_and(|byte| byte.is_ascii_lowercase())
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
        && !["constructor", "prototype"].contains(&name)
}

fn error(
    diagnostics: &mut Vec<Diagnostic>,
    code: &str,
    message: impl Into<String>,
    source: &Source,
) {
    diagnostics.push(Diagnostic::error(code, message, Some(source)));
}
