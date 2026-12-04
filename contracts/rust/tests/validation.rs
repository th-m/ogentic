use ogentic_harness_contracts::{
    DataTransfer, Node, Project, ProjectGraph, decode_data_transfer, decode_project_graph, node,
};
use prost::Message;
use prost_types::{Value, value::Kind};

#[test]
fn decodes_graph_and_validates_layer_fields() {
    let mut graph = ProjectGraph {
        nodes: vec![Node {
            id: "example-project".into(),
            name: "Example project".into(),
            layer: Some(node::Layer::Project(Project {
                objective: "Build the application".into(),
                acceptance_criteria: vec!["The application returns a status".into()],
            })),
            ..Node::default()
        }],
        ..ProjectGraph::default()
    };
    assert_eq!(decode_project_graph(&graph.encode_to_vec()).unwrap(), graph);

    graph.nodes[0].name = " ".into();
    assert!(decode_project_graph(&graph.encode_to_vec()).is_err());
}

#[test]
fn validates_transfer_envelope() {
    let mut transfer = DataTransfer {
        relationship_id: "publish".into(),
        schema_id: "status-v1".into(),
        payload: Some(Value {
            kind: Some(Kind::StringValue("ready".into())),
        }),
        project_id: "example-project".into(),
    };
    assert_eq!(decode_data_transfer(&transfer.encode_to_vec()).unwrap(), transfer);

    transfer.payload = None;
    assert!(decode_data_transfer(&transfer.encode_to_vec()).is_err());
}
