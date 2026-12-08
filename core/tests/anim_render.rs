//! Render the animation as a video (#412): the photoreal path in the background, and the Blender path. Both need a
//! program (ffmpeg, Blender), so those tests are skipped, with a note, where it isn't installed.

use serde_json::{json, Value};
use sketchcraft::policy::{permits, vet, Caller};
use sketchcraft::Engine;
use std::time::{Duration, Instant};

fn run(e: &mut Engine, v: Value) -> Value {
    let r = e.exec_json(&v.to_string());
    assert_eq!(r["ok"], true, "{v} -> {r}");
    r
}

fn group(e: &mut Engine, name: &str, at: [f64; 3], size: f64) -> u32 {
    let g = run(e, json!({"cmd":"begin_group","name":name}));
    let f = run(e, json!({"cmd":"rect","from":at,"to":[at[0] + size, at[1] + size, at[2]]}));
    run(e, json!({"cmd":"pushpull","face":f["face"],"distance":size}));
    g["group"].as_u64().unwrap() as u32
}

/// A desk lamp: a base, a head that tips, a bulb that blinks (stepped), over 0 to 4 s at 24 fps (97 frames).
fn lamp() -> (Engine, u32, u32, u32) {
    let mut e = Engine::new();
    run(&mut e, json!({"cmd":"new"}));
    let lamp = group(&mut e, "Desk lamp", [0.0, 0.0, 0.0], 1.0);
    let head = group(&mut e, "Lamp head", [0.1, 0.1, 1.0], 0.6);
    let bulb = group(&mut e, "Bulb", [0.25, 0.25, 1.6], 0.2);
    run(&mut e, json!({"cmd":"end_group"}));
    run(&mut e, json!({"cmd":"end_group"}));
    run(&mut e, json!({"cmd":"end_group"}));
    run(&mut e, json!({"cmd":"anim_key","ids":[lamp],"time":0,"position":[0, 0, 0],"interp":"auto"}));
    run(&mut e, json!({"cmd":"anim_key","ids":[lamp],"time":2,"position":[0.3, 0, 0],"interp":"auto"}));
    run(&mut e, json!({"cmd":"anim_key","ids":[lamp],"time":4,"position":[0, 0, 0],"interp":"auto"}));
    run(&mut e, json!({"cmd":"anim_key","ids":[head],"time":0,"rotation":[0, 0, 0],"interp":"auto"}));
    run(&mut e, json!({"cmd":"anim_key","ids":[head],"time":1,"rotation":[25, 0, 0],"interp":"auto"}));
    run(&mut e, json!({"cmd":"anim_key","ids":[head],"time":4,"rotation":[0, 0, 0],"interp":"auto"}));
    run(&mut e, json!({"cmd":"anim_key","ids":[bulb],"time":0,"visible":true}));
    run(&mut e, json!({"cmd":"anim_key","ids":[bulb],"time":1.25,"visible":false}));
    run(&mut e, json!({"cmd":"anim_key","ids":[bulb],"time":1.4166666666666667,"visible":true}));
    (e, lamp, head, bulb)
}

fn have(program: &str) -> bool {
    std::process::Command::new(program).arg("-version").output().is_ok_and(|o| o.status.success())
}

fn scratch(name: &str) -> std::path::PathBuf {
    let d = std::env::temp_dir().join(format!("sketchcraft-animrender-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

/// Wait for the status command to say the render is over (or time out), collecting how far it got each time.
fn wait(e: &mut Engine, status: &str, limit: Duration) -> (Value, Vec<u64>) {
    let t = Instant::now();
    let mut seen = vec![];
    loop {
        let r = run(e, json!({"cmd": status}));
        if let Some(n) = r["done"].as_u64().or(r["frame"].as_u64()) {
            seen.push(n);
        }
        if r["running"] == false {
            return (r, seen);
        }
        assert!(t.elapsed() < limit, "the render took too long: {r}");
        std::thread::sleep(Duration::from_millis(100));
    }
}

fn probe(path: &std::path::Path) -> Value {
    let o = std::process::Command::new("ffprobe").args(["-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries", "stream=codec_name,pix_fmt,width,height,r_frame_rate,nb_read_frames,duration", "-of", "json"]).arg(path).output().unwrap();
    assert!(o.status.success(), "ffprobe: {}", String::from_utf8_lossy(&o.stderr));
    let v: Value = serde_json::from_slice(&o.stdout).unwrap();
    v["streams"][0].clone()
}

#[test]
fn the_posed_frames_differ_and_the_bulb_blinks_without_touching_the_model() {
    let (e, lamp, _head, bulb) = lamp();
    let before = serde_json::to_string(&e.model).unwrap();
    let (rs, re) = e.model.anim.range();
    assert_eq!(((re - rs) * 24.0).round() as usize + 1, 97);
    assert_eq!(rs, 0.0);
    let eye = glam::DVec3::new(4.0, -4.0, 2.0);
    let f0 = sketchcraft::animrender::frame_model(&e.model, 24.0, 0, eye);
    let f30 = sketchcraft::animrender::frame_model(&e.model, 24.0, 30, eye);
    let f31 = sketchcraft::animrender::frame_model(&e.model, 24.0, 31, eye);
    let f48 = sketchcraft::animrender::frame_model(&e.model, 24.0, 48, eye);
    let corners = |m: &sketchcraft::model::Model| m.vertices.values().map(|v| v.p.to_array()).collect::<Vec<_>>();
    assert_ne!(corners(&f0), corners(&f48), "the lamp moved");
    assert_ne!(corners(&f0), corners(&f30), "the head tipped");
    // stepped visibility: shown through frame 30 (1.25 s is its key: hidden from there)
    assert!(!f0.groups[&bulb].hidden && f0.groups.contains_key(&lamp));
    assert!(f31.groups[&bulb].hidden, "the bulb is hidden at frame 31");
    assert_eq!(before, serde_json::to_string(&e.model).unwrap(), "posing never edits the model");
}

#[test]
fn anim_render_is_only_the_persons() {
    for c in ["anim_render", "anim_render_status", "anim_render_stop", "anim_render_frames"] {
        assert!(permits(&Caller::Ui, c));
        assert!(!permits(&Caller::Plugin, c), "{c}");
        let mut cmd = json!({"cmd": c, "path": "/tmp/x.mp4"});
        assert!(vet(&Caller::Plugin, &mut cmd).is_err(), "a plugin ran {c}");
    }
}

#[test]
fn a_video_needs_an_mp4_and_keys_and_a_sane_range() {
    let (mut e, ..) = lamp();
    for bad in [json!({"cmd":"anim_render","path":"/tmp/x.gif"}), json!({"cmd":"anim_render","path":"/tmp/x.mp4","start":10,"end":5}), json!({"cmd":"anim_render","path":"/tmp/x.mp4","start":0,"end":99999})] {
        let r = e.exec_json(&bad.to_string());
        assert_eq!(r["ok"], false, "{bad} -> {r}");
    }
    let mut empty = Engine::new();
    let r = empty.exec_json(&json!({"cmd":"anim_render","path":"/tmp/x.mp4"}).to_string());
    assert_eq!(r["ok"], false);
    assert!(r["error"].as_str().unwrap().contains("nothing animated"), "{r}");
    // and nothing is running
    assert_eq!(run(&mut e, json!({"cmd":"anim_render_status"}))["running"], false);
}

#[test]
fn a_tiny_photoreal_video_plays_and_the_model_is_untouched() {
    if !have("ffmpeg") || !have("ffprobe") {
        eprintln!("skipped: ffmpeg/ffprobe isn't installed");
        return;
    }
    let (mut e, ..) = lamp();
    let dir = scratch("video");
    let out = dir.join("Desk lamp.mp4");
    let before = serde_json::to_string(&e.model).unwrap();
    let undo_before = e.undo_depth();
    let r = run(&mut e, json!({"cmd":"anim_render","path":out,"width":64,"height":48,"samples":1,"bounces":2,"denoise":false,"camera":{"eye":[4.0,-4.0,2.5],"target":[0.5,0.5,1.0]}}));
    assert_eq!(r["frames"], 97);
    assert_eq!(r["fps"], 24.0);
    let (end, seen) = wait(&mut e, "anim_render_status", Duration::from_secs(300));
    assert_eq!(end["error"], Value::Null, "{end}");
    assert_eq!(end["saved"], json!(out), "{end}");
    assert_eq!((end["done"].clone(), end["total"].clone()), (json!(97), json!(97)));
    assert!(seen.windows(2).all(|w| w[0] <= w[1]));
    assert!(out.is_file());
    let s = probe(&out);
    assert_eq!(s["codec_name"], "h264");
    assert_eq!(s["pix_fmt"], "yuv420p");
    assert_eq!(s["nb_read_frames"], "97");
    assert_eq!(s["r_frame_rate"], "24/1");
    let secs: f64 = s["duration"].as_str().unwrap().parse().unwrap();
    assert!((secs - 97.0 / 24.0).abs() < 0.1, "{secs}");
    assert_eq!(before, serde_json::to_string(&e.model).unwrap());
    assert_eq!(undo_before, e.undo_depth(), "no undo step");
    // the preview is the newest frame, and only comes while it is newer than what the page has
    let again = run(&mut e, json!({"cmd":"anim_render_status","have":97}));
    assert!(again.get("preview").is_none());
    let fresh = run(&mut e, json!({"cmd":"anim_render_status","have":0}));
    assert!(fresh["preview"].as_str().unwrap().starts_with("data:image/png;base64,"));
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn stop_leaves_no_video_and_a_frame_range_and_rate_are_honoured() {
    let (mut e, ..) = lamp();
    let dir = scratch("stop");
    let out = dir.join("stopped.mp4");
    run(&mut e, json!({"cmd":"anim_render","path":out,"width":320,"height":240,"samples":8,"start":0,"end":96}));
    std::thread::sleep(Duration::from_millis(300));
    run(&mut e, json!({"cmd":"anim_render_stop"}));
    let (end, _) = wait(&mut e, "anim_render_status", Duration::from_secs(60));
    assert_eq!(end["stopped"], true, "{end}");
    assert!(end.get("saved").is_none());
    assert!(!out.exists(), "a stopped render leaves no .mp4");
    // fps and a frame range: frames 24..=47 at 12 fps is 24 frames
    let r = run(&mut e, json!({"cmd":"anim_render","path":dir.join("b.mp4"),"width":32,"height":32,"samples":1,"fps":12,"start":24,"end":47}));
    assert_eq!((r["frames"].clone(), r["fps"].clone()), (json!(24), json!(12.0)));
    run(&mut e, json!({"cmd":"anim_render_stop"}));
    wait(&mut e, "anim_render_status", Duration::from_secs(60));
    assert!(!dir.join("b.mp4").exists());
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn frames_can_be_saved_as_pictures() {
    let (mut e, ..) = lamp();
    let dir = scratch("frames");
    run(&mut e, json!({"cmd":"anim_render","path":dir.join("v.mp4"),"width":32,"height":32,"samples":1,"start":0,"end":3}));
    wait(&mut e, "anim_render_status", Duration::from_secs(120));
    let r = run(&mut e, json!({"cmd":"anim_render_frames","folder":dir.join("pngs")}));
    assert_eq!(r["frames"], 4);
    assert!(dir.join("pngs/frame_00004.png").is_file());
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn blender_frame_lines_are_read() {
    let mut p = sketchcraft::blender::Progress::default();
    sketchcraft::blender::read_line(&mut p, "SKETCHCRAFT: frame 36 of 97");
    assert_eq!((p.frame, p.frames), (36, 97));
}

#[test]
fn blender_gets_the_animation_as_keyframes_and_writes_the_mp4() {
    let Some(blender) = sketchcraft::blender::find(None) else {
        eprintln!("skipped: Blender isn't installed");
        return;
    };
    if !have("ffprobe") {
        eprintln!("skipped: ffprobe isn't installed");
        return;
    }
    let (mut e, ..) = lamp();
    let dir = scratch("blender");
    let out = dir.join("lamp-blender.mp4");
    let r = run(&mut e, json!({"cmd":"render_blender","blender":blender,"width":161,"height":97,"samples":2,"video":out,"start":0,"end":96,"camera":{"eye":[4.0,-4.0,2.5],"target":[0.5,0.5,1.0]}}));
    assert_eq!(r["started"], true);
    let (end, _) = wait(&mut e, "blender_status", Duration::from_secs(600));
    assert_eq!(end["error"], Value::Null, "{end}");
    assert_eq!(end["video"], json!(out), "{end}");
    assert_eq!(end["frames"], 97);
    let s = probe(&out);
    assert_eq!(s["codec_name"], "h264");
    assert_eq!(s["nb_read_frames"], "97");
    assert_eq!(s["width"], 160, "even size");
    let secs: f64 = s["duration"].as_str().unwrap().parse().unwrap();
    assert!((secs - 97.0 / 24.0).abs() < 0.1, "{secs}");
    std::fs::remove_dir_all(&dir).ok();
}
