occt-wasm 5.28.0: OpenCascade Technology 8 (OCCT) as WebAssembly, copied unchanged from the npm package "occt-wasm" (https://github.com/andymai/occt-wasm):
index.js, types.js, xcaf-document.js, svg.js, png.js, views.js, font5x7.js, occt-wasm.js, occt-wasm.wasm and the licence files.

Licences: the WebAssembly is LGPL-2.1 with the OCCT exception (LICENSE_LGPL_21.txt, OCCT_LGPL_EXCEPTION.txt), RapidJSON in it MIT (LICENSE_RAPIDJSON.txt), the JavaScript
MIT or Apache-2.0 (LICENSE-MIT, LICENSE-APACHE). SOURCE.txt says where the source is and how it is built. Both files can be replaced by a changed build of the same version.

It is the exact geometry kernel of the editor and runs only in the worker js/cad/kernel/worker.js: its code builds functions at run time (embind, new Function), so that worker has a
Content-Security-Policy of its own (Infrastructure.cs, SecurityHeaders); the pages keep the strict one. It needs a browser with tail calls, exceptions and SIMD of WebAssembly; others
work with the mesh kernel (lib/manifold).
Do not edit. Update: npm pack occt-wasm, copy the files, change OCCT in js/cad/kernel/worker.js and VERSION in sw.js, run the tests in tests/geometry.
