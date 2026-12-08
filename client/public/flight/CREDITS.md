# SKY flight asset credits

## Detailed propeller aircraft

Cessna 172P Skyhawk model from the FlightGear c172p-team project. Original author David Megginson and the full upstream contributor roster are retained in the source bundle. Propeller blade modelling is credited upstream to Syd Adams and Heiko Schulz. No contributor, manufacturer, school or aircraft operator endorsement is implied.

Source: https://github.com/c172p-team/c172p

Source snapshot: 66ae50bd092ab2487caea3f53fbee7640920cdb9

License: GNU General Public License version 2. The converted aircraft and source remain GPL-covered, not an attribution-only license. Full license: [C172P-LICENSE.txt](C172P-LICENSE.txt). Corresponding source, unchanged original textures, author notices and reproducible Assimp/Pillow conversion script: [c172p-source.zip](c172p-source.zip).

SKY adaptation, 8 December 2026: AC3D converted using Assimp 5.3 to glTF 2.0; color/normal textures resized proportionally to a maximum of1024px and embedded; physical paint/glass materials, scale, orientation and scene lighting adapted at runtime. Ground equipment and alternate blurred propeller geometry are excluded at runtime. Native GLB contains44,969 triangles,136 meshes and13 embedded images;3,062,408bytes, without external image/buffer resources. This is detailed simulator-derived geometry, not a scanned or ray-traced aircraft. The miniature landscape is an illustrative scene, not a real school or map.

## Static poster and earlier lightweight aircraft

“Small Airplane” by Vojtěch Balák, published12December2017 on Poly Pizza. Retained as the clearly static loading/reduced-motion fallback.

Source: https://poly.pizza/m/7cvx6ex-xfL

License: Creative Commons Attribution3.0 Unported (CC BY3.0), https://creativecommons.org/licenses/by/3.0/

Original model: https://static.poly.pizza/077afae1-24b7-4bac-a31d-53d367002a04.glb

Original poster: https://static.poly.pizza/077afae1-24b7-4bac-a31d-53d367002a04.jpg

The retained source poster is not recolored; it is a stylized low-poly rendering, not the detailed animated aircraft.

## Three.js atmospheric rendering

Cloud ray-box traversal adapted from the Three.js `webgl_volume_cloud` example. Copyright2010–2026 Three.js authors, MIT. The density field, daylight shading, capped quality and native-scroll choreography are adapted for SKY. Full notice: [THREE-LICENSE.txt](THREE-LICENSE.txt).

Reference: https://github.com/mrdoob/three.js/blob/dev/examples/webgl_volume_cloud.html

Three.js and Assimp are used as open-source rendering/conversion tools; no AI-generated video or paid media was used.

## Photographic terrain

Aerial Grass Rock by Rob Tuytel, Poly Haven: https://polyhaven.com/a/aerial_grass_rock . Diffuse, OpenGL normal and roughness maps are locally resized to1024px WebP. Asset license CC0: https://polyhaven.com/license . Only actual material maps are used, not the website's rendered previews or branding. Coherent terrain, roads and architecture are deterministic SKY scene geometry, not a scanned map.

## Textured woodland

EZ-Tree by Daniel Greenheck: https://github.com/dgreenheck/ez-tree . Pinned library1.1.0, MIT license; full notice: [EZ-TREE-LICENSE.txt](EZ-TREE-LICENSE.txt). Ash, oak and pine branch/leaf geometry is generated offline by `scripts/build-flight-forest.mjs`, normalized and instanced with varied placement, proportions and tint. Source leaf and bark atlases are locally resized; standard and low-power meshes are separately prepared. The full generation library and its unused texture set are not imported by the live page. Trees do not run an idle wind animation; idle motion remains the aircraft propeller only.

Microsoft Flight Simulator was a user-provided fidelity reference, not an asset source or quality-equivalence claim. No proprietary simulator assets, AI-generated video, paid media, real-world school model or manufacturer endorsement is used.
