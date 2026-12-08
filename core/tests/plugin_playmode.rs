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
    assert_eq!(cmds, vec!["play", "place-spawn", "add-trigger", "make-trigger", "sample-island"]);
    // it is a download: only Cut list and Map region come with the app
    let built: Vec<&str> = list["plugins"].as_array().unwrap().iter().filter(|p| p["builtin"] == true).map(|p| p["id"].as_str().unwrap()).collect();
    assert_eq!(built, vec!["cutlist", "mapregion"]);
    // what it runs is allowed for a plugin
    for c in ["faces", "info", "delete", "rename", "begin_group", "end_group", "polygon", "polygons", "pushpull", "material", "paint"] {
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

/// "Play mode: sample block island": run the plugin's own command under Node (if there is one), send what it asked
/// for to the engine the way a plugin's run does, and find the named groups, the spawn point and the triggers.
#[test]
fn the_sample_island_builds_its_groups_spawn_point_and_triggers() {
    use sketchcraft::policy::Caller;
    let main = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("plugins/play-mode/main.js");
    // a ctx that only writes down each command and answers like the engine would, with group ids counted up
    let harness = r#"
        const fs = require("fs"), vm = require("vm");
        const cmds = {}; const log = []; let n = 0;
        vm.runInContext(fs.readFileSync(process.argv[1], "utf8"), vm.createContext({ sketchcraft: { command: (id, f) => (cmds[id] = f), tool() {} } }));
        const ctx = { selection: { faces: [], edges: [], groups: [], instances: [] }, run: async (c) => { log.push(c); return c.cmd === "begin_group" ? { ok: true, group: ++n } : { ok: true }; }, toast() {} };
        cmds["sample-island"](ctx).then(() => process.stdout.write(JSON.stringify(log)));
    "#;
    let out = match std::process::Command::new("node").arg("-e").arg(harness).arg(&main).output() {
        Ok(o) if o.status.success() => o,
        _ => return eprintln!("no node here: the sample island is checked by app/tests/playisland.test.ts"),
    };
    let cmds: Vec<Value> = serde_json::from_slice(&out.stdout).unwrap();
    assert!(cmds.len() < 80, "a handful of commands, not one per cube: {}", cmds.len());
    let mut e = Engine::new();
    run(&mut e, json!({"cmd":"begin_batch"}));
    let started = std::time::Instant::now();
    // the group ids the harness made up (1, 2, 3 ...) are the engine's own here
    let mut real: Vec<Value> = vec![];
    for c in cmds.iter().filter(|c| c["cmd"] != "info") {
        let mut c = c.clone();
        if c["cmd"] == "paint" {
            c["ids"] = json!(c["ids"].as_array().unwrap().iter().map(|i| real[i.as_u64().unwrap() as usize - 1].clone()).collect::<Vec<_>>());
        }
        let r = e.exec_value_as(&Caller::Plugin, c.clone());
        if c["cmd"] == "begin_group" {
            real.push(r["group"].clone());
        }
        assert_eq!(r["ok"], true, "{c:.200}: {r}");
    }
    let took = started.elapsed();
    run(&mut e, json!({"cmd":"end_batch"}));
    let info = run(&mut e, json!({"cmd":"info"}));
    let names: Vec<String> = info["groups"].as_array().unwrap().iter().map(|g| g["name"].as_str().unwrap().to_string()).collect();
    for n in ["Ground", "Beach", "Water", "Trees", "Tower", "Platforms"] {
        assert!(names.contains(&n.to_string()), "{n}: {names:?}");
    }
    assert_eq!(names.iter().filter(|n| n.starts_with("Spawn point ")).count(), 1, "{names:?}");
    assert_eq!(names.iter().filter(|n| n.starts_with("Trigger: ")).count(), 3, "{names:?}");
    assert!(names.contains(&"Trigger: You made it to the lookout!".to_string()), "{names:?}");
    // well inside a plugin's run limits (about 10 s, even in a debug build)
    assert!(took.as_secs_f64() < 8.0, "{took:?}");
    eprintln!("sample island: {} commands, {:?}, {} groups, {} faces", cmds.len(), took, names.len(), info["faces"]);
}
