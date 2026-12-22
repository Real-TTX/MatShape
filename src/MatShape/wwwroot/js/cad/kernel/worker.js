/* MatShape – the Web Worker of the kernel: loads the two kernels and answers the questions of client.js, one after the other. The code of OpenCascade builds functions at run
   time (embind), so this script alone has a Content-Security-Policy that allows it (Infrastructure.cs, SecurityHeaders); the pages keep the strict one. */

import { loadKernel } from '../model.js';
import { KernelServer } from './server.js';

const ready = (async () => {
  const [manifold, occ] = await Promise.all([loadKernel(), exact().catch(e => { console.warn('MatShape: no exact kernel here', e?.message || e); return null; })]);
  return new KernelServer(manifold, occ);
})();

/** The release of occt-wasm in /lib/occt-wasm: part of the address, so the browser keeps the big file until it changes. */
const OCCT = '5.28.0';

/** OpenCascade, when this browser can run it (tail calls, exceptions and SIMD of WebAssembly). */
async function exact() {
  const { OcctKernel } = await import('/lib/occt-wasm/index.js');
  const { default: createModule } = await import('/lib/occt-wasm/occt-wasm.js');
  // it reports every file it writes: not to the console
  return OcctKernel.init({ wasm: '/lib/occt-wasm/occt-wasm.wasm?v=' + OCCT, createModule: options => createModule({ ...options, print: () => {}, printErr: () => {} }) });
}

self.onmessage = async ({ data: { id, op, args } }) => {
  try {
    const server = await ready;
    if (op === 'init') {
      server.resume(args);
      server.engine.begin = key => self.postMessage({ step: key });
      self.postMessage({ id, value: { exact: !!server.engine.exact } });
      return;
    }
    const { value, transfer } = server.ask(op, args);
    self.postMessage({ id, value }, transfer);
  } catch (e) {
    self.postMessage({ id, error: e?.message || String(e) });
  }
};
