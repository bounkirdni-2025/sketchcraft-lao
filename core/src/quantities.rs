//! What is in the model, object by object: face area, edge length and the volume of solids. The Quantities plugin
//! groups these by tag, material, component or top-level group and prices them; this is only the measuring, read-only,
//! in one pass over the model's world geometry (components and nested groups expanded, hidden things left out).

use crate::components::WFace;
use crate::model::{Id, Model};
use anyhow::{bail, Result};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

/// Most objects one report carries (the rest are counted in `truncated`).
const MAX_OBJECTS: usize = 50_000;

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Key {
    Group(Id),
    Inst(Id),
    Loose,
}

#[derive(Default)]
struct Obj {
    tag: Option<String>,
    area: f64,
    faces: usize,
    by_material: BTreeMap<String, f64>,
    edge_length: f64,
    edges: usize,
}

/// `ids`: groups and component placements to measure (a group takes everything inside it); empty: the whole model.
pub fn report(m: &Model, ids: &[Id]) -> Result<Value> {
    let (mut sel_groups, mut sel_insts) = (BTreeSet::new(), BTreeSet::new());
    for id in ids {
        if m.groups.contains_key(id) {
            sel_groups.extend(m.subtree(*id));
        } else if m.instances.contains_key(id) {
            sel_insts.insert(*id);
        } else if !m.faces.contains_key(id) && !m.edges.contains_key(id) {
            bail!("{id} is not a group or a component");
        }
    }
    let selecting = !sel_groups.is_empty() || !sel_insts.is_empty();
    let wanted = |k: Key| {
        !selecting
            || match k {
                Key::Group(g) => sel_groups.contains(&g),
                Key::Inst(i) => sel_insts.contains(&i) || m.instances.get(&i).and_then(|x| x.parent).is_some_and(|p| sel_groups.contains(&p)),
                Key::Loose => false,
            }
    };

    let faces = m.world_faces();
    let edges = m.world_edges();
    let mut objs: BTreeMap<Key, Obj> = BTreeMap::new();
    let mut face_ix: BTreeMap<Key, Vec<usize>> = BTreeMap::new();
    for (i, f) in faces.iter().enumerate() {
        let key = if f.face.is_some() { f.group.map_or(Key::Loose, Key::Group) } else { Key::Inst(f.owner) };
        if !wanted(key) {
            continue;
        }
        let a = crate::geom::area(&f.outer) - f.holes.iter().map(|h| crate::geom::area(h)).sum::<f64>();
        let o = objs.entry(key).or_default();
        o.area += a;
        o.faces += 1;
        *o.by_material.entry(f.material.clone().unwrap_or_default()).or_insert(0.0) += a;
        if o.tag.is_none() {
            o.tag = f.tag.as_ref().map(|t| t.to_string());
        }
        face_ix.entry(key).or_default().push(i);
    }
    for e in &edges {
        if e.soft {
            continue;
        }
        let key = if e.path.is_empty() { m.edges.get(&e.owner).and_then(|x| x.group).map_or(Key::Loose, Key::Group) } else { Key::Inst(e.owner) };
        if !wanted(key) {
            continue;
        }
        let o = objs.entry(key).or_default();
        o.edge_length += e.a.distance(e.b);
        o.edges += 1;
        if o.tag.is_none() {
            o.tag = e.tag.clone();
        }
    }

    let mut scratch = m.clone();
    let total = objs.len();
    let mut out = Vec::new();
    for (key, o) in objs.into_iter().take(MAX_OBJECTS) {
        let (kind, id, name, component, top) = match key {
            Key::Group(g) => {
                let name = m.groups.get(&g).map(|x| x.name.clone()).filter(|n| !n.is_empty()).unwrap_or_else(|| "Group".into());
                let root = m.ancestors(Some(g)).last().copied().unwrap_or(g);
                let top = m.groups.get(&root).map(|x| x.name.clone()).filter(|n| !n.is_empty()).unwrap_or_else(|| "Group".into());
                ("group", Some(g), name, None, top)
            }
            Key::Inst(i) => {
                let inst = &m.instances[&i];
                let def = m.definitions.get(&inst.def).map(|d| d.name.clone()).filter(|n| !n.is_empty()).unwrap_or_else(|| "Component".into());
                let name = if inst.name.is_empty() { def.clone() } else { inst.name.clone() };
                let top = match m.ancestors(inst.parent).last().and_then(|g| m.groups.get(g)) {
                    Some(g) if !g.name.is_empty() => g.name.clone(),
                    Some(_) => "Group".into(),
                    None => name.clone(),
                };
                ("component", Some(i), name, Some(def), top)
            }
            Key::Loose => ("loose", None, "Loose geometry".to_string(), None, "Loose geometry".to_string()),
        };
        // the volume of a solid only: anything open, or without faces, has none
        let volume = match (key, face_ix.get(&key)) {
            (Key::Loose, _) | (_, None) => None,
            (k, Some(ix)) => {
                let id = match k {
                    Key::Group(g) => g,
                    Key::Inst(i) => i,
                    Key::Loose => unreachable!(),
                };
                let fs: Vec<&WFace> = ix.iter().map(|&i| &faces[i]).collect();
                crate::csg::solid_info_of(&mut scratch, id, &fs)
            }
        };
        out.push(json!({
            "id": id, "kind": kind, "name": name, "component": component, "tag": o.tag, "top": top,
            "area": o.area, "faces": o.faces, "materials": o.by_material,
            "edge_length": o.edge_length, "edges": o.edges,
            "solid": volume.is_some(), "volume": volume.map(f64::abs),
        }));
    }
    Ok(json!({"objects": out, "units": m.units, "truncated": total.saturating_sub(MAX_OBJECTS), "selected": selecting}))
}
