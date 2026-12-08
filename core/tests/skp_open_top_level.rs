//! Opening a SketchUp file as the model (File > Open) puts its top level at the top level; importing it into an open
//! model keeps it together in one group named after the file (#564).
use std::path::PathBuf;

fn corpus(name: &str) -> String {
    use base64::Engine as _;
    base64::engine::general_purpose::STANDARD.encode(std::fs::read(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/skp_corpus").join(name)).unwrap())
}

#[test]
fn opened_as_the_model_there_is_no_wrapper_group() {
    for file in ["v21-components.skp", "v20-model.skp", "v06-extruded-box.skp"] {
        let data = corpus(file);
        let mut wrapped = sketchcraft::Engine::new();
        let r = wrapped.exec_json(&serde_json::json!({"cmd": "import_skp", "data": data, "name": "wrap"}).to_string());
        assert_eq!(r["ok"], true, "{r}");
        let gid = r["group"].as_u64().expect("an import into a model reports its group") as u32;
        assert!(wrapped.model.groups.values().any(|g| g.name == "wrap"));

        let mut open = sketchcraft::Engine::new();
        let r = open.exec_json(&serde_json::json!({"cmd": "import_skp", "data": data, "name": "wrap", "top_level": true}).to_string());
        assert_eq!(r["ok"], true, "{r}");
        assert!(r["group"].is_null(), "{file}: {r}");
        assert!(!open.model.groups.values().any(|g| g.name == "wrap"), "{file}");
        assert_eq!(open.model.faces.len(), wrapped.model.faces.len(), "{file}: same geometry");
        assert_eq!(open.model.instances.len(), wrapped.model.instances.len(), "{file}");
        // nothing is left pointing at the wrapper
        assert!(open.model.faces.values().all(|f| f.group != Some(gid)) && open.model.groups.values().all(|g| g.parent != Some(gid)) && open.model.instances.values().all(|i| i.parent != Some(gid)), "{file}");
        // the top level has geometry or parts of its own, as in SketchUp
        assert!(open.model.faces.values().any(|f| f.group.is_none()) || open.model.instances.values().any(|i| i.parent.is_none()) || open.model.groups.values().any(|g| g.parent.is_none()), "{file}");
    }
}
