# Find similar — Electron

Pick a solar park, a lake, a town centre or a field (or click a place, or drag a box) and every
80 m cell of Flevoland is ranked by how much it looks like it, using AlphaEarth satellite
embeddings (64 values per cell). Electron port of the Qt `SimilaritySearch` example on top of
`geokernel-electron`'s `SimilaritySearch` (C ABI `GeoKernelSimilarity_*`), with the native
viewer window and control panel.

## Run

The find-similar API ships after geokernel-electron **1.5.40**. Until the next release, point
`GEOKERNEL_ELECTRON_MODULE` at a GeoKernel.Electron checkout and `GEOKERNEL_BIN` at a native
runtime with the API:

```powershell
$env:GEOKERNEL_ELECTRON_MODULE = "D:\projects\GeoKernel.Electron"
$env:GEOKERNEL_BIN = "D:\projects\GeoKernel\outputs\build\Release"
npm run similarity-search
```

At startup the example downloads `flevoland_alphaearth_2024_80m_v1.zip` from GeoKernel.SampleData
v1 (31 MB, SHA-256 checked, cached and shared with the other GeoAI examples).
`npx electron . similarity-search --smoke` searches the solar park, prints the result and exits.

## Workflow

1. The map shows the embedding grid as muted false colour (its first three dimensions).
2. The preset buttons search **Solar park** (the mean embedding of Zonnepark Zuyderzon, Almere),
   **Open water**, **Town centre** or **Farmland** (one cell each); the view frames the query and
   its ten best matches.
3. **Find similar on the map** turns map search on or off: click a place (its cell) or drag a box
   (the mean of its cells). The match list follows these searches (`SimilaritySearch.revision`).
4. **Heat map ≥** sets the heat-map threshold; pick a match to zoom to it.

The AlphaEarth Foundations Satellite Embedding dataset is produced by Google and Google DeepMind
(CC BY 4.0).
