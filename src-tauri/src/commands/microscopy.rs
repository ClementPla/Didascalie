//! Commands for the microscopy import (see `crate::microscopy`): describe
//! files, then import the series picked from them.

use std::path::Path;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use ts_rs::TS;

use crate::commands::io::AddImagesResult;
use crate::storage::DbState;
use crate::microscopy::{self, import, MicroscopyFile, MicroscopyImport};
use crate::utils::error::{AppError, Result};

/// One file described by [`inspect_microscopy`]: its series, or why it cannot
/// be read.
#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/app/lib/generated/")]
pub struct MicroscopyInspection {
    pub path: String,
    #[ts(optional = nullable)]
    pub file: Option<MicroscopyFile>,
    #[ts(optional = nullable)]
    pub error: Option<String>,
}

/// Describe microscopy files, one at a time, away from the main thread.
#[tauri::command]
pub async fn inspect_microscopy(paths: Vec<String>) -> Result<Vec<MicroscopyInspection>> {
    tauri::async_runtime::spawn_blocking(move || {
        paths
            .into_iter()
            .map(|path| match microscopy::inspect(Path::new(&path)) {
                Ok(file) => MicroscopyInspection { path, file: Some(file), error: None },
                Err(e) => MicroscopyInspection { path, file: None, error: Some(e.to_string()) },
            })
            .collect()
    })
    .await
    .map_err(|e| AppError::Generic(e.to_string()))
}

/// The microscopy files a folder scan with `options` would take, for the
/// import dialog to describe before the scan runs.
#[tauri::command]
pub async fn find_microscopy_files(options: crate::commands::io::ScanOptions) -> Result<Vec<String>> {
    tauri::async_runtime::spawn_blocking(move || crate::commands::io::find_microscopy(&options))
        .await
        .map_err(|e| AppError::Generic(e.to_string()))?
}

/// Convert and add microscopy files to the open project, one sequence per
/// series. A file the project already holds is skipped; one that fails is
/// reported in `errors` and leaves nothing behind.
#[tauri::command]
pub async fn import_microscopy(app: AppHandle, files: Vec<MicroscopyImport>) -> Result<AddImagesResult> {
    tauri::async_runtime::spawn_blocking(move || import_files(&app.state::<DbState>(), files))
        .await
        .map_err(|e| AppError::Generic(e.to_string()))?
}

fn import_files(db: &DbState, files: Vec<MicroscopyImport>) -> Result<AddImagesResult> {
    // Who may import, and where the image folder is, before the slow part.
    let folder = db.with_conn(|conn| {
        crate::commands::users::require_admin(conn)?;
        let config = crate::storage::queries::get_project_config(conn)?;
        Ok(crate::frames::resolve_image_folder(&config))
    })?;

    let mut result = AddImagesResult::default();
    let mut prepared = Vec::new();
    for file in files {
        let path = Path::new(&file.path);
        let source = source_path(path, folder.as_deref());
        let known = db.with_conn(|conn| import::already_imported(conn, &source))?;
        if known {
            result.frames_skipped += 1;
            continue;
        }
        log::info!("[microscopy] converting {}", file.path);
        if file.series.as_ref().is_some_and(|s| s.is_empty()) {
            continue;
        }
        match import::prepare(path, &source, file.series) {
            Ok(p) => prepared.push(p),
            Err(e) => result.errors.push(format!("{}: {}", file.path, e)),
        }
    }

    db.with_conn(|conn| {
        let tx = conn.unchecked_transaction()?;
        for file in &prepared {
            tx.execute_batch("SAVEPOINT microscopy_file")?;
            match import::insert(&tx, file) {
                Ok((sequences, frames)) => {
                    tx.execute_batch("RELEASE microscopy_file")?;
                    result.sequences_created += sequences;
                    result.frames_imported += frames;
                    result.frames_embedded += frames;
                }
                Err(e) => {
                    tx.execute_batch("ROLLBACK TO microscopy_file; RELEASE microscopy_file")?;
                    result.errors.push(format!("{}: {}", file.source_path, e));
                }
            }
        }
        tx.commit()?;
        Ok(())
    })?;
    Ok(result)
}

/// Where the conversion of referenced microscopy frames stands, sent as the
/// `microscopy-progress` event before each frame and once at the end.
#[derive(Serialize, Debug, Clone, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/app/lib/generated/")]
pub struct ReferencedProgress {
    /// Frames finished so far, out of `total`.
    pub done: usize,
    pub total: usize,
    /// The file being converted.
    #[ts(optional)]
    pub current: Option<String>,
}

/// What [`prepare_referenced_frames`] did.
#[derive(Serialize, Debug, Default, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/app/lib/generated/")]
pub struct ReferencedPreparation {
    /// Frames that were converted or given a display.
    pub prepared: usize,
    /// One line per frame that could not be read: its file and why.
    pub errors: Vec<String>,
    /// Another project was opened before the end.
    pub interrupted: bool,
}

/// Convert, one after the other, the frames of the open project that refer
/// to a microscopy file and have no plane in the cache yet, and give their
/// sequences the file's channel display. Run after opening a project: the
/// first look at such a frame otherwise waits for its conversion, and many
/// at once (the gallery) look frozen. Frames read meanwhile are converted
/// once only (see `native::read_referenced`).
#[tauri::command]
pub async fn prepare_referenced_frames(app: AppHandle) -> Result<ReferencedPreparation> {
    tauri::async_runtime::spawn_blocking(move || {
        prepare_referenced(&app.state::<DbState>(), |progress| {
            let _ = app.emit("microscopy-progress", progress);
        })
    })
    .await
    .map_err(|e| AppError::Generic(e.to_string()))?
}

pub(crate) fn prepare_referenced(
    db: &DbState,
    emit: impl Fn(ReferencedProgress),
) -> Result<ReferencedPreparation> {
    use crate::microscopy::native::{self, FrameSource};

    // The project, by its file: ids restart at 1 in every project, so the
    // pass stops when another one is opened.
    let project = |db: &DbState| db.with_conn(|conn| Ok(conn.path().map(str::to_string)));
    let opened = project(db)?;

    let frames = db.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT f.id, f.width, f.height,
                    EXISTS (SELECT 1 FROM sequence_display d WHERE d.sequence_id = f.sequence_id)
             FROM frames f JOIN frame_sources s ON s.frame_id = f.id
             WHERE f.embedded_data IS NULL
             ORDER BY f.id",
        )?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, u32>(1)?, r.get::<_, u32>(2)?, r.get::<_, bool>(3)?)))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        let mut frames = Vec::new();
        for (id, width, height, has_display) in rows {
            let Some(source) = FrameSource::load(conn, id)? else { continue };
            let path = native::resolve(conn, db, &source.source_path).ok();
            frames.push((id, width, height, has_display, source, path));
        }
        Ok(frames)
    })?;
    // The files are looked at away from the connection's lock: a network
    // share or a sleeping drive can take a while to answer.
    let pending: Vec<(i64, String)> = frames
        .into_iter()
        .filter(|(_, width, height, has_display, source, path)| {
            !has_display
                || !path.as_deref().is_some_and(|p| native::is_converted(p, source, *width, *height))
        })
        .map(|(id, _, _, _, source, _)| (id, source.source_path))
        .collect();

    let total = pending.len();
    let mut result = ReferencedPreparation::default();
    for (done, (frame_id, file)) in pending.into_iter().enumerate() {
        if project(db).ok().flatten() != opened {
            result.interrupted = true;
            return Ok(result);
        }
        emit(ReferencedProgress { done, total, current: Some(file.clone()) });
        match crate::frames::read_frame_bytes(db, frame_id) {
            Ok(_) => result.prepared += 1,
            Err(e) => result.errors.push(format!("{file}: {e}")),
        }
    }
    if total > 0 {
        emit(ReferencedProgress { done: total, total, current: None });
    }
    Ok(result)
}

/// How the project names a file: relative to its image folder when inside it,
/// else absolute. Separators as a folder scan writes them, so both routes
/// recognise a file already imported.
fn source_path(path: &Path, folder: Option<&Path>) -> String {
    let absolute = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    folder
        .and_then(|f| std::fs::canonicalize(f).ok())
        .and_then(|f| absolute.strip_prefix(&f).ok().map(|r| r.to_string_lossy().to_string()))
        .unwrap_or_else(|| path.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A project whose image folder is `folder`, with one frame per
    /// `(file, width, height)` that refers to the file's first plane.
    fn referencing(folder: &Path, frames: &[(&str, u32, u32)]) -> DbState {
        let conn = crate::storage::queries::create_database(Path::new(":memory:")).unwrap();
        let config = crate::types::project::ProjectConfig {
            input_folder: Some(folder.to_string_lossy().to_string()),
            ..Default::default()
        };
        conn.execute(
            "INSERT OR REPLACE INTO project (id, config) VALUES (1, ?1)",
            [serde_json::to_string(&config).unwrap()],
        )
        .unwrap();
        for (i, (file, width, height)) in frames.iter().enumerate() {
            let id = i as i64 + 1;
            conn.execute("INSERT INTO sequences (id, name) VALUES (?1, ?2)", rusqlite::params![id, file])
                .unwrap();
            conn.execute(
                "INSERT INTO frames (id, sequence_id, frame_index, relative_path, width, height)
                 VALUES (?1, ?1, 0, ?2, ?3, ?4)",
                rusqlite::params![id, format!("{file}#s0/t0/z0"), width, height],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO frame_sources (frame_id, source_path, series, level, t, z, channels)
                 VALUES (?1, ?2, 0, 0, 0, 0, '[0,1]')",
                rusqlite::params![id, file],
            )
            .unwrap();
        }
        let db = DbState::new();
        db.set(conn);
        db
    }

    #[test]
    fn a_project_without_referenced_frames_has_nothing_to_prepare() {
        let db = referencing(&std::env::temp_dir(), &[]);
        let events = std::cell::RefCell::new(Vec::new());
        let result = prepare_referenced(&db, |p| events.borrow_mut().push(p)).unwrap();
        assert_eq!((result.prepared, result.errors.len(), result.interrupted), (0, 0, false));
        assert!(events.borrow().is_empty(), "nothing is shown when nothing runs");
    }

    #[test]
    fn a_missing_file_is_reported_and_the_others_go_on() {
        let db = referencing(&std::env::temp_dir(), &[("nowhere/a.czi", 4, 4), ("nowhere/b.czi", 4, 4)]);
        let events = std::cell::RefCell::new(Vec::new());
        let result = prepare_referenced(&db, |p| events.borrow_mut().push(p)).unwrap();
        assert_eq!(result.prepared, 0);
        assert_eq!(result.errors.len(), 2, "{:?}", result.errors);
        assert!(result.errors[0].starts_with("nowhere/a.czi: "));
        let events = events.borrow();
        let steps: Vec<_> = events.iter().map(|p| (p.done, p.total, p.current.clone())).collect();
        assert_eq!(
            steps,
            [(0, 2, Some("nowhere/a.czi".into())), (1, 2, Some("nowhere/b.czi".into())), (2, 2, None)]
        );
    }

    /// Converts a real file, gives its sequence the file's channels, and has
    /// nothing left to do the second time. Needs the reader and a two-channel
    /// file: `DIDASCALIE_TEST_MICROSCOPY=<file> cargo test --lib prepares -- --ignored`.
    #[test]
    #[ignore]
    fn the_pass_prepares_referenced_frames_once() {
        let file = std::path::PathBuf::from(std::env::var("DIDASCALIE_TEST_MICROSCOPY").unwrap());
        let series = microscopy::inspect(&file).unwrap().series.remove(0);
        let name = file.file_name().unwrap().to_string_lossy().to_string();
        let db = referencing(file.parent().unwrap(), &[(&name, series.width, series.height)]);

        let result = prepare_referenced(&db, |_| {}).unwrap();
        assert_eq!((result.prepared, result.errors.len()), (1, 0), "{:?}", result.errors);
        let display = db
            .with_conn(|conn| crate::storage::queries::load_display_settings(conn, 1))
            .unwrap()
            .expect("the sequence has a display");
        let display: crate::pixels::display::DisplaySettings = serde_json::from_str(&display).unwrap();
        assert_eq!(display.channels.len(), 2);

        let again = prepare_referenced(&db, |_| panic!("nothing left to show")).unwrap();
        assert_eq!(again.prepared, 0);
    }

    #[test]
    fn files_inside_the_image_folder_are_relative() {
        let root = std::env::temp_dir().join("didascalie_microscopy_source_path");
        std::fs::create_dir_all(root.join("run")).unwrap();
        let file = root.join("run").join("plate.czi");
        std::fs::write(&file, b"x").unwrap();
        assert_eq!(source_path(&file, Some(&root)), Path::new("run").join("plate.czi").to_string_lossy());
        let elsewhere = std::env::temp_dir().join("didascalie_microscopy_elsewhere");
        std::fs::create_dir_all(&elsewhere).unwrap();
        assert_eq!(source_path(&file, Some(&elsewhere)), file.to_string_lossy());
        assert_eq!(source_path(&file, None), file.to_string_lossy());
    }
}
