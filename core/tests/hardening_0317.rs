//! Hardening for 0.3.17: a placed component stays inside what the model can hold, a frame range from a file is counted
//! safely, and a long list of unpriced materials makes a short note.
use serde_json::{json, Value};
use sketchcraft::Engine;

fn run(e: &mut Engine, v: Value) -> Value {
    e.exec_json(&v.to_string())
}

#[test]
fn place_many_refuses_a_spot_that_would_leave_the_model_past_its_limits() {
    let mut e = Engine::new();
    run(&mut e, json!({"cmd":"rect","from":[0,0,0],"to":[1,1,0]}));
    let r = run(&mut e, json!({"cmd":"faces"}));
    assert_eq!(r["ok"], true);
    let g = run(&mut e, json!({"cmd":"begin_group","name":"Box"}));
    let f = run(&mut e, json!({"cmd":"rect","from":[0,0,0],"to":[1,1,0]}));
    run(&mut e, json!({"cmd":"pushpull","face":f["face"],"distance":1}));
    run(&mut e, json!({"cmd":"end_group"}));
    let c = run(&mut e, json!({"cmd":"make_component","ids":[g["group"]],"name":"Part"}));
    assert_eq!(c["ok"], true, "{c}");
    let ok = run(&mut e, json!({"cmd":"place_many","component":"Part","spots":[{"at":[5,5,0]}]}));
    assert_eq!(ok["ok"], true, "{ok}");
    let big = run(&mut e, json!({"cmd":"place_many","component":"Part","spots":[{"at":[1e9,1e9,1e9],"scale":1e9}]}));
    assert_eq!(big["ok"], false, "{big}");
    assert!(big["error"].as_str().unwrap().contains("largest size"), "{big}");
}
