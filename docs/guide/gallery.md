# The gallery and review

The gallery lists the sequences of the project, with their progress.

<!-- SCREENSHOT: the gallery in grid view with a few items selected and the batch
     actions visible. -->

## Opening a sequence

Double-click a sequence to open it in the editor. Each sequence also has buttons
to:

- open it in the [inspector](inspect.md), which plays it with its masks;
- open the [registration view](registration.md) (**Pair keypoints**), for
  sequences with at least two frames.

Hovering over a sequence with several frames previews them in its thumbnail.

## Finding sequences

- **Search** by sequence name.
- **Status**: not started, in progress or reviewed.
- **Frame count**, to keep only long or short sequences.
- **Keypoints**, to keep sequences with or without keypoints.

Sequences can be sorted by name, number of frames, progress or time spent, and
shown as a grid or a list.

The sort order, the layout and the thumbnail size are remembered. Filters are
reset when you open another project.

## Time spent

Didascalie counts the time you spend on each frame in the editor. In the list
layout each sequence shows its total, and the footer adds up the sequences
listed, so filtering on "Reviewed" gives the time those took.

Time counts only while a frame is open in the editor, the window has focus, and
you have moved the mouse, scrolled or pressed a key in the last minute. A frame
left open during a break stops counting after a minute. Time is kept per
account, like the rest of your work, and stored in the project file
(`frame_time` table: seconds per frame and per account).

## Review status

| Status | Meaning |
| --- | --- |
| Not started | No annotation |
| In progress | Has annotations, not fully reviewed |
| Reviewed | Checked |

Only reviewed frames are used to train a model. Mark a frame reviewed when you
are satisfied with its labels.

In a project with [several accounts](multi-user.md), the status is yours: the
gallery shows what *you* have annotated and reviewed, and marking a frame
reviewed says nothing about the other annotators. The review mark is also what
[inter-grader agreement](multi-user.md#which-frames-are-compared) relies on to
know that you have finished a frame, including one you left empty on purpose.

A frame is marked reviewed from the editor, with the review button or by saving
with ++ctrl+s++. In the gallery, the review button of a sequence marks all its
frames, and **Mark as reviewed** does the same for the selection. Both can be
undone with **Mark as not reviewed**.

## Acting on several sequences

Click sequences to select them. ++shift++ + click selects a range, and
**Select all** takes everything that matches the current filters.

With a selection you can:

- **Mark as reviewed** or **not reviewed**;
- **Inspect side by side**, with up to six sequences;
- apply a classification, as described below.

### Batch classification

If the project has classification tasks, choose the classes above the gallery
and click **Apply**. Every frame of the selected sequences gets them.

This is quicker than opening each image when most of a dataset shares a class.

## Refreshing

**Refresh** reloads the list; with auto-refresh on, the gallery reloads every few
seconds, which is useful while a script writes to the project.
