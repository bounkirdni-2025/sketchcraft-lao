//! The Quantities download (#544): it installs from a zip of its folder in core/plugins, needs the commands that come
//! with 0.3.17, is not one of the two plugins that come with the app, and the `quantities` command measures a known
//! model to the numbers worked out by hand.
use serde_json::{json, Value};
use sketchcraft::Engine;
use std::io::Write;

fn run(e: &mut Engine, v: Value) -> Value {
    e.exec_json(&v.to_string())
}

fn ok(e: &mut Engine, v: Value) -> Value {
    let r = run(e, v.clone());
    assert_ne!(r["ok"], false, "{v}: {r}");
    r
}

fn b64(bytes: &[u8]) -> String {
    use base64::Engine as _;
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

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
fn quantities_installs_from_its_folder_and_is_not_built_in() {
    let home = std::env::temp_dir().join(format!("sc-plugin-quantities-{}", std::process::id()));
    std::fs::remove_dir_all(&home).ok();
    std::fs::create_dir_all(&home).unwrap();
    std::env::set_var("SKETCHCRAFT_DOC", home.join("live.sketchcraft"));
    std::env::set_var("SKETCHCRAFT_APP_VERSION", "0.3.16");
    let mut e = Engine::new();
    let r = run(&mut e, json!({"cmd":"install_plugin","data": b64(&zip_of_folder("quantities"))}));
    assert_eq!(r["ok"], false);
    assert_eq!(r["error"], "Quantities needs SketchCraft 0.3.17 or later (you have 0.3.16)");
    std::env::set_var("SKETCHCRAFT_APP_VERSION", "0.3.17");
    let r = run(&mut e, json!({"cmd":"install_plugin","data": b64(&zip_of_folder("quantities"))}));
    assert_eq!(r["ok"], true, "{r}");
    assert_eq!(r["id"], "quantities");
    let list = run(&mut e, json!({"cmd":"plugins"}));
    assert_eq!(list["problems"], json!([]), "{list}");
    let p = list["plugins"].as_array().unwrap().iter().find(|p| p["id"] == "quantities").expect("listed");
    assert_eq!(p["builtin"], false);
    let cmds: Vec<&str> = p["commands"].as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap()).collect();
    assert_eq!(cmds, vec!["quantities-report", "quantities-again", "quantities-sample"]);
    let built: Vec<&str> = list["plugins"].as_array().unwrap().iter().filter(|p| p["builtin"] == true).map(|p| p["id"].as_str().unwrap()).collect();
    assert_eq!(built, vec!["cutlist", "mapregion"]);
    for c in ["quantities", "plugin_data", "polygons", "begin_group", "end_group", "paint", "material", "make_component", "place", "tag", "faces"] {
        assert!(sketchcraft::policy::permits(&sketchcraft::policy::Caller::Plugin, c), "{c}");
    }
    std::fs::remove_dir_all(&home).ok();
}

fn boxed(e: &mut Engine, name: &str, a: [f64; 3], b: [f64; 3]) -> u64 {
    let [x0, y0, z0] = a;
    let [x1, y1, z1] = b;
    let g = ok(e, json!({"cmd":"begin_group","name":name}))["group"].as_u64().unwrap();
    ok(e, json!({"cmd":"polygons","exact":true,"items":[
        [[x0,y0,z0],[x0,y1,z0],[x1,y1,z0],[x1,y0,z0]],
        [[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1]],
        [[x0,y0,z0],[x1,y0,z0],[x1,y0,z1],[x0,y0,z1]],
        [[x0,y1,z0],[x0,y1,z1],[x1,y1,z1],[x1,y1,z0]],
        [[x0,y0,z0],[x0,y0,z1],[x0,y1,z1],[x0,y1,z0]],
        [[x1,y0,z0],[x1,y1,z0],[x1,y1,z1],[x1,y0,z1]]]}));
    ok(e, json!({"cmd":"end_group"}));
    g
}

fn find<'a>(objs: &'a [Value], name: &str) -> &'a Value {
    objs.iter().find(|o| o["name"] == name).unwrap_or_else(|| panic!("no {name}"))
}

fn close(a: f64, b: f64) {
    assert!((a - b).abs() < 1e-9, "{a} != {b}");
}

#[test]
fn quantities_match_the_hand_math() {
    let mut e = Engine::new();
    // a 4 x 5 m room: a 0.2 m slab, and a wall 4 x 0.2 x 2.5
    let slab = boxed(&mut e, "Slab", [0.0, 0.0, -0.2], [4.0, 5.0, 0.0]);
    let wall = boxed(&mut e, "Wall", [0.0, 0.0, 0.0], [4.0, 0.2, 2.5]);
    // the floor: the slab's top face painted, so a material row reads 4 x 5 = 20 m2
    ok(&mut e, json!({"cmd":"material","name":"Tile","color":[0.7,0.65,0.54]}));
    let up = ok(&mut e, json!({"cmd":"faces","group":slab,"facing":[0,0,1]}));
    let top: Vec<u64> = up["faces"].as_array().unwrap().iter().map(|f| f["id"].as_u64().unwrap()).collect();
    assert_eq!(top.len(), 1);
    ok(&mut e, json!({"cmd":"paint","ids":top,"material":"Tile"}));
    ok(&mut e, json!({"cmd":"tag","ids":[slab],"tag":"Structure"}));
    // a window: one component placed three times
    let w = boxed(&mut e, "Window", [0.5, -0.1, 0.9], [1.7, 0.0, 2.1]);
    ok(&mut e, json!({"cmd":"make_component","ids":[w],"name":"Window"}));
    ok(&mut e, json!({"cmd":"place","component":"Window","at":[2.3,-0.1,0.9]}));
    ok(&mut e, json!({"cmd":"place","component":"Window","at":[3.0,-0.1,0.9]}));
    // a rug: a single face, not a solid
    let rug = ok(&mut e, json!({"cmd":"begin_group","name":"Rug"}))["group"].as_u64().unwrap();
    ok(&mut e, json!({"cmd":"polygons","exact":true,"items":[[[1,1.5,0.001],[3,1.5,0.001],[3,3,0.001],[1,3,0.001]]]}));
    ok(&mut e, json!({"cmd":"end_group"}));

    let r = ok(&mut e, json!({"cmd":"quantities"}));
    let objs = r["objects"].as_array().unwrap();
    // slab: all six faces 2(20 + 4*.2 + 5*.2) = 43.6, 4 x 5 x 0.2 = 4 m3, 4 edges x 4 + ... = 4(4+5+.2) = 36.8 m of edge
    let s = find(objs, "Slab");
    close(s["area"].as_f64().unwrap(), 43.6);
    close(s["volume"].as_f64().unwrap(), 4.0);
    assert_eq!(s["solid"], true);
    close(s["edge_length"].as_f64().unwrap(), 4.0 * 4.0 + 4.0 * 5.0 + 4.0 * 0.2);
    assert_eq!(s["tag"], "Structure");
    // the painted top: exactly 20 m2 in the Tile material, the rest in none
    close(s["materials"]["Tile"].as_f64().unwrap(), 20.0);
    close(s["materials"][""].as_f64().unwrap(), 23.6);
    // wall: 4 x 0.2 x 2.5 = 2 m3
    let wl = find(objs, "Wall");
    close(wl["volume"].as_f64().unwrap(), 2.0);
    close(wl["area"].as_f64().unwrap(), 2.0 * (4.0 * 2.5 + 0.2 * 2.5 + 4.0 * 0.2));
    // three placements of the one component, each 1.2 x 0.1 x 1.2 = 0.144 m3
    let wins: Vec<&Value> = objs.iter().filter(|o| o["kind"] == "component").collect();
    assert_eq!(wins.len(), 3);
    for w in &wins {
        assert_eq!(w["component"], "Window");
        close(w["volume"].as_f64().unwrap(), 1.2 * 0.1 * 1.2);
    }
    // the rug is listed, with its 2 x 1.5 = 3 m2 and no volume at all
    let g = find(objs, "Rug");
    close(g["area"].as_f64().unwrap(), 3.0);
    assert_eq!(g["solid"], false);
    assert!(g["volume"].is_null(), "{g}");
    // the selection: a group, or nothing (the whole model)
    let sel = ok(&mut e, json!({"cmd":"quantities","ids":[slab]}));
    assert_eq!(sel["objects"].as_array().unwrap().len(), 1);
    assert_eq!(sel["selected"], true);
    let bad = run(&mut e, json!({"cmd":"quantities","ids":[999999]}));
    assert_eq!(bad["ok"], false);
    // hidden things are left out
    ok(&mut e, json!({"cmd":"hide","ids":[wall]}));
    let r = ok(&mut e, json!({"cmd":"quantities"}));
    assert!(r["objects"].as_array().unwrap().iter().all(|o| o["name"] != "Wall"));
}

#[test]
fn plugin_data_is_kept_with_the_model() {
    let home = std::env::temp_dir().join(format!("sc-plugin-data-{}", std::process::id()));
    std::fs::remove_dir_all(&home).ok();
    std::fs::create_dir_all(&home).unwrap();
    let path = home.join("m.sketchcraft");
    let mut e = Engine::new();
    assert!(ok(&mut e, json!({"cmd":"plugin_data","plugin":"quantities"}))["value"].is_null());
    ok(&mut e, json!({"cmd":"plugin_data","plugin":"quantities","value":"{\"by\":\"tag\"}"}));
    assert_eq!(ok(&mut e, json!({"cmd":"plugin_data","plugin":"quantities"}))["value"], "{\"by\":\"tag\"}");
    ok(&mut e, json!({"cmd":"save","path":path.to_string_lossy()}));
    let mut f = Engine::new();
    ok(&mut f, json!({"cmd":"open","path":path.to_string_lossy()}));
    assert_eq!(ok(&mut f, json!({"cmd":"plugin_data","plugin":"quantities"}))["value"], "{\"by\":\"tag\"}");
    // one undo takes a change back; an id and a size are checked
    ok(&mut f, json!({"cmd":"plugin_data","plugin":"quantities","value":"{}"}));
    ok(&mut f, json!({"cmd":"undo"}));
    assert_eq!(ok(&mut f, json!({"cmd":"plugin_data","plugin":"quantities"}))["value"], "{\"by\":\"tag\"}");
    assert_eq!(run(&mut f, json!({"cmd":"plugin_data","plugin":"Bad Name","value":"x"}))["ok"], false);
    assert_eq!(run(&mut f, json!({"cmd":"plugin_data","plugin":"x","value":"y".repeat(70_000)}))["ok"], false);
    ok(&mut f, json!({"cmd":"plugin_data","plugin":"quantities","value":""}));
    assert!(ok(&mut f, json!({"cmd":"plugin_data","plugin":"quantities"}))["value"].is_null());
    std::fs::remove_dir_all(&home).ok();
}

/// A plugin keeps and reads only its own notes, and an agent reads them as data. Hardening for 0.3.17.
#[test]
fn a_plugin_reaches_only_its_own_data() {
    use sketchcraft::policy::Caller;
    let mut e = Engine::new();
    let a = |e: &mut Engine, v: Value| e.exec_value_as_from(&Caller::Plugin, v, Some("Plugin A"));
    let b = |e: &mut Engine, v: Value| e.exec_value_as_from(&Caller::Plugin, v, Some("plugin-b"));
    assert_eq!(a(&mut e, json!({"cmd":"plugin_data","plugin":"plugin-a","value":"secret"}))["ok"], true);
    // the other plugin asking for it by name is refused, and asking with no name reads its own (empty) notes
    assert_eq!(b(&mut e, json!({"cmd":"plugin_data","plugin":"plugin-a"}))["ok"], false);
    assert_eq!(b(&mut e, json!({"cmd":"plugin_data","plugin":"plugin-a","value":"x"}))["ok"], false);
    assert!(b(&mut e, json!({"cmd":"plugin_data"}))["value"].is_null());
    assert_eq!(a(&mut e, json!({"cmd":"plugin_data"}))["value"], "secret");
    // no plugin named by the app: refused
    assert_eq!(e.exec_value_as_from(&Caller::Plugin, json!({"cmd":"plugin_data","plugin":"plugin-a"}), None)["ok"], false);
    // an agent gets the text marked as data
    let ws = sketchcraft::policy::Workspace::anywhere();
    let r = e.exec_value_as(&Caller::Mcp(ws), json!({"cmd":"plugin_data","plugin":"plugin-a"}));
    assert_eq!(r["value"]["untrusted_text"][0], "secret", "{r}");
}

/// Two plugins whose names slug alike have separate data, and a long name's key is the id it installs under. Hardening for 0.3.17.
#[test]
fn plugin_data_is_keyed_by_the_plugin_id() {
    use sketchcraft::policy::Caller;
    let mut e = Engine::new();
    let run_as = |e: &mut Engine, id: &str, v: Value| e.exec_value_as_from(&Caller::Plugin, v, Some(id));
    // ids as the install gives them: the id is what the app sends, so "Wall  Tool" and "wall-tool" are one plugin
    // and a long name cut at 40 characters is the same key the install used
    let long = format!("{}-x", "a".repeat(39)); // 41 chars: cut to 39 a's with the dash dropped
    assert_eq!(sketchcraft::plugins::slug(&format!("{} x", "a".repeat(39))), "a".repeat(39));
    assert_eq!(sketchcraft::plugins::slug("Wall  Tool"), "wall-tool");
    assert_eq!(run_as(&mut e, "wall-tool", json!({"cmd":"plugin_data","value":"one"}))["ok"], true);
    assert_eq!(run_as(&mut e, "wall-tool-2", json!({"cmd":"plugin_data","value":"two"}))["ok"], true);
    assert_eq!(run_as(&mut e, &long, json!({"cmd":"plugin_data","value":"three"}))["ok"], true);
    assert_eq!(run_as(&mut e, "wall-tool", json!({"cmd":"plugin_data"}))["value"], "one");
    assert_eq!(run_as(&mut e, "wall-tool-2", json!({"cmd":"plugin_data"}))["value"], "two");
    assert_eq!(run_as(&mut e, &"a".repeat(39), json!({"cmd":"plugin_data"}))["value"], "three");
    // an id and a name that slug the same are the same plugin; different ids never share
    assert_eq!(run_as(&mut e, "Wall Tool", json!({"cmd":"plugin_data"}))["value"], "one");
    assert!(run_as(&mut e, "wall-tools", json!({"cmd":"plugin_data"}))["value"].is_null());
}
