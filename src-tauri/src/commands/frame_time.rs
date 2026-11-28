//! Time spent annotating: seconds per frame and per user, counted by the
//! frontend while the editor is in use and added here. See the `frame_time`
//! table.

use rusqlite::{params, Connection};
use serde::Deserialize;
use tauri::State;
use ts_rs::TS;

use crate::storage::{queries, DbState};
use crate::utils::error::Result;

/// The most one report may add to a frame. The frontend reports every few
/// seconds; anything larger is a clock jump, not work.
const MAX_SECONDS_PER_REPORT: f64 = 600.0;

#[derive(Deserialize, Debug, Clone, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/app/lib/generated/")]
pub struct FrameTimeEntry {
    #[ts(type = "number")]
    pub frame_id: i64,
    pub seconds: f64,
}

/// Add time to frames, for the logged-in user. Entries for frames that no
/// longer exist, and non-positive or non-finite amounts, are skipped.
#[tauri::command]
pub fn add_frame_time(db: State<DbState>, entries: Vec<FrameTimeEntry>) -> Result<()> {
    db.with_conn(|conn| add_time(conn, &entries))
}

fn add_time(conn: &Connection, entries: &[FrameTimeEntry]) -> Result<()> {
    let user = queries::current_user_id(conn)?;
    let mut stmt = conn.prepare(
        "INSERT INTO main.frame_time (frame_id, user_id, seconds, modified_at)
         SELECT ?1, ?2, ?3, datetime('now')
         WHERE EXISTS (SELECT 1 FROM frames WHERE id = ?1)
         ON CONFLICT (frame_id, user_id) DO UPDATE SET
           seconds = seconds + excluded.seconds,
           modified_at = excluded.modified_at",
    )?;
    for entry in entries {
        if !entry.seconds.is_finite() || entry.seconds <= 0.0 {
            continue;
        }
        let seconds = entry.seconds.min(MAX_SECONDS_PER_REPORT);
        stmt.execute(params![entry.frame_id, user, seconds])?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::project::ProjectConfig;

    fn fixture() -> Connection {
        let conn = queries::create_database(std::path::Path::new(":memory:")).unwrap();
        let config = ProjectConfig { name: "p".into(), ..Default::default() };
        queries::insert_project(&conn, &config).unwrap();
        queries::install_user_scope(&conn).unwrap();
        crate::commands::users::auto_login(&conn).unwrap();
        conn.execute_batch(
            "INSERT INTO sequences (id, name) VALUES (1, 'a');
             INSERT INTO frames (id, sequence_id, frame_index, width, height)
               VALUES (1, 1, 0, 2, 2), (2, 1, 1, 2, 2);",
        )
        .unwrap();
        conn
    }

    fn seconds(conn: &Connection, frame_id: i64) -> Option<f64> {
        conn.query_row(
            "SELECT seconds FROM frame_time WHERE frame_id = ?1",
            params![frame_id],
            |r| r.get(0),
        )
        .ok()
    }

    fn entry(frame_id: i64, seconds: f64) -> FrameTimeEntry {
        FrameTimeEntry { frame_id, seconds }
    }

    #[test]
    fn reports_add_up() {
        let conn = fixture();
        add_time(&conn, &[entry(1, 12.5)]).unwrap();
        add_time(&conn, &[entry(1, 7.5), entry(2, 3.0)]).unwrap();
        assert_eq!(seconds(&conn, 1), Some(20.0));
        assert_eq!(seconds(&conn, 2), Some(3.0));
    }

    #[test]
    fn skips_bad_amounts_and_missing_frames_and_caps_jumps() {
        let conn = fixture();
        add_time(
            &conn,
            &[entry(1, -4.0), entry(1, f64::NAN), entry(99, 5.0), entry(2, 1e9)],
        )
        .unwrap();
        assert_eq!(seconds(&conn, 1), None);
        assert_eq!(seconds(&conn, 99), None);
        assert_eq!(seconds(&conn, 2), Some(MAX_SECONDS_PER_REPORT));
    }
}
