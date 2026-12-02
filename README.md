# GeoKernel Electron Examples

Official Electron and JavaScript examples for the GeoKernel native GIS SDK.

## Requirements

- Windows 10 or later
- Node.js and npm
- A valid GeoKernel license

## Getting Started

From the repository root, install dependencies with `npm install` and run an example using its npm script.

## AgentMapAssistant

Run `npm run agent-map-assistant`. Ask for map operations in plain language; an LLM (or the
offline demo's prepared plans) proposes a workflow DSL v2 plan that GeoKernel validates,
previews, runs after confirmation when it changes data, undoes and records with hash-chained
provenance. Needs `geokernel-electron` newer than 1.5.40 (or `GEOKERNEL_ELECTRON_MODULE`).
See [workflow and setup](examples/agent-map-assistant/README.md).

## AgentPlannerBasics

Run `npm run agent-planner-basics`. Five lessons send map requests through the planner one stage
at a time (proposal, validation, execution, provenance): the same plan gives the same result, bad
proposals never run, confirmation is bound to one exact plan and the provenance record shows any
change. See [lessons and setup](examples/agent-planner-basics/README.md).

## TextPromptChangeDetection

Run `npm run text-prompt-change-detection`. Type what to look for ("building", "greenhouse") and
see where it appeared and disappeared between two dates or over a 9-date series, with a timeline,
a QA review queue and GeoPackage export (SAM 3, objects tracked from date to date). Needs
`geokernel-electron` newer than 1.5.40 (or `GEOKERNEL_ELECTRON_MODULE`).
See [workflow and setup](examples/text-prompt-change-detection/README.md).

## PointCloudClassification

Run `npm run point-cloud-classification`. Classify every point of an aerial LiDAR crop (Zurich,
swissSURFACE3D) with a GeoKernel AI model on CPU or CUDA; AI and source classes in the native 3D
viewer, per-class points and IoU against the provider's classes. Needs `geokernel-electron` newer
than 1.5.40 (or `GEOKERNEL_ELECTRON_MODULE`).
See [workflow and setup](examples/point-cloud-classification/README.md).

## SimilaritySearch

Run `npm run similarity-search`. Pick a solar park, lake, town or field (or click the map) and
rank every 80 m cell of Flevoland by AlphaEarth embedding similarity, with a heat map and ranked
matches. Needs `geokernel-electron` newer than 1.5.40 (or `GEOKERNEL_ELECTRON_MODULE`).
See [workflow and setup](examples/similarity-search/README.md).

## SpatialEmbeddingSearch

Run `npm run spatial-embedding-search`. Search AlphaEarth embeddings of the Netherlands (3 years,
2 UTM zones) for places like a seed place, limited to one CRS, extent and time span, with the records
each filter rejected. See [workflow and setup](examples/spatial-embedding-search/README.md).

## VlmImageQA

Run `npm run vlm-image-qa`. Pick an area of an aerial photo; Florence-2 describes it and marks
objects named in plain language on this computer, and a remote vision model (optional) answers
questions about it. See [workflow and setup](examples/vlm-image-qa/README.md).

## DsmToDtm

Run `npm run dsm-to-dtm`. Ground beneath buildings: two linked native 3D views of
an original DSM and prepared classical/AI terrain, numeric height transition, fixed
transect profile and reference metrics. The pinned Zurich sample is downloaded and
SHA-256 verified automatically; no inference runs.
See [workflow and data](examples/dsm-to-dtm/README.md).

## DsmToDtmProfile

Run `npm run dsm-to-dtm-profile`. Draw your own A → B transect on two linked native 2D
relief maps and compare DSM, classical, AI and reference heights on one chart, with an
error mode, hover inspection, line RMSE/MAE and CSV export. Reuses the verified
DsmToDtm sample. See [workflow and notes](examples/dsm-to-dtm-profile/README.md).

## DsmToDtmAccuracy

Run `npm run dsm-to-dtm-accuracy`. Three linked native 2D maps of the DSM and
shared-scale classical/AI reference errors; area selection and presets, RMSE/MAE/bias/P95,
histogram, pixel probe and JSON report. Reuses the verified DsmToDtm sample. See
[workflow and notes](examples/dsm-to-dtm-accuracy/README.md).

## DsmToDtmProcessing

Run `npm run dsm-to-dtm-processing`. Run the classical multiscale-morphological + TIN
conversion live with presets and six parameters; DSM, new DTM and removed-height/quality/
reference-error maps, scores, pixel probe and GeoTIFF/QA/JSON export. Reuses the verified
DsmToDtm sample. See [workflow and notes](examples/dsm-to-dtm-processing/README.md).

## DsmToDtmAI

Run `npm run dsm-to-dtm-ai`. Run the experimental pix_grad model through GeoKernel.AI and
the classical filter on the same full 1 km Zurich DSM; relief/removed-height/error maps,
full-input and shared-crop scores, pixel probe and a staged comparison-folder export. Model
and terrain are downloaded and hash-verified on first start. See
[workflow and notes](examples/dsm-to-dtm-ai/README.md).

## DsmOrthoToDtm

Run `npm run dsm-ortho-to-dtm`. Compare classical, DSM-only pix_grad and DSM+RGB rgb_grad_fm
terrain estimates on the same full Zurich DSM; orthophoto/DSM input context, four linked 2D
maps, full-input and shared-crop scores, pixel probe and a staged comparison-folder export.
See [workflow and notes](examples/dsm-ortho-to-dtm/README.md).

## BuildingChangeReview

Run `npm run building-change-review`. The sample automatically prepares Oosterwold
2016/2025 imagery and the HOTOSM model, then provides synchronized maps, change
candidates, vertex editing, review decisions and approved-only GeoJSON export.
Uses the published SDK 1.5.39.
See [workflow and verified inputs](examples/building-change-review/README.md).

## Resources

- [GeoKernel Website](https://geokernel.io)
- [Documentation](https://docs.geokernel.io)
- [Sample Data](https://github.com/geokernel-io/GeoKernel.SampleData)

## Support

For questions, contact [admin@geokernel.io](mailto:admin@geokernel.io).

## RoadsOnTerrain

Run `npm run roads-on-terrain`. The sample automatically downloads the Sagrada
Família DEM, orthophoto and roads. Controls include road visibility, color,
opacity, terrain resolution and vertical exaggeration.

The example uses the published `geokernel-electron@1.5.39` package. No local SDK build is required.

## Buildings3D

Run `npm run buildings-3d`. The sample automatically downloads the Sagrada
Família DEM, orthophoto and building footprints. Buildings are clamped to the
terrain, with an illustrative default height of 9 metres. Change the height
and select **Apply height / Reload sample**. Visibility, color, opacity and
terrain exaggeration are also adjustable.

The example uses the published `geokernel-electron@1.5.39` package. No local SDK build is required.

## ModelPlacement

Run `npm run model-placement`. The example automatically downloads the textured
Sagrada Família model, DEM, orthophoto and EGM08D595 geoid grid. Longitude,
latitude, height above terrain, heading, pitch, roll and scale can be changed
with **Apply placement / Reload**. Model visibility, imagery, focus and terrain
exaggeration controls are included. No placeholder model is displayed.

The example uses the published `geokernel-electron@1.5.39` package. No local SDK build is required.
Placement is approximate. The model download retains its source and license.

## ViewshedAnalysis

Uses the published GeoKernel 1.5.39 package. No local SDK build or DLL override is required.

## LayerStylingAndFiltering

Uses the published GeoKernel 1.5.39 package. No local SDK build or DLL override is required.

## ProjectSaveLoad

Uses the published GeoKernel 1.5.39 package. No local SDK build or DLL override is required.
## GlobeHello

```powershell
npm install
npm run globe-hello
```

Uses the published `geokernel-electron@1.5.39` package, including its native
runtime. No local SDK build or manual DLL copying is required. Windows x64
and a Vulkan-capable graphics driver are required for this embedded example.

The globe starts with Atmosphere, Esri Satellite, DEM and Sunlight switched
off, matching the Qt, WinForms, WPF and Python GlobeHello examples. Enable
each independently using the toolbar. Esri imagery and elevation are streamed
on demand and require an internet connection. Attribution and runtime errors
appear in a fixed-height status bar.

Left drag pans; right drag or the wheel zooms; middle drag or Ctrl-drag orbits.
The window uses the shared application icon and disposes the native Globe
before its parent closes. No application test modes are included.

## GlobeTerrainNavigation

Run `npm run globe-terrain-navigation` from the repository root. Opens above
Barcelona with real Esri imagery, DEM, atmosphere and sunlight. Includes nine
camera controls, four feature toggles, the application icon and fixed-height
status bar. Uses the published 1.5.39 package and the GlobeHello TLS path fix.
See [example instructions](examples/globe-terrain-navigation/README.md).

## GlobeVectorStyling

[GlobeVectorStyling](examples/globe-vector-styling/README.md) downloads real Sagrada
Familia buildings and displays them over Esri imagery. Includes attribute colors,
fills, labels, opacity, base color, camera reset and identification. Uses the
published SDK 1.5.39 with automatic installation.

~~~powershell
npm run globe-vector-styling
~~~

## GlobeBuildings (Electron)

Displays real Sagrada Familia building footprints over Esri imagery with atmosphere.
The published `geokernel-electron` 1.5.39 SDK installs through `npm install`; the
building sample downloads automatically and is cached in `outputs/data`.

```powershell
npm install
npm run globe-buildings
```

Click Extrude to switch between footprints and 3D buildings. Display height defaults
to 18 metres and is illustrative, not measured. Disable extrusion before changing
height (1–300 metres). Like the Qt example, building bases use the reference sphere
without DEM. Controls stay disabled until geometry generation and GPU upload finish.

Includes Zoom to buildings, Atmosphere and Esri toggles, the shared application icon,
a fixed 24-pixel status bar, and native cleanup on close. Requires Windows x64,
a Vulkan-capable graphics driver, a valid license and internet for the first data
download and imagery. Uses the same native DLL search-path setup as GlobeHello.
No diagnostics or smoke-test modes are included.

## GlobeModelPlacement (Electron)

Displays the real Sagrada Familia glTF model with Esri imagery and atmosphere,
using published `geokernel-electron` 1.5.39. The shared sample-data helper downloads
and extracts the model, buffers and textures on first launch and reuses the
`outputs/data/sagrada_familia_3d_model` cache afterward.

```powershell
npm install
npm run globe-model-placement
```

Matches Qt's approximate placement at longitude 2.1744 / latitude 41.4036,
ellipsoidal anchor height 14.089 m, without DEM. Model credit: PeeJaa.
Controls include Zoom to model, Rotate 30 degrees, Scale (0.01–10), Anchor height
(-100–10000 m), Apply, Remove, Restore, Atmosphere and Esri. Change scale/height
and click Apply. Restore reloads the cached model with its last accepted placement.
Controls remain disabled until geometry generation and GPU upload complete.

Includes the shared icon, fixed 24-pixel status bar, native resource cleanup,
and GlobeHello's native DLL search-path fix. No diagnostics or smoke-test modes.
Requires Windows x64, a Vulkan-capable graphics driver, a valid license and
internet for initial downloads and satellite imagery.

Known SDK 1.5.38 limitation: heading 30 degrees with scale 1.5 is rejected with
`Model is too small for scene precision.` Scale 2 succeeds. The example displays
the error and restores accepted input values while retaining the previous model.
This native precision limitation requires a separate SDK fix/release.

## GlobeRasterServices (Electron)

Opens real Sagrada Familia orthophoto and DEM with Esri imagery and atmosphere.
Both local layers start enabled with elevation exaggeration 1x. DEM color shading
is explicitly disabled so it does not cover the aerial photograph. No service
selection buttons or synthetic raster data are included.

```powershell
npm install
npm run globe-raster-services
```

Uses published `geokernel-electron` 1.5.39. The shared sample-data helper automatically
downloads and extracts the GeoTIFF archives on first launch, then reuses
`outputs/data/sagrada_familia_ortophoto` and `outputs/data/sagrada_familia_terrain`.
Loading uses asynchronous SDK jobs. Includes the shared icon, fixed 24-pixel status
bar, runtime error reporting and native cleanup on close. The GlobeHello native
DLL search-path fix is preserved. No diagnostics or smoke-test modes are included.

Requires Windows x64, a Vulkan-capable graphics driver, a valid license and internet
for initial downloads and satellite imagery.

## Globe terrain analysis

Run `npm run globe-terrain-analysis` with the published GeoKernel SDK 1.5.39.
The example downloads and caches the real Sagrada Familia DEM automatically,
opens Barcelona with Esri imagery and atmosphere, and keeps DEM color shading off.

Select Line of sight or Measure and click two terrain points; select Viewshed or
Slope / aspect and click one point. A new click starts another selection after
results are shown. Drag to navigate, Esc to cancel, Clear to remove results, and
Barcelona to restore the camera. Results remain in a fixed 170-pixel panel.

Line of sight uses observer and target heights of 1.7 m and accepts targets within
10 km. Viewshed uses a 350 m radius and 15 m sample spacing. These analyses use
terrain only, excluding buildings. The sight line drawn on the map marks the
ground path rather than the elevated ray. If terrain changes during calculation,
the result is marked stale; wait for loading to settle and select again.


## Native AI task examples — published SDK 1.5.39

- [Dynamic World inference](examples/dynamic-world-inference/README.md): `npm run dynamic-world-inference`; fixed Sentinel-2 input, native background classification, opacity slider and explicit Shapefile export.

- [HOTOSM building footprints](examples/hotosm-building-footprints/README.md): `npm run hotosm-building-footprints`; fixed RGB source, threshold 0.50, building overlays and explicit Shapefile export.

- [GeoAI USA building footprints](examples/geoai-usa-building-footprints/README.md): `npm run geoai-usa-building-footprints`; Mask R-CNN, confidence threshold 0.50 and explicit Shapefile export.

- [Prithvi flood analysis](examples/prithvi-flood-analysis/README.md): `npm run prithvi-flood-analysis`; original spectral input, worker RGB display and water-only Shapefile export.

- [PRUE field boundaries](examples/prue-field-boundaries/README.md): `npm run prue-field-boundaries`; two-period eight-band input, worker RGB display and field-interior Shapefile export.

These workflows use geokernel-electron 1.5.39 from npm, including its native runtime. Run npm install once, then use the commands above. Model and sample downloads are verified and cached automatically.

- [SAM3 segmentation](examples/sam3-segmentation-inference/README.md): `npm run sam3-segmentation-inference`; text/point/box prompts, draft acceptance and Shapefile/GeoTIFF export.
- [SEN2SR super resolution](examples/sen2sr-super-resolution/README.md): `npm run sen2sr-super-resolution`; shared-contrast comparison and four-band Float32 GeoTIFF export.
