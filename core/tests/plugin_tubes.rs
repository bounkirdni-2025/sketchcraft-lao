//! The Edges to tubes download: it installs from a zip of its folder in core/plugins, needs 0.3.17, is not one of the
//! two plugins that come with the app, and builds its tubes with `polygons` in `exact` mode.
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
fn tubes_installs_from_its_folder_and_is_a_download() {
    let home = std::env::temp_dir().join(format!("sc-plugin-tubes-{}", std::process::id()));
    std::fs::remove_dir_all(&home).ok();
    std::fs::create_dir_all(&home).unwrap();
    std::env::set_var("SKETCHCRAFT_DOC", home.join("live.sketchcraft"));
    std::env::set_var("SKETCHCRAFT_APP_VERSION", "0.3.16");
    let mut e = Engine::new();
    let r = run(&mut e, json!({"cmd":"install_plugin","data": b64(&zip_of_folder("edges-to-tubes"))}));
    assert_eq!(r["ok"], false);
    assert_eq!(r["error"], "Edges to tubes needs SketchCraft 0.3.17 or later (you have 0.3.16)");
    std::env::set_var("SKETCHCRAFT_APP_VERSION", "0.3.17");
    let r = run(&mut e, json!({"cmd":"install_plugin","data": b64(&zip_of_folder("edges-to-tubes"))}));
    assert_eq!(r["ok"], true, "{r}");
    assert_eq!(r["id"], "edges-to-tubes");
    let list = run(&mut e, json!({"cmd":"plugins"}));
    assert_eq!(list["problems"], json!([]), "{list}");
    let p = list["plugins"].as_array().unwrap().iter().find(|p| p["id"] == "edges-to-tubes").expect("listed");
    assert_eq!(p["builtin"], false);
    let cmds: Vec<&str> = p["commands"].as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap()).collect();
    assert_eq!(cmds, vec!["edges-to-tubes", "edges-to-tubes-sample"]);
    let built: Vec<&str> = list["plugins"].as_array().unwrap().iter().filter(|p| p["builtin"] == true).map(|p| p["id"].as_str().unwrap()).collect();
    assert_eq!(built, vec!["cutlist", "mapregion"]);
    for c in ["polygons", "path_points", "begin_group", "end_group", "delete", "line", "arc", "check"] {
        assert!(sketchcraft::policy::permits(&sketchcraft::policy::Caller::Plugin, c), "{c}");
    }
    std::fs::remove_dir_all(&home).ok();
}

/// A box wound outward, with its bottom face looking straight down.
fn box_faces() -> Value {
    let p = |x: f64, y: f64, z: f64| json!([x, y, z]);
    json!([
        [p(0., 0., 0.), p(0., 1., 0.), p(1., 1., 0.), p(1., 0., 0.)], // bottom, normal -z
        [p(0., 0., 1.), p(1., 0., 1.), p(1., 1., 1.), p(0., 1., 1.)], // top, +z
        [p(0., 0., 0.), p(1., 0., 0.), p(1., 0., 1.), p(0., 0., 1.)], // -y
        [p(1., 0., 0.), p(1., 1., 0.), p(1., 1., 1.), p(1., 0., 1.)], // +x
        [p(1., 1., 0.), p(0., 1., 0.), p(0., 1., 1.), p(1., 1., 1.)], // +y
        [p(0., 1., 0.), p(0., 0., 0.), p(0., 0., 1.), p(0., 1., 1.)], // -x
    ])
}

#[test]
fn polygons_exact_keeps_a_flat_face_looking_down_so_a_shell_is_solid() {
    // by default a face lying flat and looking down is turned to look up (ground-like): the box is then not a solid
    let mut e = Engine::new();
    run(&mut e, json!({"cmd":"begin_group","name":"Box"}));
    let r = run(&mut e, json!({"cmd":"polygons","items": box_faces()}));
    assert_eq!(r["failed"], 0, "{r}");
    run(&mut e, json!({"cmd":"end_group"}));
    assert_eq!(run(&mut e, json!({"cmd":"check_solid"}))["solid"], false);

    // exact: made as given
    let mut e = Engine::new();
    run(&mut e, json!({"cmd":"begin_group","name":"Box"}));
    let r = run(&mut e, json!({"cmd":"polygons","items": box_faces(), "exact": true}));
    assert_eq!(r["failed"], 0, "{r}");
    run(&mut e, json!({"cmd":"end_group"}));
    let c = run(&mut e, json!({"cmd":"check_solid"}));
    assert_eq!(c["solid"], true, "{c}");
    let f = run(&mut e, json!({"cmd":"faces"}));
    let down = f["faces"].as_array().unwrap().iter().filter(|x| x["normal"][2].as_f64().unwrap() < -0.99).count();
    assert_eq!(down, 1, "the bottom still looks down: {f}");
    let v = run(&mut e, json!({"cmd":"check"}));
    assert_eq!(v["groups"][0]["closed"], true, "{v}");
}

#[test]
fn polygons_exact_does_not_cut_into_a_coplanar_face_beside_it() {
    // a small face inside a bigger one in the same plane normally becomes a hole in it; exact leaves both whole
    let big = json!([[0., 0., 0.], [4., 0., 0.], [4., 4., 0.], [0., 4., 0.]]);
    let small = json!([[1., 1., 0.], [2., 1., 0.], [2., 2., 0.], [1., 2., 0.]]);
    let mut e = Engine::new();
    run(&mut e, json!({"cmd":"polygons","items":[big.clone(), small.clone()], "exact": true}));
    let f = run(&mut e, json!({"cmd":"faces"}));
    let faces = f["faces"].as_array().unwrap();
    assert_eq!(faces.len(), 2, "{f}");
    assert!(faces.iter().all(|x| x["holes"] == 0), "{f}");
    let mut e = Engine::new();
    run(&mut e, json!({"cmd":"polygons","items":[big, small]}));
    let f = run(&mut e, json!({"cmd":"faces"}));
    assert!(f["faces"].as_array().unwrap().iter().any(|x| x["holes"] == 1), "{f}");
}
