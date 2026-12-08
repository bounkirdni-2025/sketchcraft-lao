//! The Terrain builder download: it installs from a zip of its folder in core/plugins, needs image_heights (0.3.18), and
//! image_heights reads a heightmap picture as heights 0 (black) to 1 (white), rows from the top.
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

/// A grey PNG `w` x `h` whose pixel (x, y) is `f(x, y)`.
fn png(w: u32, h: u32, f: impl Fn(u32, u32) -> u8) -> Vec<u8> {
    let img = image::GrayImage::from_fn(w, h, |x, y| image::Luma([f(x, y)]));
    let mut out = std::io::Cursor::new(Vec::new());
    img.write_to(&mut out, image::ImageFormat::Png).unwrap();
    out.into_inner()
}

#[test]
fn terrain_installs_from_its_folder_and_needs_image_heights() {
    let home = std::env::temp_dir().join(format!("sc-plugin-terrain-{}", std::process::id()));
    std::fs::remove_dir_all(&home).ok();
    std::fs::create_dir_all(&home).unwrap();
    std::env::set_var("SKETCHCRAFT_DOC", home.join("live.sketchcraft"));
    std::env::set_var("SKETCHCRAFT_APP_VERSION", "0.3.17");
    let mut e = Engine::new();
    let r = run(&mut e, json!({"cmd":"install_plugin","data": b64(&zip_of_folder("terrain-builder"))}));
    assert_eq!(r["ok"], false);
    assert_eq!(r["error"], "Terrain builder needs SketchCraft 0.3.18 or later (you have 0.3.17)");
    std::env::set_var("SKETCHCRAFT_APP_VERSION", "0.3.18");
    let r = run(&mut e, json!({"cmd":"install_plugin","data": b64(&zip_of_folder("terrain-builder"))}));
    assert_eq!(r["ok"], true, "{r}");
    assert_eq!(r["id"], "terrain-builder");
    let list = run(&mut e, json!({"cmd":"plugins"}));
    assert_eq!(list["problems"], json!([]), "{list}");
    let p = list["plugins"].as_array().unwrap().iter().find(|p| p["id"] == "terrain-builder").expect("listed");
    assert_eq!(p["builtin"], false);
    let cmds: Vec<&str> = p["commands"].as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap()).collect();
    assert_eq!(cmds, vec!["terrain", "terrain-backdrop", "terrain-sample"]);
    // a plugin may run the commands it needs (and no network: it lists no hosts)
    for c in ["image_heights", "polygons", "begin_group", "end_group", "material", "paint", "soften", "info"] {
        assert!(sketchcraft::policy::permits(&sketchcraft::policy::Caller::Plugin, c), "{c}");
    }
    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn image_heights_reads_grey_as_heights_rows_from_the_top() {
    let mut e = Engine::new();
    // 3 x 2: the top row black, grey, white; the bottom row all white
    let bytes = png(3, 2, |x, y| if y == 1 { 255 } else { [0u8, 51, 255][x as usize] });
    let r = run(&mut e, json!({"cmd":"image_heights","data": b64(&bytes)}));
    assert_eq!(r["ok"], true, "{r}");
    assert_eq!(r["width"], 3);
    assert_eq!(r["height"], 2);
    assert_eq!(r["heights"], json!([0.0, 0.2, 1.0, 1.0, 1.0, 1.0]));
    // a data: URL works too
    let r = run(&mut e, json!({"cmd":"image_heights","data": format!("data:image/png;base64,{}", b64(&bytes))}));
    assert_eq!(r["ok"], true, "{r}");
}

#[test]
fn image_heights_shrinks_a_big_picture_to_the_size_asked() {
    let mut e = Engine::new();
    // a left-to-right ramp, 600 x 300
    let bytes = png(600, 300, |x, _| (x * 255 / 599) as u8);
    let r = run(&mut e, json!({"cmd":"image_heights","data": b64(&bytes), "size": 101}));
    assert_eq!(r["ok"], true, "{r}");
    assert_eq!(r["width"], 101);
    assert_eq!(r["height"], 51);
    let h = r["heights"].as_array().unwrap();
    assert_eq!(h.len(), 101 * 51);
    let first = h[0].as_f64().unwrap();
    let last = h[100].as_f64().unwrap();
    assert!(first < 0.02 && last > 0.98, "{first} {last}");
}

#[test]
fn image_heights_refuses_what_isnt_a_heightmap() {
    let mut e = Engine::new();
    let r = run(&mut e, json!({"cmd":"image_heights","data": b64(b"not a picture")}));
    assert_eq!(r["ok"], false);
    let r = run(&mut e, json!({"cmd":"image_heights","data": b64(&png(4, 4, |_, _| 0)), "size": 1}));
    assert_eq!(r["ok"], false);
    assert!(r["error"].as_str().unwrap().contains("2 to 1025"), "{r}");
    let r = run(&mut e, json!({"cmd":"image_heights","data": b64(&png(1, 1, |_, _| 0))}));
    assert_eq!(r["ok"], false);
}
