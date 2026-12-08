# Official NASA 3D models

These three GLB 2.0 files are unchanged downloads from official NASA model pages, retrieved on 2026-12-08. Their combined size is **24,078,216 bytes**: 24.078216 MB, or approximately 22.963 MiB. Each is below 15,000,000 bytes. No generated geometry, replacement silhouettes, generated imagery, or video is included. No conversion or dependency changes were needed.

All geometry, materials, and textures are embedded. None requires Draco, Meshopt, KTX2, an external texture, or an external buffer. Saturn V optionally uses WebP with embedded PNG fallbacks. GLB headers/chunk lengths were checked, all embedded images decoded successfully, and all three files imported through Assimp. A browser render test was not performed because this acquisition task explicitly requested no browser.

`manifest.json` contains full-precision default-scene bounds, every node's local transform, mesh-local and transformed vertex bounds, mesh primitives, material definitions, texture/image dimensions and hashes, animation channels, original source URLs, and SHA-256 hashes. Its `three_js_sanitized_name` field is calculated using the installed Three.js `PropertyBinding.sanitizeNodeName`. Raw glTF node indices are canonical; GLTFLoader can add suffixes if names collide.

## Usage and credits

These files are **not asserted to be CC0**. NASA's current media guidelines cover texture maps and polygon data, and state that NASA content generally is not subject to copyright in the United States. Factual, educational, and informational uses are permitted subject to those guidelines, with NASA acknowledged as the source and no implied endorsement. This is not a blanket waiver of third-party rights. NASA-hosted material identified as third-party copyright requires permission from its owner. No such third-party copyright notice was identified on the cited model pages or in their glTF asset metadata. [4]

NASA insignia, logotypes, and identifiers are separately protected. The Hubble texture atlas visibly includes NASA and ESA marks. The files preserve all original markings; acquiring these models does not clear their use as brand decoration. NASA states that clearances may be necessary for imagery including NASA logos used as cover art or promotional content. A commercial promotional homepage should review this restriction before launch and must not imply NASA or ESA affiliation or endorsement. [4]

Suggested factual source credit: “3D model sources: NASA/Michael D. Carbajal; NASA Visualization Technology Applications and Development; NASA/JPL-Caltech. No affiliation or endorsement implied.” Maintain the specific per-model source credits below wherever individual models are credited.

## Saturn V — `saturn-v.glb`

Source credit: **NASA/Michael D. Carbajal**. The official page lists this model as an April 14, 2025 GLB download. [1]

- Local path: `/home/ubuntu/skystudio/client/public/research-objects/saturn-v.glb`
- Public asset path: `/research-objects/saturn-v.glb`
- Original download: <https://assets.science.nasa.gov/content/dam/science/cds/3d/resources/model/saturn-v/Saturn%20V.glb>
- Exact file size: **927,212 bytes**.
- SHA-256: `6c44497bce54ee0b09d0edb8e33a6f484762a320dab1c54b383e434f5bba06b5`
- Geometry: **23 nodes, 22 meshes, 52 glTF primitives, 22,416 primitive vertex entries, 34,814 triangles**. Vertex entries are summed per primitive, not a deduplicated geometric vertex count.
- Appearance: **13 materials, 4 textures, 8 embedded images**. The images are four 1000 × 1000 WebP/PNG fallback pairs. Original mapped red USA lettering was inspected. Materials and separate engine/fin-like geometry supply detail; this is not a smooth substitute silhouette.
- Extensions used: `KHR_materials_specular`, `EXT_texture_webp`. Neither is required for decoding the geometry; no Draco.

Exact default-scene vertex bounds in unmodified asset coordinates:

```text
min    [-1.019405961, -0.140890002, -0.264097989]
max    [ 0.994895995, 12.845923424,  1.750203967]
size   [ 2.014301956, 12.986813426,  2.014301956]
center [-0.012254983,  6.352516711,  0.743052989]
```

The long axis is +Y. The model is substantially off-center in Y and Z, so center a wrapper using the listed center before scaling it for display. These are raw glTF dimensions, not the physical 110-meter launch-vehicle dimensions.

There are **23 animation records, but all have zero duration and no changing output values**. They are imported constant pose tracks, not usable launch or staging animations. The entire rocket body is the multi-primitive `pCylinder1` node, and several of its material primitives span multiple stage regions. It is **not independently stage-rigged**. Separate meshes at the base support small part movements; do not label generic names as specific hardware without verifying their identity visually. The five `polySurfa*` nodes occupy approximately Y = -0.141 to 0.437, while the base fin-like nodes occupy approximately Y = 0.279 to 0.689.

Complete node inventory, `index: raw name → Three.js sanitized name`:

```text
 0: group1 gro   → group1_gro
 1: group1 pCo   → group1_pCo
 2: group10 pC   → group10_pC
 3: group11 pC   → group11_pC
 4: group3 gro   → group3_gro
 5: group6 pCu   → group6_pCu
 6: group7 pCu   → group7_pCu
 7: group8 pCy   → group8_pCy
 8: group9 pCy   → group9_pCy
 9: pCone2 gro   → pCone2_gro
10: pCube1 gr1   → pCube1_gr1
11: pCube1 gro   → pCube1_gro
12: pCylinder1  → pCylinder1
13: pCylinder2  → pCylinder2
14: pCylinder3  → pCylinder3
15: pCylinder4  → pCylinder4
16: pCylinder5  → pCylinder5
17: polySurfa1  → polySurfa1
18: polySurfa2  → polySurfa2
19: polySurfa3  → polySurfa3
20: polySurfa4  → polySurfa4
21: polySurfac  → polySurfac
22: saturnv_ca  → saturnv_ca
```

Node 22, `saturnv_ca`, is the scene root and parents nodes 0–21. Preserve that hierarchy or manipulate an outer wrapper for scroll rotation and lift.

## Hubble Space Telescope — `hubble.glb`

Source credit: **NASA Visualization Technology Applications and Development (VTAD)**, as stated on the official Hubble resource page. [2]

- Local path: `/home/ubuntu/skystudio/client/public/research-objects/hubble.glb`
- Public asset path: `/research-objects/hubble.glb`
- Original download: <https://assets.science.nasa.gov/content/dam/science/psd/solar/2023/09/h/Hubble.glb?emrc=6b17f6bf7e13a>
- Exact file size: **11,463,124 bytes**.
- SHA-256: `e6a40640d6846e8f5d9438821ebe2d7de730c8dadba1cc9dfdbcc148ff1052cd`
- Geometry: **11 nodes, 11 meshes, 11 primitives, 22,520 primitive vertex entries, 21,129 triangles**.
- Appearance: **10 materials, 10 textures, 10 embedded PNG images; 7 distinct image payloads**. Dimensions range from 128 × 128 to 1024 × 1024, including a 512 × 512 foil normal map. Surface atlases contain foil, panel hardware, markings, and antenna details; the real atlas was inspected. Some image names end in `.jpg`, but their actual embedded MIME type is PNG.
- No glTF extensions, animation clips, or skins.

Exact default-scene vertex bounds in unmodified asset coordinates:

```text
min    [-5.533473835, -6.214977328, -6.343234489]
max    [ 5.533465480, 10.511965688,  6.017541793]
size   [11.066939315, 16.726943016, 12.360776282]
center [-0.000004178,  2.148494180, -0.162846348]
```

The telescope body is oriented mainly along Y; deployed hardware extends in X and Z. Use the complete bounds rather than an assumed cylindrical diameter when framing the model. Source scale has not been verified against physical telescope dimensions.

Nodes are mainly **material groups**, not independent mechanical assemblies. `shiny_panel`, `tex_01`, `tex_02`, `AO_1`, and `foil_silver` each aggregate parts over broad ranges. The two solar-array wings are **not separately named or hinged**, so panel unfolding would require geometry segmentation or grouping beyond these unchanged source files. Whole-object scroll rotation and gentle translation are straightforward.

Complete node inventory; all names are unchanged by Three.js sanitization:

```text
 0: alpha_tex01
 1: AO_1
 2: AO_light
 3: foil_gold
 4: foil_silver
 5: shiny_panel
 6: shiny_panel_cylinder
 7: tex_01
 8: tex_02
 9: tex_03
10: _root
```

Node 10, `_root`, parents nodes 0–9 and itself carries a fully transparent placeholder cube primitive. It is a Mesh rather than a pure Group. Animate `gltf.scene` or an outer wrapper, not an assumption that `_root` contains only the telescope shell.

## Mars 2020 Perseverance Rover — `perseverance.glb`

Source credit: **NASA/JPL-Caltech**, as stated on the official legacy resource page. [3]

- Local path: `/home/ubuntu/skystudio/client/public/research-objects/perseverance.glb`
- Public asset path: `/research-objects/perseverance.glb`
- Original download: <https://assets.science.nasa.gov/content/dam/science/psd/mars/resources/gltf_files/25042_Perseverance.glb?emrc=6b17e068ba034>
- Exact file size: **11,687,880 bytes**.
- SHA-256: `484f00aa5d3739b127b6d413e77149a2d74ae87b76ae57463c4b91965ffb4990`
- Geometry: **66 nodes, 65 meshes, 249 glTF primitives, 213,130 primitive vertex entries, 199,309 triangles**.
- Appearance: **48 materials, 37 textures, 24 embedded images; 23 distinct image payloads**. Images range from 64 × 64 to 1024 × 1024, including normal maps and fine instrument/arm atlases. Original surface and instrument atlases were visually inspected. The model includes the wheel/suspension system, articulated arm, coring drill, PIXL, WATSON, mast cameras, antennas, and radioisotope generator as real geometry/material groups.
- No glTF extensions, external decoders, animation clips, or skins.

The newer official 3D Resources page also offers a 4,987,176-byte GLB with a rig, 68 meshes, 199,521 triangles, and 23 animation records, but it requires `KHR_draco_mesh_compression`. [5] This larger legacy download was selected deliberately: it retains comparable detail at 199,309 triangles and provides immediate ordinary GLTFLoader compatibility while preserving the requested combined download budget. The newer candidate is not retained in the delivered directory.

Exact default-scene vertex bounds in unmodified asset coordinates:

```text
min    [-1.352290392, 0.000778139, -1.736322105]
max    [ 1.352290392, 2.233003736,  2.352452416]
size   [ 2.704580784, 2.232225597,  4.088774521]
center [ 0.000000000, 1.116890937,  0.308065156]
```

+Y is up. The deployed arm/instrument turret extends toward +Z; the radioisotope generator and rear hardware extend toward -Z. The default arm pose is extended, so its total length exceeds the chassis length. The near-zero ground Y makes ground placement easy; center the model for floating presentation. Dimensions are raw asset coordinates, not verified engineering measurements.

The arm hierarchy is intact:

```text
26 arm.003 → 25 arm.002 → 24 arm → 23 arm.004 → 22 turret_obj
22 turret_obj → 11 corring_drill, 12 cover_02, 13 cover_03,
                 15 hinge → 14 PIXL_cover_01,
                 16 PIXL, 17 turret_obj.002, 18 turret_obj.004,
                 19 turret_obj.006, 20 turret_parts, 21 WATSON
```

Small scroll-driven rotations can target the arm joints, keeping their existing transforms as the rest pose. There is no built-in animation to scrub. Secondary cables and some parts are separate scene roots, so large arm motions can detach them visually. The `bottom`/`top` mast assembly does **not** parent the separate `head` assembly in this legacy GLB; group relevant assemblies before substantial mast motion. `head` already parents its four camera/microphone components. `Wheels_objs` is a combined multi-primitive mesh containing all wheels, with no separate wheel pivot nodes. The rover has 249 primitives and therefore potentially many draw calls; it is the most expensive model of the three despite its bounded file size.

Complete node inventory, `index: raw name → Three.js sanitized name`:

```text
 0: Body                       → Body
 1: hazcams_front              → hazcams_front
 2: hazcams_front_cover        → hazcams_front_cover
 3: hazcams_rear               → hazcams_rear
 4: hazcams_rear_cover_l       → hazcams_rear_cover_l
 5: hazcams_rear_cover_r       → hazcams_rear_cover_r
 6: hazcams_rear_wiring        → hazcams_rear_wiring
 7: microphones               → microphones
 8: Wheels_objs               → Wheels_objs
 9: suspension                → suspension
10: arm.001                   → arm001
11: corring_drill             → corring_drill
12: cover_02                  → cover_02
13: cover_03                  → cover_03
14: PIXL_cover_01             → PIXL_cover_01
15: hinge                     → hinge
16: PIXL                      → PIXL
17: turret_obj.002            → turret_obj002
18: turret_obj.004            → turret_obj004
19: turret_obj.006            → turret_obj006
20: turret_parts              → turret_parts
21: WATSON                    → WATSON
22: turret_obj                → turret_obj
23: arm.004                   → arm004
24: arm                       → arm
25: arm.002                   → arm002
26: arm.003                   → arm003
27: lab                       → lab
28: rtg                       → rtg
29: antenna_uhf               → antenna_uhf
30: antenna_hg                → antenna_hg
31: antenna_lg                → antenna_lg
32: Body.002                  → Body002
33: Body.003                  → Body003
34: Body_Parts.001            → Body_Parts001
35: RIMFAX                    → RIMFAX
36: Name_Chips                → Name_Chips
37: bottom.002                → bottom002
38: bottom.003                → bottom003
39: probe.001                 → probe001
40: top                       → top
41: bottom                    → bottom
42: lens                      → lens
43: Mastcam_Z_cams            → Mastcam_Z_cams
44: microphones.001           → microphones001
45: NavCams                   → NavCams
46: head                      → head
47: probe                     → probe
48: base                      → base
49: bottom.001                → bottom001
50: Up_Look_Camera            → Up_Look_Camera
51: Down_Look_Camera          → Down_Look_Camera
52: arm_01                    → arm_01
53: arm_01_pivot              → arm_01_pivot
54: arm_01_joint              → arm_01_joint
55: arm_02                    → arm_02
56: arm_02.001                → arm_02001
57: arm_02_pivot              → arm_02_pivot
58: arm_02_joint              → arm_02_joint
59: pan_end cover             → pan_end_cover
60: Body_Parts                → Body_Parts
61: calibration_target        → calibration_target
62: part_01                   → part_01
63: calibration_target_bracket → calibration_target_bracket
64: box                       → box
65: arm_cable_etc             → arm_cable_etc
```

## References

[1]: https://science.nasa.gov/3d-resources/saturn-v/ "NASA Saturn V official 3D model and source credit"
[2]: https://science.nasa.gov/resource/hubble-space-telescope-3d-model/ "NASA Hubble Space Telescope official 3D model and VTAD credit"
[3]: https://science.nasa.gov/resource/mars-perseverance-rover-3d-model/ "NASA Perseverance official non-Draco 3D model and JPL-Caltech credit"
[4]: https://www.nasa.gov/nasa-brand-center/images-and-media/ "NASA Images and Media Usage Guidelines"
[5]: https://science.nasa.gov/3d-resources/mars-2020-perseverance-rover/ "NASA newer Mars 2020 Perseverance Rover 3D model"
