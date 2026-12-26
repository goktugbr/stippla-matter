# Stippla Matter

Materials, photo textures, clay modelling, 3D painting and scene rendering in one Windows app. Free and open source (GPL-3.0-or-later), with no account and no payment. The interface is in English, Turkish and German.

- **Material:** build seamless PBR materials with a node graph, or start from the 33 ready-made ones.
- **Photo:** turn a photo of a surface into a seamless material with colour, normal, roughness and height maps.
- **Model:** sculpt simple shapes from clay, or open GLB, glTF, FBX, OBJ, STL and PLY models.
- **Paint:** paint materials onto 3D models in layers, with masks for worn edges, dirt and dust.
- **Stage:** set up lights and a camera, then render with path tracing.

Textures export as PNG maps for OpenGL or DirectX normals, and models as GLB.

## Install

You install Stippla Matter from **Stippla Studio**, the free app that holds all Stippla apps. Download Stippla Studio from [stippla.com](https://stippla.com) and choose Stippla Matter there.

## Known limits
- Opening a 3D model brings in its shape, not its textures.
- Pen pressure is supported but has not been tested with a real pen.
- The installer is not signed, so Windows may warn about an unknown publisher.

## Build
You need Node.js, Rust 1.99.1 and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for Windows.

```
npm ci
npm test
npx tauri build --bundles nsis
```

`npx vite` runs the interface in a browser at http://localhost:5198.

## Code
| Path | Contents |
|---|---|
| `src/` | Interface and engines (TypeScript, three.js, WebGL2) |
| `src-tauri/` | Desktop shell (Tauri 2) |
| `public/lib/` | Thumbnails of the ready-made materials; after changing `presets.ts`, run `node e2e/lib.mjs 0 1` while `npx vite` is running |
| `tests/`, `e2e/` | `npm test`; browser checks such as `node e2e/t2.mjs` while `npx vite` is running |
| `scripts/licences.py` | Writes the licence texts of bundled components to `public/licences.txt`; run it after changing dependencies |
| `scripts/build.ps1` | The author's own Windows build script; it expects a particular folder layout |

- `nodes.ts` holds the node types (GLSL), `graph.ts` evaluates the graph, `presets.ts` holds the ready-made materials. All of them are our own graphs, with no outside images.
- `sdf.ts` and `worker.ts` turn clay into a mesh, `unwrap.ts` makes UVs, `mesh.ts` reads models and computes wear maps.
- `paint.ts` combines the layers. The document and paint textures are immutable, so undo goes back to an earlier identity.
- `work.ts` holds the five workspaces, `view.ts` the 3D view, `trace.ts` the path-traced render.
- `three-gpu-pathtracer` is pinned to 0.0.28 because later versions have no WebGL tracer.
- `.stpmatter` is a project and `.stpmat` a single material; both are zip files.
- `STIPPLA_WINDOW="x,y,width,height"` opens the app at that place with separate test data.
- `src/tokens.css` and `src/home.css` are shared by the Stippla apps.

## Licence
GPL-3.0-or-later, see `LICENSE`. Licences of bundled components are in `public/licences.txt` and in the app under About.
