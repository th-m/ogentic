use prost::Message;
use prost_types::FileDescriptorSet;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    println!("cargo:rerun-if-changed=graph.binpb");
    let descriptors = FileDescriptorSet::decode(include_bytes!("graph.binpb").as_slice())?;
    prost_build::Config::new().compile_fds(descriptors)?;
    Ok(())
}
