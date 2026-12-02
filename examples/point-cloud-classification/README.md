# PointCloudClassification — Electron

Classify every point of an aerial LiDAR cloud with a GeoKernel AI model and compare the result with
the provider's own classes in the native 3D viewer. Electron port of the Qt
`PointCloudClassification` example on top of `geokernel-electron`'s `AI.classifyPointCloud` (C ABI
`GeoKernelAI_ClassifyPointCloud`, run in a worker thread) and the Viewer3D point preview
(`GeoKernel3D_LoadPointCloud`, `GeoKernel3D_SetPointCloudStyle`).

## Run

The point cloud classifier ships after geokernel-electron **1.5.40**. Until the next release, point
`GEOKERNEL_ELECTRON_MODULE` at a GeoKernel.Electron checkout and `GEOKERNEL_BIN` at a native runtime
that contains it:

```powershell
$env:GEOKERNEL_ELECTRON_MODULE = "<GeoKernel.Electron checkout>"
$env:GEOKERNEL_BIN = "<GeoKernel runtime folder>"
npm run point-cloud-classification
```

Options (after the example name): `--sample-archive <zip>` and `--model-archive <zip>` use local
copies of the two archives instead of downloading them (the SHA-256 pins still apply); `--smoke`
classifies on the CPU, prints the per-class result and quits (`--screenshot <png>` saves the panel
first).

## Workflow

1. At startup the sample and the model package are downloaded into `outputs/data` (or
   `GEOKERNEL_EXAMPLES_DATA_DIR`), checked against [sample-assets.json](sample-assets.json) and
   [model-assets.json](model-assets.json), extracted, and every file is checked again. Later starts
   reuse the verified folders.
2. The viewer shows the provider's classes (250,000 evenly sampled points).
3. **Classify with AI** (CPU, or CUDA with fallback to the CPU) labels every point, window by window
   (50 m windows every 25 m), and writes `classified/zurich_2677_1251_crop_ai.las` in the sample
   folder; the input file is not changed.
4. The table lists the points of each AI class (other, ground, vegetation, building, water, bridge,
   permanent structure) and, against the provider's classes (3/4/5 count as vegetation, 1 as other),
   the reference points and IoU; the summary gives the overall agreement and the mean IoU over the
   classes the source contains.
5. **Display** switches between AI classes, source classes, height and intensity; the AI and source
   previews use the same sampled points.

## Data and model

- Sample: `zurich_pointcloud_classification_v1.zip` (6.4 MB), a 300 x 300 m crop of swisstopo
  swissSURFACE3D tile 2677-1251 (2018), 1,476,009 points with intensity, returns and the provider's
  classes (no RGB), LV95 / LN02. Free geodata of swisstopo; attribution required (`ATTRIBUTION.txt`).
- Model: `geokernel-fractal-pointcloud-7cl-onnx-v1.zip` (`geokernel.pointcloud-classifier/1` with
  `MODEL_CARD.md`), trained by GeoKernel on IGN FRACTAL (Etalab Open Licence 2.0).

The classification itself cannot be cancelled (the C ABI has no cancel); it takes a few seconds on
the CPU for this sample.
