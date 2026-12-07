//! The Selection filters download: it installs from a zip of its folder in core/plugins, needs 0.3.17 and is not one
//! of the two plugins that come with the app; and `entities`, the read-only list it filters, says what is in the open
//! group and changes nothing.
use serde_json::{json, Value};
use sketchcraft::Engine;
use std::io::Write;

fn run(e: &mut Engine, v: Value) -> Value {
    e.exec_json(&v.to_string())
}

fn b64(bytes: &[u8]) -> String {
    use base64::Engine as _;
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

/// A zip of core/plugins/<folder>, the way the website makes it: every file at the top.
fn zip_of_folder(folder: &str) -> Vec<u8> {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("plugins").join(folder);
    let mut buf = std::io::Cursor::new(Vec::new());
    {
        let mut z = zip::ZipWriter::new(&mut buf);
        let opts = zip::write::SimpleFileOptions::default();
        for e in std::fs::read_dir(&dir).unwrap().flatten() {
            z.start_file(e.file_name().to_string_lossy(), opts).unwrap();
            z.write_all(&std::fs::read(e.path()).unwrap()).unwrap();
        }
        z.finish().unwrap();
    }
    buf.into_inner()
}

#[test]
fn selection_filters_installs_from_its_folder_and_is_a_download() {
    let home = std::env::temp_dir().join(format!("sc-plugin-filters-{}", std::process::id()));
    std::fs::remove_dir_all(&home).ok();
    std::fs::create_dir_all(&home).unwrap();
    std::env::set_var("SKETCHCRAFT_DOC", home.join("live.sketchcraft"));
    std::env::set_var("SKETCHCRAFT_APP_VERSION", "0.3.16");
    let mut e = Engine::new();
    let r = run(&mut e, json!({"cmd":"install_plugin","data": b64(&zip_of_folder("selection-filters"))}));
    assert_eq!(r["ok"], false);
    assert_eq!(r["error"], "Selection filters needs SketchCraft 0.3.17 or later (you have 0.3.16)");
    std::env::set_var("SKETCHCRAFT_APP_VERSION", "0.3.17");
    let r = run(&mut e, json!({"cmd":"install_plugin","data": b64(&zip_of_folder("selection-filters"))}));
    assert_eq!(r["ok"], true, "{r}");
    assert_eq!(r["id"], "selection-filters");
    let list = run(&mut e, json!({"cmd":"plugins"}));
    assert_eq!(list["problems"], json!([]), "{list}");
    let p = list["plugins"].as_array().unwrap().iter().find(|p| p["id"] == "selection-filters").expect("listed");
    assert_eq!(p["builtin"], false);
    let cmds: Vec<&str> = p["commands"].as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap()).collect();
    assert_eq!(
        cmds,
        vec![
            "keep-edges", "keep-faces", "keep-groups", "keep-components", "keep-tag", "keep-material", "same-component", "same-material", "invert",
            "select-connected", "select-by-size", "selection-filters-sample"
        ]
    );
    let built: Vec<&str> = list["plugins"].as_array().unwrap().iter().filter(|p| p["builtin"] == true).map(|p| p["id"].as_str().unwrap()).collect();
    assert_eq!(built, vec!["cutlist", "mapregion"]);
    for c in ["entities", "connected", "info", "tag", "paint", "place", "make_component"] {
        assert!(sketchcraft::policy::permits(&sketchcraft::policy::Caller::Plugin, c), "{c}");
    }
    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn entities_lists_what_is_in_the_open_group_and_changes_nothing() {
    let mut e = Engine::new();
    // loose: a 1 x 1 face painted, a 2 x 1 face unpainted, an edge 3 m long; a tagged group with a box; a component placed twice
    let big = run(&mut e, json!({"cmd":"rect","from":[0,0,0],"to":[2,1,0]}));
    let small = run(&mut e, json!({"cmd":"rect","from":[5,0,0],"to":[6,1,0]}));
    run(&mut e, json!({"cmd":"paint","ids":[small["face"]],"color":[0.8,0.1,0.1]}));
    run(&mut e, json!({"cmd":"line","points":[[0,5,0],[3,5,0]]}));
    let g = run(&mut e, json!({"cmd":"begin_group","name":"Shed"}));
    let f = run(&mut e, json!({"cmd":"rect","from":[10,0,0],"to":[11,1,0]}));
    run(&mut e, json!({"cmd":"pushpull","face":f["face"],"distance":1,"toward":[0,0,1]}));
    run(&mut e, json!({"cmd":"end_group"}));
    run(&mut e, json!({"cmd":"tag","ids":[g["group"]],"tag":"Walls"}));
    let p = run(&mut e, json!({"cmd":"begin_group","name":"Post"}));
    let pf = run(&mut e, json!({"cmd":"rect","from":[20,0,0],"to":[20.2,0.2,0]}));
    run(&mut e, json!({"cmd":"pushpull","face":pf["face"],"distance":1,"toward":[0,0,1]}));
    run(&mut e, json!({"cmd":"end_group"}));
    let c = run(&mut e, json!({"cmd":"make_component","ids":[p["group"]],"name":"Post"}));
    run(&mut e, json!({"cmd":"place","component":c["component"],"at":[22,0,0]}));

    let before = run(&mut e, json!({"cmd":"info"}));
    let r = run(&mut e, json!({"cmd":"entities"}));
    assert_eq!(r["ok"], true, "{r}");
    assert_eq!(r["context"], Value::Null);
    // the two loose faces; the group's and the component's faces are inside them
    let faces = r["faces"].as_array().unwrap();
    assert_eq!(faces.len(), 2, "{r}");
    let a = |id: &Value| faces.iter().find(|f| f["id"] == *id).unwrap();
    assert!((a(&big["face"])["area"].as_f64().unwrap() - 2.0).abs() < 1e-9);
    assert!((a(&small["face"])["area"].as_f64().unwrap() - 1.0).abs() < 1e-9);
    assert_eq!(a(&big["face"])["material"], Value::Null);
    assert!(a(&small["face"])["material"].is_string(), "{r}");
    // the loose edges: the 3 m line and the 8 edges of the two rects (4 each); none from inside groups
    let edges = r["edges"].as_array().unwrap();
    assert_eq!(edges.len(), 9, "{r}");
    assert!(edges.iter().any(|x| (x["length"].as_f64().unwrap() - 3.0).abs() < 1e-9));
    // the group (with its tag) and the placed component (its component, no tag)
    let groups = r["groups"].as_array().unwrap();
    assert_eq!(groups.len(), 1, "{r}");
    assert_eq!(groups[0]["name"], "Shed");
    assert_eq!(groups[0]["tag"], "Walls");
    let inst = r["instances"].as_array().unwrap();
    assert_eq!(inst.len(), 2, "the component's first placement and the second: {r}");
    assert_eq!(inst[0]["component"], inst[1]["component"]);
    assert_eq!(r["truncated"], json!([]));
    // asking for some kinds gives just those
    let only = run(&mut e, json!({"cmd":"entities","kinds":["edges"]}));
    assert!(only.get("faces").is_none() && only["edges"].as_array().unwrap().len() == 9, "{only}");
    let bad = run(&mut e, json!({"cmd":"entities","kinds":["points"]}));
    assert_eq!(bad["ok"], false);
    // reading changed nothing: the same model, and an undo still undoes the placement, not a phantom step
    assert_eq!(run(&mut e, json!({"cmd":"info"})), before);
    run(&mut e, json!({"cmd":"undo"}));
    assert_eq!(run(&mut e, json!({"cmd":"info"}))["instances"].as_array().unwrap().len(), 1);
    // inside a group it lists that group's own faces and edges
    run(&mut e, json!({"cmd":"edit","id":g["group"]}));
    let inside = run(&mut e, json!({"cmd":"entities","kinds":["faces","edges"]}));
    assert_eq!(inside["faces"].as_array().unwrap().len(), 6, "{inside}");
    assert_eq!(inside["edges"].as_array().unwrap().len(), 12, "{inside}");
    assert_eq!(inside["faces"][0]["tag"], "Walls");
    run(&mut e, json!({"cmd":"close"}));
}
