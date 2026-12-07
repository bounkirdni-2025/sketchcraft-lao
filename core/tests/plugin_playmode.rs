//! The Play mode download (#413): it installs from a zip of its folder in core/plugins, is not one of the two plugins
//! that come with the app, the app finds it by its id, and what it runs to make spawn points and triggers is allowed
//! for plugins and works on a model.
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
fn play_mode_installs_from_its_folder_and_is_not_built_in() {
    let home = std::env::temp_dir().join(format!("sc-plugin-playmode-{}", std::process::id()));
    std::fs::remove_dir_all(&home).ok();
    std::fs::create_dir_all(&home).unwrap();
    std::env::set_var("SKETCHCRAFT_DOC", home.join("live.sketchcraft"));
    // it needs the animation commands that come with 0.3.17 (its moving objects): an older app refuses it
    std::env::set_var("SKETCHCRAFT_APP_VERSION", "0.3.16");
    let mut e = Engine::new();
    let r = run(&mut e, json!({"cmd":"install_plugin","data": b64(&zip_of_folder("play-mode"))}));
    assert_eq!(r["ok"], false);
    assert_eq!(r["error"], "Play mode needs SketchCraft 0.3.17 or later (you have 0.3.16)");
    std::env::set_var("SKETCHCRAFT_APP_VERSION", "0.3.17");
    let r = run(&mut e, json!({"cmd":"install_plugin","data": b64(&zip_of_folder("play-mode"))}));
    assert_eq!(r["ok"], true, "{r}");
    // the app offers Play when this id is installed and on (app/src/play/overlay.tsx)
    assert_eq!(r["id"], "play-mode");
    let list = run(&mut e, json!({"cmd":"plugins"}));
    assert_eq!(list["problems"], json!([]), "{list}");
    let p = list["plugins"].as_array().unwrap().iter().find(|p| p["id"] == "play-mode").expect("listed");
    assert_eq!(p["builtin"], false);
    let cmds: Vec<&str> = p["commands"].as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap()).collect();
    // the app starts Play when it sees "play"
    assert_eq!(cmds, vec!["play", "place-spawn", "add-trigger", "make-trigger"]);
    // it is a download: only Cut list and Map region come with the app
    let built: Vec<&str> = list["plugins"].as_array().unwrap().iter().filter(|p| p["builtin"] == true).map(|p| p["id"].as_str().unwrap()).collect();
    assert_eq!(built, vec!["cutlist", "mapregion"]);
    // what it runs is allowed for a plugin
    for c in ["faces", "info", "delete", "rename", "begin_group", "end_group", "polygon", "pushpull"] {
        assert!(sketchcraft::policy::permits(&sketchcraft::policy::Caller::Plugin, c), "{c}");
    }
    std::fs::remove_dir_all(&home).ok();
}

/// The pieces the plugin makes are plain groups with the names the app looks for, and renaming turns a group into one.
#[test]
fn its_game_pieces_are_named_groups() {
    let mut e = Engine::new();
    let g = run(&mut e, json!({"cmd":"begin_group","name":"Spawn point 90"}));
    let f = run(&mut e, json!({"cmd":"polygon","points":[[0.0,0.0,0.0],[1.0,0.0,0.0],[1.0,1.0,0.0],[0.0,1.0,0.0]]}));
    run(&mut e, json!({"cmd":"pushpull","face":f["face"],"distance":0.03}));
    run(&mut e, json!({"cmd":"end_group"}));
    let b = run(&mut e, json!({"cmd":"begin_group","name":"Box"}));
    let f2 = run(&mut e, json!({"cmd":"polygon","points":[[5.0,0.0,0.0],[7.0,0.0,0.0],[7.0,2.0,0.0],[5.0,2.0,0.0]]}));
    run(&mut e, json!({"cmd":"pushpull","face":f2["face"],"distance":2.5}));
    run(&mut e, json!({"cmd":"end_group"}));
    let r = run(&mut e, json!({"cmd":"rename","id":b["group"],"name":"Trigger: Welcome home"}));
    assert_eq!(r["ok"], true, "{r}");
    let info = run(&mut e, json!({"cmd":"info"}));
    let names: Vec<String> = info["groups"].as_array().unwrap().iter().map(|g| g["name"].as_str().unwrap().to_string()).collect();
    assert!(names.contains(&"Spawn point 90".to_string()), "{names:?}");
    assert!(names.contains(&"Trigger: Welcome home".to_string()), "{names:?}");
    // deleting the old spawn point by id, as the plugin does when it places a new one
    let d = run(&mut e, json!({"cmd":"delete","ids":[g["group"]]}));
    assert_eq!(d["ok"], true, "{d}");
}
