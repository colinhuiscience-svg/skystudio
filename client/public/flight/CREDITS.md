# SKY flight asset credits

## Detailed propeller aircraft

Cessna 172P Skyhawk model from the FlightGear c172p-team project. Original author David Megginson and the full upstream contributor roster are retained in the source bundle. Propeller blade modelling is credited upstream to Syd Adams and Heiko Schulz. No contributor, manufacturer, school or aircraft operator endorsement is implied.

Source: https://github.com/c172p-team/c172p

Source snapshot: 66ae50bd092ab2487caea3f53fbee7640920cdb9

License: GNU General Public License version 2. The converted aircraft and source remain GPL-covered, not an attribution-only license. Full license: [C172P-LICENSE.txt](C172P-LICENSE.txt). Corresponding source, unchanged original textures, author notices and reproducible Assimp/Pillow conversion script: [c172p-source.zip](c172p-source.zip).

SKY adaptation, 8 December 2026: AC3D converted using Assimp 5.3 to glTF 2.0; color/normal textures resized proportionally to a maximum of1024px and embedded; physical paint/glass materials, orientation and scene lighting adapted at runtime. Ground equipment and alternate blurred propeller geometry are excluded at runtime. Native GLB contains44,969 triangles,136 meshes and13 embedded images;3,062,408bytes, without external image/buffer resources. This is detailed simulator-derived geometry, not a scanned or ray-traced aircraft. The cloud flight is illustrative, not a real school, map, flight simulator or manufacturer endorsement.

## Existing sky photograph and photographic clouds

The recognizable existing SKY background remains `../sky-clouds.webp`, unchanged. The cloud-only revision derives three alpha sheets from its actual photographic pixels: [clouds/cloud-bank.webp](clouds/cloud-bank.webp), [clouds/cloud-shelf.webp](clouds/cloud-shelf.webp) and [clouds/cloud-wisp.webp](clouds/cloud-wisp.webp). Blue sky is matted out and crop borders feathered; RGB source pixels are retained. No new image or video is generated. `scripts/build-flight-clouds.py` reproduces the crops and alpha treatment; [clouds/manifest.json](clouds/manifest.json) records the source hash, crops and file sizes. This adaptation does not assign a new license to the existing photograph.

Photographic cloud sheets provide bounded world-space depth, including software WebGL. Hardware may also render the volumetric layer below. The result is an illustrative browser cloudscape, not certified meteorological simulation or simulator-quality photorealism. Terrain, buildings, roads, vegetation, water and runway scenery from the earlier design have been removed from the current scene and their unused generated assets removed.

## Three.js atmospheric rendering

Cloud ray-box traversal adapted from the Three.js `webgl_volume_cloud` example. Copyright2010–2026 Three.js authors, MIT. The density field, daylight shading, capped quality and native-scroll choreography are adapted for SKY. Full notice: [THREE-LICENSE.txt](THREE-LICENSE.txt).

Reference: https://github.com/mrdoob/three.js/blob/dev/examples/webgl_volume_cloud.html

Three.js and Assimp are used as open-source rendering/conversion tools; no AI-generated video or paid media was used.

## Earlier lightweight aircraft, retained attribution

“Small Airplane” by Vojtěch Balák, published12December2017 on Poly Pizza. Its model/poster remain as earlier assets with attribution; they are no longer displayed as the homepage loading/reduced-motion fallback. Current fallback is the existing sky photograph.

Source: https://poly.pizza/m/7cvx6ex-xfL

License: Creative Commons Attribution3.0 Unported (CC BY3.0), https://creativecommons.org/licenses/by/3.0/

Original model: https://static.poly.pizza/077afae1-24b7-4bac-a31d-53d367002a04.glb

Original poster: https://static.poly.pizza/077afae1-24b7-4bac-a31d-53d367002a04.jpg

The retained source poster is not recolored; it is a stylized low-poly rendering, not the detailed animated aircraft. Earlier terrain/tree provenance remains in Git history; it is not part of the cloud-only live scene.
