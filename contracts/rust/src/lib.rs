use prost::Message;
use prost_protovalidate::{Validator, normalize_edition_descriptor_set};
use prost_reflect::{DescriptorPool, DynamicMessage};
use std::{error::Error, sync::OnceLock};

include!(concat!(env!("OUT_DIR"), "/ogentic.harness.v1.rs"));

static DESCRIPTORS: OnceLock<DescriptorPool> = OnceLock::new();
static VALIDATOR: OnceLock<Validator> = OnceLock::new();

fn validate_wire(name: &str, bytes: &[u8]) -> Result<(), Box<dyn Error + Send + Sync>> {
    let pool = DESCRIPTORS.get_or_init(|| {
        let descriptors = normalize_edition_descriptor_set(include_bytes!("../graph.binpb"));
        DescriptorPool::decode(descriptors.as_slice()).expect("valid harness descriptors")
    });
    let descriptor = pool
        .get_message_by_name(name)
        .expect("known harness message");
    let message = DynamicMessage::decode(descriptor, bytes)?;
    VALIDATOR.get_or_init(Validator::new).validate(&message)?;
    Ok(())
}

/// Decode a project graph and enforce its Protobuf field rules.
pub fn decode_project_graph(bytes: &[u8]) -> Result<ProjectGraph, Box<dyn Error + Send + Sync>> {
    validate_wire("ogentic.harness.v1.ProjectGraph", bytes)?;
    Ok(ProjectGraph::decode(bytes)?)
}

/// Decode a transfer and enforce its Protobuf field rules before routing it.
pub fn decode_data_transfer(bytes: &[u8]) -> Result<DataTransfer, Box<dyn Error + Send + Sync>> {
    validate_wire("ogentic.harness.v1.DataTransfer", bytes)?;
    Ok(DataTransfer::decode(bytes)?)
}

/// Decode a field-validated transfer for an already verified graph revision.
pub fn decode_scoped_data_transfer(
    bytes: &[u8],
    project_id: &str,
    graph_revision_id: &str,
    environment_id: &str,
) -> Result<DataTransfer, Box<dyn Error + Send + Sync>> {
    let transfer = decode_data_transfer(bytes)?;
    if transfer.project_id != project_id {
        return Err("transfer belongs to a different project".into());
    }
    if graph_revision_id.is_empty()
        || transfer.graph_revision_id.as_deref() != Some(graph_revision_id)
    {
        return Err("transfer belongs to a different graph revision".into());
    }
    if environment_id.is_empty() || transfer.environment_id.as_deref() != Some(environment_id) {
        return Err("transfer belongs to a different deployment environment".into());
    }
    Ok(transfer)
}
