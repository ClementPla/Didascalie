# Example projects

Ten small `.dida` projects built from public datasets, to try Didascalie without
preparing data. Each one is a subset of at most 20 samples (images, clips or
volumes) with the images embedded, so the file opens on its own.

| File | Content | Try |
| --- | --- | --- |
| `fundus_vessels.dida` | 20 fundus photographs with vessel masks, 5 per diagnosis | Skeletonize and vectorize, classification, gallery filters |
| `fundus_vessels_two_graders.dida` | 20 fundus photographs of children, with the vessels traced independently by two observers, each as their own account | Signing in as either account, and the inter-grader agreement page (as *First observer*, the administrator) |
| `skin_lesions.dida` | 20 dermoscopy images, 12 with a lesion mask and 8 left empty | Otsu and flood fill on the empty frames, training a model from the 12 reviewed ones |
| `nuclei_histology.dida` | 19 H&E patches (one per tissue), each nucleus an instance of one of 5 cell types | Instance segmentation, several labels on one image, edge display |
| `fundus_registration.dida` | 8 infant eyes photographed at 3 or 4 visits; 6 with keypoint pairs against the first visit, 2 without | Frame registration: overlay and checkerboard on the 6, placing keypoints by hand on the 2 |
| `laparoscopy_video.dida` | 4 clips of 80 frames from 4 procedures, 12 classes | The inspector, side-by-side comparison |
| `echocardiography.dida` | 6 ultrasound sequences: 2- and 4-chamber views of 3 patients | The inspector on both views of a patient; only the first and last frames are annotated, so the others are free for label propagation |
| `echocardiography_landmarks.dida` | The same 6 sequences, with left ventricle and atrium outlines and three left-ventricle landmarks (apex, both ends of the mitral annulus) on the first and last frames | Keypoints (**J**): moving the computed points, placing the template on the other frames, free points with the *Artefact* label; attributes: setting *source* to *checked* on a point or outline |
| `brain_mri_tumour.dida` | 3 brain MRI volumes (1 mm isotropic, 134 to 149 slices) with 3 tumour regions, each as T1 with contrast and as FLAIR; two are the same patient at two time points | 3D volume mode (experimental) with the default slice spacing; the inspector with T1c and FLAIR side by side |
| `liver_ct_vessels.dida` | 3 abdominal CT volumes (46 to 48 slices) with vessels and tumours | 3D volume mode (experimental); set **Slice spacing** to about 6.5 |
| `galaxy_morphology.dida` | 20 galaxy cutouts; 15 carry six vote fractions (0 to 1) and a vote count, 5 are left empty | Regression values: the sliders of the bounded values and the number field of the vote count, entering values on the 5 empty frames |

Frames that carry ground-truth masks or values are marked reviewed.

## Sources and licences

The projects inherit the licence of the data they contain. Cite the original
authors if you reuse them.

| File | Dataset | Hugging Face repository | Licence |
| --- | --- | --- | --- |
| `fundus_vessels.dida` | FIVES (Jin et al., *Scientific Data*, 2022) | `tyluan/FIVES` | CC BY 4.0 |
| `fundus_vessels_two_graders.dida` | CHASE_DB1 (Fraz et al., *IEEE TBME*, 2012) | `MedOtter/CHASE_DB1` | CC BY 4.0 |
| `skin_lesions.dida` | ISIC 2017 challenge (Codella et al., ISBI 2018) | `MedOtter/ISIC2017` | CC0 1.0 |
| `nuclei_histology.dida` | PanNuke (Gamper et al., 2019) | `RationAI/PanNuke` | CC BY-NC-SA 4.0 |
| `fundus_registration.dida` | COph100 (Hu et al., *Scientific Data*, 2025), images from Timkovič et al. (*Scientific Data*, 2024) | `MedOtter/COph100` | CC BY 4.0 |
| `laparoscopy_video.dida` | CholecSeg8k (Hong et al., 2020), from Cholec80 | `minwoosun/CholecSeg8k` | CC BY-NC-SA 4.0 |
| `echocardiography.dida` | CAMUS (Leclerc et al., *IEEE TMI*, 2019) | `zeahub/camus-sample` | CC BY-NC-SA 4.0 |
| `echocardiography_landmarks.dida` | CAMUS (Leclerc et al., *IEEE TMI*, 2019) | `zeahub/camus-sample` | CC BY-NC-SA 4.0 |
| `brain_mri_tumour.dida` | BraTS 2023 adult glioma (Baid et al., 2021; Menze et al., *IEEE TMI*, 2015) | `MedOtter/brats2023-gli-dataset` | CC BY 4.0 |
| `liver_ct_vessels.dida` | Medical Segmentation Decathlon, task 8 (Antonelli et al., *Nature Communications*, 2022) | `MedOtter/msd-hepatic-vessel` | CC BY-SA 4.0 |
| `galaxy_morphology.dida` | Galaxy Zoo 2 (Willett et al., *MNRAS*, 2013), images from the Sloan Digital Sky Survey | `mwalmsley/gz2` | CC BY-NC-SA 4.0 |

## What was changed

- **Fundus**: masks binarised. The diagnosis comes from the file name.
- **Two graders**: the first 20 images by name (children 01 to 10, both eyes).
  The first observer's masks belong to the account *First observer* and the
  second observer's to *Second observer*; both accounts have every frame marked
  reviewed and no password. On these 20 images the two agree with a Dice of
  0.77, in line with the 0.78 reported for the whole dataset.
- **Nuclei**: each cell type is an instance label, and its nuclei are numbered
  from 1 within each image.
- **Registration**: the 10 manual control points of each image are paired by
  number with those of the eye's first visit. The model-generated vessel masks
  of the source are not imported.
- **Laparoscopy**: classes come from the `watershed_mask` images. The black
  background and the unlabelled borders are not imported.
- **Echocardiography**: intensities (-60 to 0 dB) rescaled to 8 bits.
- **Echocardiography landmarks**: same images. The outlines are traced from the
  CAMUS masks of the first and last frames (end diastole and end systole) and
  simplified to within a pixel. The landmarks are computed from the same masks:
  the annulus ends are the extremes of the border the ventricle shares with the
  atrium, the apex the ventricle pixel farthest across it. They are not expert
  landmarks, so outlines and points have *source* set to *from masks*.
- **Brain MRI**: each scan rescaled to 8 bits between its 0.5th and 99.5th
  percentiles, slices without brain removed, radiological orientation. The T1c
  and FLAIR sequences of a case carry the same masks.
- **Liver CT**: intensities windowed to -100..300 HU and stored as 8-bit slices,
  in radiological orientation (patient right on the left of the image).
- **Galaxies**: 20 of the 187 galaxies of the `tiny` test split, evenly spaced
  from the most featured to the smoothest. Six of the 30 vote fractions are
  kept, as `float32` values between 0 and 1, with the number of votes on the
  first question as an `int32`. A fraction nobody voted on is left unanswered.

`build_examples.py` rebuilds the files from the Hugging Face downloads. It needs
`pydidascalie`, `pyarrow`, `nibabel`, `h5py`, `hdf5plugin` and `huggingface_hub`.

The two-grader project is written with user accounts already in place, which
the library does not know about yet: the script adds them itself, reading the
table definitions from `src-tauri/src/storage/schema.rs`, so it has to be run
from a checkout of this repository.
