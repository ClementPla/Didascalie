# Import and export

## Importing

Images are imported from a folder when the project is created, and more can be
added later. Options at import time:

- the **formats** to take: images, videos and microscopy files, as whole groups
  or one format at a time
  ([supported files](projects.md#supported-files));
- a **filename pattern**, a regular expression that narrows those files (`.*`,
  the default, takes any name);
- **recursive**, to walk subdirectories;
- **folders as sequences**, so each subdirectory becomes a sequence;
- **embed or reference** the image data
  ([which to pick](projects.md#embedded-or-referenced-images)).

Videos are imported too, each as one sequence; see
[Videos](projects.md#videos). Microscopy files are converted, after a dialog
where you choose their series, channels, slices and time points; see
[Microscopy files](projects.md#microscopy-files).

To continue a partially labelled dataset, import its annotations in **COCO** or
**YOLO** layout with **Import annotations…** on the start page. Frames are
matched to the project's images by filename, and labels the project does not
have are created.

## Exporting

**Export** (:material-file-export: in the top bar) writes the annotations as mask
images (**Didascalie masks**), or in **COCO** or **YOLO** layout, for every frame
or only reviewed ones.

Keypoints and attribute values are not exported yet: they stay in the project
file (`keypoint_annotations`, and each shape's `attributes`), where the
[Python library](../python.md) or any SQLite reader can get them.

## With several accounts

In a project with [several accounts](multi-user.md), import and export work on
the account you are signed in with:

- **Export** writes your annotations, and "reviewed only" means reviewed by you.
  To export another annotator's work, sign in as them.
- **Imported annotations** become yours.
- **Import annotations…** on the start page runs before anyone has signed in. It
  works on a project with a single account without a password; on any other
  project it stops with "Nobody is logged in".

## Or skip the UI

The companion Python library reads and writes `.dida` files directly, including
COCO and YOLO conversion. Prefer it for anything scripted or repeated. See
[Python library](../python.md).

!!! note "DICOM and NIfTI"
    Not supported yet. The formats that are supported are listed under
    [Supported files](projects.md#supported-files).
