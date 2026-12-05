#[allow(dead_code)]
mod generated {
    include!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../projects/ogentic-homepage/generated/types.rs"
    ));
}

const _: () = match generated::HOMEPAGE_CONTENT_COMPATIBILITY_VERSION.as_bytes() {
    b"b6a8330d8473cb31f3686e4e36c983ef09e4ba3d97b623a4a64ac3b353c888a5" => (),
    _ => panic!("review the Rust HomepageContent consumer for this ontology revision"),
};

pub use generated::HomepageContent;

pub fn read_homepage_title(json: &str) -> Result<String, serde_json::Error> {
    let homepage = serde_json::from_str::<HomepageContent>(json)?;
    Ok(homepage.headline)
}

#[cfg(test)]
#[allow(dead_code)]
mod wire {
    include!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../projects/ogentic-homepage/generated/wire/rust/mod.rs"
    ));
}

#[cfg(test)]
mod tests {
    use prost::Message;

    use super::{
        generated::PublishedPage, read_homepage_title, wire::ogentic::homepage::v1::HomepageContent,
    };

    #[test]
    fn protobuf_wire_preserves_explicit_scalar_presence() {
        let homepage = HomepageContent {
            page_key: Some("home".to_owned()),
            cta_label: Some(String::new()),
            ..HomepageContent::default()
        };
        let wire = homepage.encode_to_vec();
        assert_eq!(wire, b"\x0a\x04home\x2a\x00");
        assert_eq!(HomepageContent::decode(wire.as_slice()).unwrap(), homepage);
    }

    #[test]
    fn codec_agrees_with_verified_homepage_fixtures() {
        let fixtures: serde_json::Value = serde_json::from_str(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../projects/ogentic-homepage/schema/fixtures.json"
        )))
        .unwrap();

        for case in fixtures["cases"].as_array().unwrap() {
            let conforms = case["conforms"].as_bool().unwrap_or(true);
            for instance in case["instances"].as_array().unwrap() {
                let fields = &instance["fields"];
                let input = fields.to_string();
                let result = match instance["entity"].as_str().unwrap() {
                    "https://ogentic.com/ontology/homepage/HomepageContent" => {
                        read_homepage_title(&input).map(|headline| {
                            assert_eq!(Some(headline.as_str()), fields["headline"].as_str());
                        })
                    }
                    "https://ogentic.com/ontology/homepage/PublishedPage" => {
                        serde_json::from_str::<PublishedPage>(&input).map(|page| {
                            assert_eq!(Some(page.name.as_str()), fields["name"].as_str());
                            assert_eq!(
                                page.testimonials.len(),
                                fields["testimonials"].as_array().unwrap().len()
                            );
                        })
                    }
                    entity => panic!("unrecognized homepage fixture entity {entity}"),
                };
                assert_eq!(result.is_ok(), conforms, "{}: {result:?}", case["name"]);
            }
        }
    }
}
