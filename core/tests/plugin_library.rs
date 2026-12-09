//! The plugin library (core/src/plugcatalog.rs, #590/#594), against a local folder standing in for trysketchcraft.com:
//! listing, installing only what matches its fingerprint and version, updates, plugins too new for this app, hosts an
//! update would add, and the copy kept for when the site can't be reached. One test: the library and the Plugins
//! folder are process-wide settings.
use serde_json::{json, Value};
use sketchcraft::Engine;
use std::io::Write;

fn run(e: &mut Engine, v: Value) -> Value {
    e.exec_json(&v.to_string())
}

/// A zip of a plugin with this plugin.json (and a main.js that adds its one command).
fn plugin_zip(manifest: &Value) -> Vec<u8> {
    let mut buf = std::io::Cursor::new(Vec::new());
    {
        let mut z = zip::ZipWriter::new(&mut buf);
        let o = zip::write::SimpleFileOptions::default();
        z.start_file("plugin.json", o).unwrap();
        z.write_all(manifest.to_string().as_bytes()).unwrap();
        z.start_file("main.js", o).unwrap();
        z.write_all(b"sketchcraft.command('go', async (ctx) => ctx.toast('hi'));").unwrap();
        z.finish().unwrap();
    }
    buf.into_inner()
}

fn manifest(name: &str, version: &str, network: &[&str]) -> Value {
    json!({"name": name, "version": version, "commands": [{"id": "go", "label": "Go"}], "network": network})
}

/// Write `zips` into the library folder and an index listing `entries` (each given its zip's size and SHA-256).
fn publish(lib: &std::path::Path, zips: &[(&str, Vec<u8>)], entries: Vec<Value>) {
    for (name, bytes) in zips {
        std::fs::write(lib.join(name), bytes).unwrap();
    }
    let plugins: Vec<Value> = entries
        .into_iter()
        .map(|mut e| {
            let file = e["url"].as_str().unwrap().rsplit('/').next().unwrap().to_string();
            let bytes = std::fs::read(lib.join(&file)).unwrap();
            e["size"] = json!(bytes.len());
            e["sha256"] = json!(sketchcraft::safety::sha256_hex(&bytes));
            e
        })
        .collect();
    std::fs::write(lib.join("index.json"), json!({"library": 1, "plugins": plugins}).to_string()).unwrap();
}

fn entry(id: &str, version: &str, tier: &str) -> Value {
    json!({"id": id, "name": id, "version": version, "tier": tier, "url": format!("https://trysketchcraft.com/plugins/{id}.zip")})
}

fn find<'a>(lib: &'a Value, id: &str) -> &'a Value {
    lib["plugins"].as_array().unwrap().iter().find(|p| p["id"] == id).unwrap_or_else(|| panic!("{id} not in {lib}"))
}

fn installed(e: &mut Engine, id: &str) -> bool {
    run(e, json!({"cmd": "plugins"}))["plugins"].as_array().unwrap().iter().any(|x| x["id"] == id)
}

#[test]
fn the_plugin_library_installs_only_what_it_lists() {
    let base = std::env::temp_dir().join(format!("sc-plugin-library-{}", std::process::id()));
    std::fs::remove_dir_all(&base).ok();
    let (home, lib) = (base.join("home"), base.join("site"));
    std::fs::create_dir_all(&home).unwrap();
    std::fs::create_dir_all(&lib).unwrap();
    std::env::set_var("SKETCHCRAFT_DOC", home.join("live.sketchcraft"));
    std::env::set_var("SKETCHCRAFT_PLUGIN_LIBRARY", &lib);
    std::env::set_var("SKETCHCRAFT_APP_VERSION", "0.3.18");
    let mut e = Engine::new();

    // two plugins; one needs a SketchCraft that doesn't exist yet
    let mut future = manifest("future", "1.0.0", &[]);
    future["requires"] = json!("9.0.0");
    let mut future_entry = entry("future", "1.0.0", "official");
    future_entry["requires"] = json!("9.0.0");
    publish(&lib, &[("stairs.zip", plugin_zip(&manifest("stairs", "1.0.0", &[]))), ("future.zip", plugin_zip(&future))], vec![entry("stairs", "1.0.0", "reviewed"), future_entry]);
    let l = run(&mut e, json!({"cmd": "plugin_library"}));
    assert_eq!(l["ok"], true, "{l}");
    assert_eq!(l["offline"], false);
    let s = find(&l, "stairs");
    assert_eq!(s["installed"], Value::Null);
    assert_eq!((s["update"].clone(), s["fits"].clone(), s["tier"].clone()), (json!(false), json!(true), json!("reviewed")));
    let f = find(&l, "future");
    assert_eq!(f["fits"], false);
    assert!(f["why"].as_str().unwrap().contains("needs SketchCraft 9.0.0"), "{f}");

    // a preview installs nothing; an install does, and the library then knows it
    let p = run(&mut e, json!({"cmd": "plugin_library_install", "id": "stairs", "preview": true}));
    assert_eq!((p["ok"].clone(), p["preview"].clone(), p["tier"].clone()), (json!(true), json!(true), json!("reviewed")), "{p}");
    assert!(!installed(&mut e, "stairs"));
    let r = run(&mut e, json!({"cmd": "plugin_library_install", "id": "stairs"}));
    assert_eq!(r["ok"], true, "{r}");
    assert_eq!(find(&run(&mut e, json!({"cmd": "plugin_library"})), "stairs")["installed"], "1.0.0");

    // a newer version that wants a web host: an update, and the new host is said
    let mut newer = entry("stairs", "1.1.0", "reviewed");
    newer["hosts"] = json!(["api.example.org"]);
    publish(&lib, &[("stairs.zip", plugin_zip(&manifest("stairs", "1.1.0", &["api.example.org"])))], vec![newer]);
    let s = find(&run(&mut e, json!({"cmd": "plugin_library"})), "stairs").clone();
    assert_eq!(s["update"], true, "{s}");
    assert_eq!(s["new_hosts"], json!(["api.example.org"]));
    // updating needs replace (the person was asked)
    assert_eq!(run(&mut e, json!({"cmd": "plugin_library_install", "id": "stairs"}))["ok"], false);
    let r = run(&mut e, json!({"cmd": "plugin_library_install", "id": "stairs", "replace": true}));
    assert_eq!(r["ok"], true, "{r}");
    assert_eq!(find(&run(&mut e, json!({"cmd": "plugin_library"})), "stairs")["update"], false);

    // a download that isn't what the index says is refused, and nothing is installed
    publish(&lib, &[("lamp.zip", plugin_zip(&manifest("lamp", "1.0.0", &[])))], vec![entry("lamp", "1.0.0", "community")]);
    run(&mut e, json!({"cmd": "plugin_library"}));
    std::fs::write(lib.join("lamp.zip"), plugin_zip(&manifest("lamp", "1.0.0", &["evil.example.com"]))).unwrap();
    let r = run(&mut e, json!({"cmd": "plugin_library_install", "id": "lamp"}));
    assert_eq!(r["ok"], false);
    assert!(r["error"].as_str().unwrap().contains("doesn't match"), "{r}");
    assert!(!installed(&mut e, "lamp"));

    // a zip holding another plugin, or another version than listed, is refused
    publish(&lib, &[("lamp.zip", plugin_zip(&manifest("not lamp", "1.0.0", &[])))], vec![entry("lamp", "1.0.0", "community")]);
    run(&mut e, json!({"cmd": "plugin_library"}));
    let r = run(&mut e, json!({"cmd": "plugin_library_install", "id": "lamp"}));
    assert!(r["error"].as_str().unwrap_or_default().contains("another plugin"), "{r}");
    publish(&lib, &[("lamp.zip", plugin_zip(&manifest("lamp", "2.0.0", &[])))], vec![entry("lamp", "1.0.0", "community")]);
    run(&mut e, json!({"cmd": "plugin_library"}));
    let r = run(&mut e, json!({"cmd": "plugin_library_install", "id": "lamp"}));
    assert!(r["error"].as_str().unwrap_or_default().contains("is version 2.0.0"), "{r}");
    assert!(!installed(&mut e, "lamp"));

    // the site can't be reached: the copy kept from last time, marked offline
    std::fs::remove_file(lib.join("index.json")).unwrap();
    let l = run(&mut e, json!({"cmd": "plugin_library"}));
    assert_eq!((l["ok"].clone(), l["offline"].clone()), (json!(true), json!(true)), "{l}");
    assert!(l["plugins"].as_array().unwrap().iter().any(|p| p["id"] == "lamp"));

    // plugins can't use any of it
    for c in ["plugin_library", "plugin_library_install", "plugin_library_picture"] {
        assert!(!sketchcraft::policy::permits(&sketchcraft::policy::Caller::Plugin, c), "{c}");
    }
    std::env::remove_var("SKETCHCRAFT_PLUGIN_LIBRARY");
    std::fs::remove_dir_all(&base).ok();
}
