# three.js 0.187.0 (MIT) for the Holo 3D Viewer

`holo3d.bundle.min.js` is three.js 0.187.0 (npm `three`) with OrbitControls, GLTFLoader, STLLoader, OBJLoader, the bloom
post-processing passes (EffectComposer, RenderPass, UnrealBloomPass, OutputPass), MeshSurfaceSampler,
RoundedBoxGeometry and BufferGeometryUtils, bundled into one ES module, so `assimilis-holo-objects.js` can `import()` it without an import map.

Rebuild:

    npm pack three@0.187.0 && tar -xzf three-0.187.0.tgz && cd package
    printf "export * from './build/three.module.js';\nexport { OrbitControls } from './examples/jsm/controls/OrbitControls.js';\nexport { GLTFLoader } from './examples/jsm/loaders/GLTFLoader.js';\nexport { STLLoader } from './examples/jsm/loaders/STLLoader.js';\nexport { OBJLoader } from './examples/jsm/loaders/OBJLoader.js';\nexport { EffectComposer } from './examples/jsm/postprocessing/EffectComposer.js';\nexport { RenderPass } from './examples/jsm/postprocessing/RenderPass.js';\nexport { UnrealBloomPass } from './examples/jsm/postprocessing/UnrealBloomPass.js';\nexport { OutputPass } from './examples/jsm/postprocessing/OutputPass.js';\nexport { MeshSurfaceSampler } from './examples/jsm/math/MeshSurfaceSampler.js';\nexport { RoundedBoxGeometry } from './examples/jsm/geometries/RoundedBoxGeometry.js';\nexport { mergeVertices, mergeGeometries } from './examples/jsm/utils/BufferGeometryUtils.js';\n" > holo3d-entry.js
    npx esbuild@0.25.10 holo3d-entry.js --bundle --format=esm --minify --legal-comments=none --outfile=holo3d.bundle.min.js

`LICENSE` is three.js's licence and must stay with the file.
