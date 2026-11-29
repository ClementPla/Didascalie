//! Keypoints placed in the editor: per frame, label and user, a list of
//! [`KeypointSet`]s. A label with a keypoint template has sets of named points
//! (`slot` indexes the template); a label without one has sets of a single
//! free point. See the `keypoint_annotations` table.
//!
//! Not the registration keypoints, which are pairs between two frames
//! (`keypoint_pairs`).

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::State;
use ts_rs::TS;

use crate::storage::{queries, DbState};
use crate::utils::error::Result;
use crate::utils::AppError;

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/app/lib/generated/")]
pub struct Keypoint {
    /// Index into the label's template points; `None` for a free point.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub slot: Option<u32>,
    /// Image pixel coordinates.
    pub x: f64,
    pub y: f64,
    /// Attribute name -> value, for the attributes of the label.
    #[serde(default, skip_serializing_if = "serde_json::Map::is_empty")]
    #[ts(as = "Option<std::collections::HashMap<String, crate::types::project::AttributeValue>>", optional)]
    pub attributes: serde_json::Map<String, serde_json::Value>,
}

/// One placed set: the points of a template placed so far, or one free point.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/app/lib/generated/")]
pub struct KeypointSet {
    pub id: String,
    #[ts(type = "number")]
    pub label_id: i64,
    pub points: Vec<Keypoint>,
}

/// The current user's keypoints on a frame, every label together.
#[tauri::command]
pub fn load_keypoints(db: State<DbState>, frame_id: i64) -> Result<Vec<KeypointSet>> {
    db.with_conn(|conn| keypoints_of(conn, frame_id))
}

/// Replace the current user's keypoints of one label on a frame. No sets
/// removes the row.
#[tauri::command]
pub fn save_keypoints(
    db: State<DbState>,
    frame_id: i64,
    label_id: i64,
    sets: Vec<KeypointSet>,
) -> Result<()> {
    db.with_conn(|conn| store_keypoints(conn, frame_id, label_id, &sets))
}

pub fn keypoints_of(conn: &Connection, frame_id: i64) -> Result<Vec<KeypointSet>> {
    let mut stmt = conn.prepare(
        "SELECT sets FROM keypoint_annotations WHERE frame_id = ?1 ORDER BY label_id",
    )?;
    let rows = stmt.query_map(params![frame_id], |row| row.get::<_, String>(0))?;
    let mut out = Vec::new();
    for json in rows {
        let sets: Vec<KeypointSet> = serde_json::from_str(&json?)
            .map_err(|e| AppError::Generic(format!("Bad keypoints JSON: {e}")))?;
        out.extend(sets);
    }
    Ok(out)
}

fn store_keypoints(
    conn: &Connection,
    frame_id: i64,
    label_id: i64,
    sets: &[KeypointSet],
) -> Result<()> {
    let user = queries::current_user_id(conn)?;
    let sets: Vec<&KeypointSet> = sets.iter().filter(|s| !s.points.is_empty()).collect();
    if sets.is_empty() {
        conn.execute(
            "DELETE FROM main.keypoint_annotations
             WHERE frame_id = ?1 AND label_id = ?2 AND user_id = ?3",
            params![frame_id, label_id, user],
        )?;
        return Ok(());
    }
    if let Some(other) = sets.iter().find(|s| s.label_id != label_id) {
        return Err(AppError::Other(format!(
            "Keypoint set {} belongs to label {}, not {label_id}.",
            other.id, other.label_id
        )));
    }
    if sets.iter().flat_map(|s| &s.points).any(|p| !p.x.is_finite() || !p.y.is_finite()) {
        return Err(AppError::Other("A keypoint has no position.".into()));
    }
    conn.execute(
        "INSERT INTO main.keypoint_annotations (frame_id, label_id, user_id, sets, modified_at)
         VALUES (?1, ?2, ?3, ?4, datetime('now'))
         ON CONFLICT (frame_id, label_id, user_id) DO UPDATE SET
           sets = excluded.sets, modified_at = excluded.modified_at",
        params![frame_id, label_id, user, serde_json::to_string(&sets)?],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::project::{LabelConfig, ProjectConfig};

    fn fixture() -> Connection {
        let conn = queries::create_database(std::path::Path::new(":memory:")).unwrap();
        let config = ProjectConfig {
            name: "p".into(),
            segmentation_labels: Some(vec![LabelConfig {
                name: "hand".into(),
                color: "#ff0000".into(),
                ..Default::default()
            }]),
            ..Default::default()
        };
        queries::insert_project(&conn, &config).unwrap();
        queries::install_user_scope(&conn).unwrap();
        crate::commands::users::auto_login(&conn).unwrap();
        conn.execute_batch(
            "INSERT INTO labels (name, color) VALUES ('hand', '#ff0000');
             INSERT INTO sequences (id, name) VALUES (1, 'a');
             INSERT INTO frames (id, sequence_id, frame_index, width, height)
               VALUES (1, 1, 0, 2, 2);",
        )
        .unwrap();
        conn
    }

    fn label_id(conn: &Connection) -> i64 {
        conn.query_row("SELECT id FROM labels WHERE name = 'hand'", [], |r| r.get(0)).unwrap()
    }

    fn set(label_id: i64, points: Vec<Keypoint>) -> KeypointSet {
        KeypointSet { id: "s1".into(), label_id, points }
    }

    fn point(slot: Option<u32>, x: f64, y: f64) -> Keypoint {
        Keypoint { slot, x, y, attributes: Default::default() }
    }

    #[test]
    fn round_trips_and_empties_to_no_row() {
        let conn = fixture();
        let label = label_id(&conn);
        let mut p = point(Some(1), 1.5, 2.0);
        p.attributes.insert("occluded".into(), serde_json::Value::Bool(true));
        let sets = vec![set(label, vec![point(Some(0), 0.0, 0.0), p])];
        store_keypoints(&conn, 1, label, &sets).unwrap();
        assert_eq!(keypoints_of(&conn, 1).unwrap(), sets);

        store_keypoints(&conn, 1, label, &[set(label, vec![])]).unwrap();
        let rows: i64 = conn
            .query_row("SELECT COUNT(*) FROM main.keypoint_annotations", [], |r| r.get(0))
            .unwrap();
        assert_eq!(rows, 0);
    }

    #[test]
    fn refuses_sets_of_another_label_and_points_without_position() {
        let conn = fixture();
        let label = label_id(&conn);
        assert!(store_keypoints(&conn, 1, label, &[set(label + 1, vec![point(None, 0.0, 0.0)])])
            .is_err());
        assert!(store_keypoints(&conn, 1, label, &[set(label, vec![point(None, f64::NAN, 0.0)])])
            .is_err());
    }

    #[test]
    fn deleting_the_label_deletes_its_keypoints() {
        let conn = fixture();
        let label = label_id(&conn);
        store_keypoints(&conn, 1, label, &[set(label, vec![point(None, 1.0, 1.0)])]).unwrap();
        conn.execute("DELETE FROM labels WHERE id = ?1", params![label]).unwrap();
        assert!(keypoints_of(&conn, 1).unwrap().is_empty());
    }
}
