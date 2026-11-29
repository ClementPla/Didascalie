"""Build the Didascalie example projects from small subsets of public datasets.

Usage: python build_examples.py <download_dir> <output_dir> [name ...]

Downloads what is missing into <download_dir> (about 1 GB), then writes one
.dida file per example into <output_dir>. Names: fundus, graders, skin, nuclei,
registration, laparoscopy, echo, landmarks, brain, liver, galaxies (all of them
when none is given).

requires the following packages, which are not needed to run Didascalie itself:
    pip install numpy pyarrow Pillow nibabel h5py hdf5plugin huggingface_hub

pydidascalie needs a separate installation, see the README.
"""

import glob
import io
import json
import os
import sys
import zipfile

import numpy as np
import pyarrow.parquet as pq
from PIL import Image

from didascalie import DidascalieProject, Label, ProjectConfig, VectorShape

HF, OUT = sys.argv[1], sys.argv[2]
ONLY = set(sys.argv[3:])
MAX_SAMPLES = 20


BRATS_REPO = "MedOtter/brats2023-gli-dataset"
BRATS_FOLDER = "ASNR-MICCAI-BraTS2023-GLI-Challenge-TrainingData"
# The last two are the same patient at two time points.
BRATS_CASES = ["BraTS-GLI-00060-000", "BraTS-GLI-00036-000", "BraTS-GLI-00036-001"]
BRATS_SCANS = {"t1c": "T1c", "t2f": "FLAIR"}
LIVER_CASES = ["hepaticvessel_100", "hepaticvessel_128", "hepaticvessel_422"]


def fetch(key):
    """Download the files one example needs, unless they are already there."""
    from huggingface_hub import HfFileSystem, hf_hub_download, snapshot_download

    def get(repo, filename, folder):
        hf_hub_download(repo, filename, repo_type="dataset", local_dir=f"{HF}/{folder}")

    if key == "fundus":
        get("tyluan/FIVES", "data/test-00000-of-00001.parquet", "fives")
    elif key == "graders":
        get("MedOtter/CHASE_DB1", "data/train-00000-of-00001.parquet", "chase")
    elif key == "skin":
        get("MedOtter/ISIC2017", "data/train-00000-of-00030.parquet", "isic")
    elif key == "registration":
        get("MedOtter/COph100", "data/test-00000-of-00001.parquet", "coph")
    elif key == "nuclei":
        get("RationAI/PanNuke", "data/fold2-00000-of-00001.parquet", "pannuke")
    elif key in ("echo", "landmarks"):
        snapshot_download(
            "zeahub/camus-sample", repo_type="dataset", local_dir=f"{HF}/camus"
        )
    elif key == "brain":
        for case in BRATS_CASES:
            for kind in ("seg", *BRATS_SCANS):
                get(BRATS_REPO, f"{BRATS_FOLDER}/{case}/{case}-{kind}.nii.gz", "brats")
    elif key == "liver":
        for case in LIVER_CASES:
            for folder in ("imagesTr", "labelsTr"):
                get("MedOtter/msd-hepatic-vessel", f"{folder}/{case}.nii.gz", "hv")
    elif key == "galaxies":
        get("mwalmsley/gz2", "tiny/test-00000-of-00001.parquet", "gz2")
    elif key == "laparoscopy" and not os.path.exists(f"{HF}/cholec_names.txt"):
        # The archive is 3 GB: only its index is read here, and the frames of
        # the chosen clips are fetched by range requests later.
        with HfFileSystem().open(
            "datasets/minwoosun/CholecSeg8k/data/CholecSeg8k.zip"
        ) as fh:
            names = zipfile.ZipFile(fh).namelist()
        with open(f"{HF}/cholec_names.txt", "w") as out:
            out.write("\n".join(names))


def png(b):
    return Image.open(io.BytesIO(b))


def create(filename, name, labels, tasks=None, instances=False):
    """New embedded project with its labels and multiclass tasks declared."""
    config = ProjectConfig(
        name=name,
        images_embedded=True,
        instance_segmentation_enabled=instances,
        # Listed in the config as the application does; the library then keeps
        # the list in step with the labels added below.
        segmentation_labels=[],
    )
    project = DidascalieProject.create(
        os.path.join(OUT, filename), name=name, config=config, overwrite=True
    )
    for i, (label, color) in enumerate(labels):
        project.add_label(Label(name=label, color=color, sort_order=i))
    for task, classes in (tasks or {}).items():
        project.add_classification_task(task, classes)
    return project


def finish(project):
    """Mark the annotated frames reviewed and close the project."""
    with project.bulk():
        for _, frame in project.iter_frames():
            if project.get_annotations_for_frame(frame.id):
                project.set_frame_reviewed(frame.id)
    stats = project.get_statistics()
    project.close()
    return stats


# --------------------------------------------------------------------------
# Several graders
# --------------------------------------------------------------------------


def graders():
    """CHASE_DB1: fundus photographs of children, with the vessels traced
    independently by two human observers. Each observer is an account, so the
    inter-grader page has something real to compare."""
    filename = "fundus_vessels_two_graders.dida"
    project = create(filename, "Fundus vessels, two graders (CHASE_DB1)", [("vessels", "#00E5FF")])
    rows = pq.ParquetFile(f"{HF}/chase/data/train-00000-of-00001.parquet").read().to_pylist()
    rows = sorted(rows, key=lambda r: r["image_id"])[:MAX_SAMPLES]

    second = {}
    for row in rows:
        frame_id = project.import_with_masks(
            png(row["image"]["bytes"]).convert("RGB"),
            {"vessels": np.array(png(row["mask"]["bytes"])) > 0},
            sequence_name=row["image_id"],
        )
        second[frame_id] = np.array(png(row["mask_2ndHO"]["bytes"])) > 0
    # Accounts need the layout of the releases that have them: the first
    # observer gets what was imported above, the second one their own masks.
    project.enable_user_accounts("First observer")
    project.set_user(project.add_user("Second observer").id)
    label_id = project.get_label_by_name("vessels").id
    with project.bulk():
        for frame_id, mask in second.items():
            project.add_annotation(frame_id, label_id, mask)
    project.set_user("First observer")
    return finish_all_users(project)


def finish_all_users(project):
    """`finish`, for every account of the project; the statistics returned are
    the first account's."""
    current = project.user
    for user in project.get_users():
        if user.id != current.id:
            project.set_user(user.id)
            with project.bulk():
                for _, frame in project.iter_frames():
                    if project.get_annotations_for_frame(frame.id):
                        project.set_frame_reviewed(frame.id)
    project.set_user(current.id)
    return finish(project)


# --------------------------------------------------------------------------
# Single images
# --------------------------------------------------------------------------


def fundus():
    """FIVES: fundus photographs with vessel masks, five per diagnosis."""
    names = {
        "A": "AMD",
        "D": "Diabetic retinopathy",
        "G": "Glaucoma",
        "N": "Normal",
    }
    project = create(
        "fundus_vessels.dida",
        "Fundus vessels (FIVES)",
        [("vessels", "#00E5FF")],
        {"diagnosis": list(names.values())},
    )
    pf = pq.ParquetFile(f"{HF}/fives/data/test-00000-of-00001.parquet")
    ids = pf.read(columns=["image_id"]).column("image_id").to_pylist()
    per_class = MAX_SAMPLES // len(names)
    wanted, seen = set(), {k: 0 for k in names}
    for i, image_id in sorted(enumerate(ids), key=lambda p: int(p[1].split("_")[1])):
        k = image_id.split("_")[-1]
        if seen[k] < per_class:
            seen[k] += 1
            wanted.add(i)
    offset = 0
    for g in range(pf.metadata.num_row_groups):
        rows = pf.read_row_group(g).to_pylist()
        for j, row in enumerate(rows):
            if offset + j not in wanted:
                continue
            mask = np.array(png(row["mask"]["bytes"]).convert("L")) > 127
            project.import_with_masks(
                png(row["image"]["bytes"]).convert("RGB"),
                {"vessels": mask},
                sequence_name=row["image_id"],
                classification={"diagnosis": [names[row["image_id"].split("_")[-1]]]},
            )
        offset += len(rows)
    return finish(project)


def skin():
    """ISIC 2017: dermoscopy. The last frames are left empty on purpose, to try
    the assisted-labelling tools on them."""
    project = create(
        "skin_lesions.dida", "Skin lesions (ISIC 2017)", [("lesion", "#FFD400")]
    )
    rows = pq.ParquetFile(f"{HF}/isic/data/train-00000-of-00030.parquet").read()
    rows = rows.to_pylist()
    # Alternate the two image sizes present in this shard.
    rows = (rows[:16:2] + rows[16:40:2])[:MAX_SAMPLES]
    annotated = 12
    for i, row in enumerate(rows):
        masks = {}
        if i < annotated:
            masks["lesion"] = np.array(png(row["mask"]["bytes"]).convert("L")) > 127
        project.import_with_masks(
            png(row["image"]["bytes"]).convert("RGB"),
            masks,
            sequence_name=row["image_id"],
        )
    return finish(project)


def nuclei():
    """PanNuke: H&E patches, one instance label per cell type, tissue as a class."""
    categories = [
        ("Neoplastic", "#FF3B30"),
        ("Inflammatory", "#34C759"),
        ("Connective", "#0A84FF"),
        ("Dead", "#FFD60A"),
        ("Epithelial", "#FF9F0A"),
    ]
    tissues = [
        "Adrenal Gland", "Bile Duct", "Bladder", "Breast", "Cervix", "Colon",
        "Esophagus", "Head & Neck", "Kidney", "Liver", "Lung", "Ovarian",
        "Pancreatic", "Prostate", "Skin", "Stomach", "Testis", "Thyroid", "Uterus",
    ]
    project = create(
        "nuclei_histology.dida",
        "Nuclei in H&E (PanNuke)",
        categories,
        {"tissue": tissues},
        instances=True,
    )
    pf = pq.ParquetFile(f"{HF}/pannuke/data/fold2-00000-of-00001.parquet")
    picked = {}
    for g in range(pf.metadata.num_row_groups):
        for row in pf.read_row_group(g).to_pylist():
            t = row["tissue"]
            # One patch per tissue, with enough nuclei of several types to look at.
            if t in picked or len(row["instances"]) < 25:
                continue
            if len(set(row["categories"])) < 2:
                continue
            picked[t] = row
        if len(picked) == len(tissues):
            break
    rows = [picked[t] for t in sorted(picked)][:MAX_SAMPLES]
    for row in rows:
        image = png(row["image"]["bytes"]).convert("RGB")
        w, h = image.size
        # Each cell type is a label; its nuclei are numbered from 1 within it.
        masks, count = {}, {}
        for inst, cat in zip(row["instances"], row["categories"]):
            name = categories[cat][0]
            count[name] = count.get(name, 0) + 1
            m = masks.setdefault(name, np.zeros((h, w), np.uint8))
            m[np.array(png(inst["bytes"]).convert("L")) > 0] = count[name]
        tissue = tissues[row["tissue"]]
        project.import_with_masks(
            image,
            masks,
            sequence_name=f"{tissue.replace(' & ', '-').replace(' ', '_')}",
            classification={"tissue": [tissue]},
        )
    return finish(project)


def registration():
    """COph100: infant fundus photographs of the same eye over several visits,
    with the manual control points as keypoint pairs against the first visit.
    The last eyes are left without pairs, to place them by hand."""
    project = create(
        "fundus_registration.dida", "Fundus registration (COph100)", [("vessels", "#00E5FF")]
    )
    rows = pq.ParquetFile(f"{HF}/coph/data/test-00000-of-00001.parquet").read()
    eyes = {}
    for row in rows.to_pylist():
        eyes.setdefault(row["eye_id"], []).append(row)
    # Eyes seen at three or four visits: enough to compare, short to browse.
    chosen = [e for e in sorted(eyes) if 3 <= len(eyes[e]) <= 4][:8]
    with_pairs = len(chosen) - 2

    def points(row):
        shapes = json.loads(row["control_points"])["shapes"]
        return {s["label"]: s["points"][0] for s in shapes}

    for n, eye in enumerate(chosen):
        visits = sorted(eyes[eye], key=lambda r: r["session"])
        ids = project.import_sequence(
            f"eye_{eye}", [png(r["image"]["bytes"]).convert("RGB") for r in visits]
        )
        if n >= with_pairs:
            continue
        # A control point carries the same number at every visit of an eye.
        reference = points(visits[0])
        for frame_id, visit in zip(ids[1:], visits[1:]):
            moving = points(visit)
            pairs = [
                (*reference[k], *moving[k])
                for k in sorted(reference, key=int)
                if k in moving
            ]
            project.add_registration(ids[0], frame_id, pairs)
    return finish(project)


# --------------------------------------------------------------------------
# Videos
# --------------------------------------------------------------------------


CHOLEC_CLASSES = {
    11: ("Abdominal wall", "#F2C6A0"),
    21: ("Liver", "#B5651D"),
    13: ("Gastrointestinal tract", "#E7469C"),
    12: ("Fat", "#E6D34A"),
    31: ("Grasper", "#00C7BE"),
    23: ("Connective tissue", "#B28DFF"),
    24: ("Blood", "#D00000"),
    25: ("Cystic duct", "#64D2FF"),
    32: ("L-hook electrocautery", "#30D158"),
    22: ("Gallbladder", "#2E8B57"),
    33: ("Hepatic vein", "#5E5CE6"),
    5: ("Liver ligament", "#FFFFFF"),
}
CHOLEC_CLIPS = [
    "video01/video01_00080",
    "video37/video37_00848",
    "video52/video52_00080",
    "video55/video55_00508",
]


def laparoscopy():
    """CholecSeg8k: four 80-frame clips from four procedures."""
    from huggingface_hub import HfFileSystem

    project = create(
        "laparoscopy_video.dida",
        "Laparoscopic cholecystectomy (CholecSeg8k)",
        list(CHOLEC_CLASSES.values()),
    )
    names = open(f"{HF}/cholec_names.txt").read().split("\n")
    with HfFileSystem().open(
        "datasets/minwoosun/CholecSeg8k/data/CholecSeg8k.zip"
    ) as fh:
        archive = zipfile.ZipFile(fh)
        for clip in CHOLEC_CLIPS:
            frames = sorted(
                n for n in names
                if n.startswith(f"CholecSeg8k/{clip}/") and n.endswith("_endo.png")
            )

            def items():
                for frame in frames:
                    image = png(archive.read(frame)).convert("RGB")
                    classes = np.array(
                        png(
                            archive.read(
                                frame.replace("_endo.png", "_endo_watershed_mask.png")
                            )
                        ).convert("L")
                    )
                    masks = {
                        name: classes == value
                        for value, (name, _) in CHOLEC_CLASSES.items()
                        if (classes == value).any()
                    }
                    yield image, masks

            project.import_sequence(clip.split("/")[1], items(), workers=4)
    return finish(project)


def echo():
    """CAMUS sample: two- and four-chamber half cycles of three patients."""
    import hdf5plugin  # noqa: F401  (registers the HDF5 compression filters)
    import h5py

    labels = {
        "LV_endo": ("Left ventricle", "#FF3B30"),
        "LV_myo": ("Myocardium", "#34C759"),
        "LA": ("Left atrium", "#0A84FF"),
    }
    quality = ["Good", "Medium", "Poor"]
    project = create(
        "echocardiography.dida",
        "Echocardiography (CAMUS sample)",
        list(labels.values()),
        {"image quality": quality},
    )
    for path in sorted(glob.glob(f"{HF}/camus/*/*/*.hdf5"), key=os.path.basename):
        with h5py.File(path) as h:
            data = h["tracks/track_0/data"]
            values = data["image/values"][:]  # dB, -60..0
            seg = data["segmentation/values"][:]
            channels = [c.decode() for c in data["segmentation/labels"][:]]
            q = h["metadata/annotations/image_quality"][()].decode()
        frames = np.clip((values + 60.0) / 60.0 * 255.0, 0, 255).astype(np.uint8)
        name = os.path.basename(path).replace("_half_sequence.hdf5", "")
        items = [
            (
                frames[t],
                {
                    labels[c][0]: seg[t, :, :, i]
                    for i, c in enumerate(channels)
                    if c in labels and seg[t, :, :, i].any()
                },
            )
            for t in range(len(frames))
        ]
        ids = project.import_sequence(name, items)
        with project.bulk():
            for frame_id in ids:
                project.add_classification(frame_id, "image quality", [q])
    return finish(project)


# --------------------------------------------------------------------------
# Keypoints and attributes
# --------------------------------------------------------------------------

# Moore neighbourhood, clockwise from west, as (dy, dx).
MOORE = [(0, -1), (-1, -1), (-1, 0), (-1, 1), (0, 1), (1, 1), (1, 0), (1, -1)]


def outline(mask):
    """The outer boundary of the mask's top-left blob, as pixel centres (x, y)
    in order, by Moore neighbour tracing."""
    m = np.pad(mask.astype(bool), 1)
    ys, xs = np.nonzero(m)
    start = (ys[0], xs[0])
    points, cur, back = [start], start, 0  # the west neighbour is background
    for _ in range(4 * m.size):
        for k in range(8):
            d = (back + k) % 8
            nxt = (cur[0] + MOORE[d][0], cur[1] + MOORE[d][1])
            if m[nxt]:
                break
        else:
            break  # a single pixel
        back = (d + 6) % 8 if d % 2 == 0 else (d + 5) % 8
        if nxt == start:
            break
        points.append(nxt)
        cur = nxt
    return np.array([(x - 1 + 0.5, y - 1 + 0.5) for y, x in points], float)


def simplify(points, tolerance=1.0):
    """Douglas-Peucker on a closed outline: the fewest points within
    ``tolerance`` pixels of it."""
    if len(points) < 4:
        return points
    # Split the ring at the point farthest from the first, then simplify each half.
    far = int(np.argmax(np.linalg.norm(points - points[0], axis=1)))

    def dp(p):
        if len(p) < 3:
            return p
        a, b = p[0], p[-1]
        ab = b - a
        n = np.hypot(*ab) or 1.0
        dist = np.abs(ab[0] * (p[:, 1] - a[1]) - ab[1] * (p[:, 0] - a[0])) / n
        i = int(np.argmax(dist))
        if dist[i] <= tolerance:
            return np.array([a, b])
        return np.vstack([dp(p[: i + 1])[:-1], dp(p[i:])])

    first = dp(points[: far + 1])
    second = dp(np.vstack([points[far:], points[:1]]))
    return np.vstack([first[:-1], second[:-1]])


def lv_landmarks(lv, la):
    """Apex and the two ends of the mitral annulus, from the masks: the annulus
    ends are the extremes of the border the ventricle shares with the atrium,
    and the apex is the ventricle pixel farthest across that border. Positions are pixel centres (x, y); None without a shared border."""
    lv, la = lv.astype(bool), la.astype(bool)
    near = np.zeros_like(la)
    near[1:] |= la[:-1]
    near[:-1] |= la[1:]
    near[:, 1:] |= la[:, :-1]
    near[:, :-1] |= la[:, 1:]
    ys, xs = np.nonzero(lv & near)
    if len(xs) < 2:
        return None
    border = np.stack([xs, ys], 1).astype(float) + 0.5
    centre = border.mean(0)
    # The border's long axis, and its two ends along it.
    _, _, vt = np.linalg.svd(border - centre)
    along = (border - centre) @ vt[0]
    ends = sorted([border[np.argmin(along)], border[np.argmax(along)]], key=lambda p: p[0])
    ys, xs = np.nonzero(lv)
    inside = np.stack([xs, ys], 1).astype(float) + 0.5
    # The apex: as far from the annulus as the ventricle goes, measured across
    # it, and among the farthest pixels the one nearest the annulus's centre line.
    normal = np.array([-vt[0][1], vt[0][0]])
    height = (inside - centre) @ normal
    if height.mean() < 0:
        height = -height
    side = np.abs((inside - centre) @ vt[0])
    tip = height >= height.max() - 0.05 * np.ptp(height)
    apex = inside[tip][np.argmin(side[tip])]
    return {"apex": apex, "annulus left": ends[0], "annulus right": ends[1]}


def landmarks():
    """CAMUS sample again, for keypoints and attributes: the left ventricle and
    atrium as outlines, and on the left ventricle a three-point template (apex
    and the two ends of the mitral annulus) placed on the first and last frame
    of each sequence. Outlines and points carry a "source" attribute set to
    "from masks", for checking them one by one. "Artefact" has no template:
    its keypoints are free points, none placed yet."""
    import hdf5plugin  # noqa: F401  (registers the HDF5 compression filters)
    import h5py

    project = create(
        "echocardiography_landmarks.dida",
        "Echocardiography landmarks (CAMUS sample)",
        [
            ("Left ventricle", "#FF3B30"),
            ("Left atrium", "#0A84FF"),
            ("Artefact", "#FFD60A"),
        ],
        {"image quality": ["Good", "Medium", "Poor"]},
    )
    lv_id = project.get_label_by_name("Left ventricle").id
    la_id = project.get_label_by_name("Left atrium").id
    artefact_id = project.get_label_by_name("Artefact").id
    source = {"name": "source", "kind": "choice", "options": ["from masks", "checked"]}
    project.set_label_schema(
        lv_id,
        attributes=[source, {"name": "foreshortened", "kind": "bool"}],
        keypoints={
            "points": ["apex", "annulus left", "annulus right"],
            "edges": [(0, 1), (0, 2), (1, 2)],
        },
    )
    project.set_label_schema(la_id, attributes=[source])
    project.set_label_schema(
        artefact_id,
        attributes=[
            {
                "name": "kind",
                "kind": "choice",
                "options": ["shadowing", "dropout", "reverberation", "other"],
            },
            {"name": "note", "kind": "text"},
        ],
    )

    for path in sorted(glob.glob(f"{HF}/camus/*/*/*.hdf5"), key=os.path.basename):
        with h5py.File(path) as h:
            data = h["tracks/track_0/data"]
            values = data["image/values"][:]  # dB, -60..0
            seg = data["segmentation/values"][:]
            channels = [c.decode() for c in data["segmentation/labels"][:]]
            q = h["metadata/annotations/image_quality"][()].decode()
        frames = np.clip((values + 60.0) / 60.0 * 255.0, 0, 255).astype(np.uint8)
        name = os.path.basename(path).replace("_half_sequence.hdf5", "")
        ids = project.import_sequence(name, list(frames))
        lv_c, la_c = channels.index("LV_endo"), channels.index("LA")
        with project.bulk():
            for frame_id in ids:
                project.add_classification(frame_id, "image quality", [q])
            # End diastole and end systole: the half cycle's first and last frames.
            for t in (0, len(ids) - 1):
                lv, la = seg[t, :, :, lv_c], seg[t, :, :, la_c]
                for label_id, mask in ((lv_id, lv), (la_id, la)):
                    if mask.any():
                        shape = VectorShape.from_points(simplify(outline(mask)))
                        shape.attributes = {"source": "from masks"}
                        project.add_vector_shape(ids[t], shape, label_id)
                points = lv_landmarks(lv, la)
                if points:
                    project.add_keypoints(
                        ids[t],
                        lv_id,
                        {n: tuple(p) for n, p in points.items()},
                        attributes={n: {"source": "from masks"} for n in points},
                    )
    stats = project.get_statistics()
    project.close()
    return stats



# --------------------------------------------------------------------------
# Regression
# --------------------------------------------------------------------------

# Regression value -> the Galaxy Zoo 2 answer whose vote fraction it holds.
GALAXY_FRACTIONS = {
    "smooth": "smooth-or-featured-gz2_smooth",
    "featured or disk": "smooth-or-featured-gz2_featured-or-disk",
    "edge-on disk": "disk-edge-on-gz2_yes",
    "spiral arms": "has-spiral-arms-gz2_yes",
    "bar": "bar-gz2_yes",
    "something odd": "something-odd-gz2_yes",
}
GALAXY_VOTES = "smooth-or-featured-gz2_total-votes"


def galaxies():
    """Galaxy Zoo 2: galaxy cutouts, each with the fraction of volunteers who
    gave an answer to six morphology questions, and how many voted. The
    fractions lie between 0 and 1, so the application shows them as sliders;
    the vote count has no upper bound and shows as a number field. The last
    frames are left empty on purpose, to enter values by hand."""
    project = DidascalieProject.create(
        os.path.join(OUT, "galaxy_morphology.dida"),
        config=ProjectConfig(
            name="Galaxy morphology (Galaxy Zoo 2)",
            images_embedded=True,
            segmentation_enabled=False,
        ),
        overwrite=True,
    )
    for name in GALAXY_FRACTIONS:
        project.add_regression_task(name, min=0, max=1)
    project.add_regression_task("votes", dtype="int32", min=0)

    rows = pq.ParquetFile(f"{HF}/gz2/tiny/test-00000-of-00001.parquet").read().to_pylist()
    # From the most featured galaxy to the smoothest one, evenly spaced.
    rows = sorted(rows, key=lambda r: (r[f"{GALAXY_FRACTIONS['smooth']}_fraction"], r["id_str"]))
    rows = [rows[round(i * (len(rows) - 1) / (MAX_SAMPLES - 1))] for i in range(MAX_SAMPLES)]
    annotated = 15
    empty = set(range(1, MAX_SAMPLES, MAX_SAMPLES // (MAX_SAMPLES - annotated)))
    for i, row in enumerate(rows):
        values = {}
        if i not in empty:
            values["votes"] = row[GALAXY_VOTES]
            for name, answer in GALAXY_FRACTIONS.items():
                fraction = row[f"{answer}_fraction"]
                # Nobody was asked the question: the value stays unanswered.
                if fraction is not None and fraction == fraction:
                    values[name] = fraction
        frame_id = project.import_with_masks(
            png(row["image"]["bytes"]).convert("RGB"),
            {},
            sequence_name=os.path.splitext(row["id_str"])[0],
            regression=values,
        )
        if values:
            project.set_frame_reviewed(frame_id)
    stats = project.get_statistics()
    project.close()
    return stats


def axial(volume, k):
    """Slice `k` of a RAS volume in radiological display: anterior up, patient
    right on the left of the image."""
    return np.ascontiguousarray(volume[::-1, ::-1, k].T)


def brain():
    """BraTS 2023 glioma: 1 mm isotropic brain MRI with three tumour regions.
    Each case is imported twice, as T1 with contrast and as FLAIR, with the
    same masks, so the two can be compared side by side."""
    import nibabel as nib

    regions = {
        1: ("Necrotic core", "#FF3B30"),
        2: ("Edema", "#34C759"),
        3: ("Enhancing tumour", "#FFD60A"),
    }
    project = create(
        "brain_mri_tumour.dida", "Brain MRI: glioma (BraTS 2023)", list(regions.values())
    )
    for case in BRATS_CASES:
        folder = f"{HF}/brats/{BRATS_FOLDER}/{case}"
        classes = np.asarray(
            nib.as_closest_canonical(nib.load(f"{folder}/{case}-seg.nii.gz")).dataobj
        ).astype(np.uint8)
        for kind, scan in BRATS_SCANS.items():
            volume = nib.as_closest_canonical(
                nib.load(f"{folder}/{case}-{kind}.nii.gz")
            ).get_fdata(dtype=np.float32)
            # The scans are skull-stripped: zero is outside the brain.
            low, high = np.percentile(volume[volume > 0], [0.5, 99.5])
            volume = np.clip((volume - low) / (high - low) * 255.0, 0, 255)
            volume = np.where(volume > 0, np.maximum(volume, 1), 0).astype(np.uint8)
            # Keep the slices that show brain; the same range for both scans.
            brain_slices = np.flatnonzero((classes > 0).any((0, 1)) | (volume > 0).any((0, 1)))
            items = []
            for k in range(brain_slices[0], brain_slices[-1] + 1):
                c = axial(classes, k)
                masks = {
                    name: c == value
                    for value, (name, _) in regions.items()
                    if (c == value).any()
                }
                items.append((axial(volume, k), masks))
            project.import_sequence(f"{case.replace('BraTS-GLI-', 'case_')}_{scan}", items)
    return finish(project)


def liver():
    """MSD hepatic vessel: three portal-phase CT volumes as slice sequences."""
    import nibabel as nib

    project = create(
        "liver_ct_vessels.dida",
        "Liver CT: vessels and tumours (MSD)",
        [("Vessel", "#FF3B30"), ("Tumour", "#FFD60A")],
    )
    for path in [f"{HF}/hv/imagesTr/{case}.nii.gz" for case in LIVER_CASES]:
        image = nib.as_closest_canonical(nib.load(path))
        label = nib.as_closest_canonical(
            nib.load(path.replace("imagesTr", "labelsTr"))
        )
        volume = image.get_fdata(dtype=np.float32)
        classes = np.asarray(label.dataobj).astype(np.uint8)
        # Soft-tissue window (level 100 HU, width 400 HU).
        volume = np.clip((volume + 100.0) / 400.0 * 255.0, 0, 255).astype(np.uint8)

        items = []
        for k in range(volume.shape[2]):
            c = axial(classes, k)
            masks = {}
            if (c == 1).any():
                masks["Vessel"] = c == 1
            if (c == 2).any():
                masks["Tumour"] = c == 2
            items.append((axial(volume, k), masks))
        name = os.path.basename(path).replace(".nii.gz", "")
        project.import_sequence(name, items)
        sx, _, sz = image.header.get_zooms()[:3]
        print(f"  {name}: slice spacing {sz / sx:.2f} px")
    return finish(project)


BUILDERS = {
    "fundus": fundus,
    "graders": graders,
    "skin": skin,
    "nuclei": nuclei,
    "registration": registration,
    "laparoscopy": laparoscopy,
    "echo": echo,
    "landmarks": landmarks,
    "brain": brain,
    "liver": liver,
    "galaxies": galaxies,
}

if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(HF, exist_ok=True)
    for key, build in BUILDERS.items():
        if ONLY and key not in ONLY:
            continue
        fetch(key)
        print(key, build())
