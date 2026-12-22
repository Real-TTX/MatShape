/* MatShape – the Derived feature: parts of another Part Studio of the same model, made here once more and following it. The kernel gets what the other studios are made of with the
   question (KernelClient.sources, client.js), each under "<studio>|<configuration>"; the states after their features are kept like those of the studio itself, so a source that did not
   change costs nothing. No DOM (tested in Node). */

import { configurationOf, configured } from './configure.js';
import { digest } from './kernel/digest.js';

/** The name a source goes by: its tab and the configuration of it that is wanted. */
const sourceKey = p => `${p.source}|${p.configuration || ''}`;

const derived = content => (content?.features || []).filter(f => f.type === 'derived' && !f.suppressed && f.params?.source);

/** What the Derived features of a studio need, also through other studios: { key: content (its configuration put in) | null (the tab is gone) }; null: nothing.
    find(tab id) -> its content or null; slim(content) -> what the kernel wants of it. */
export async function gather(content, find, slim) {
  let out = null;
  const look = async c => {
    for (const f of derived(c)) {
      const key = sourceKey(f.params);
      out ||= {};
      if (key in out) continue;
      const found = find?.(f.params.source);
      out[key] = null;
      if (!found?.features) continue;
      const own = configured(found, f.params.configuration || null);
      out[key] = { ...(await slim(own)), rollback: null, ...(f.params.configuration && !configurationOf(found, f.params.configuration) ? { asWritten: true } : {}) };   // the configuration is gone
      await look(own);
    }
  };
  await look(content);
  return out;
}

/** What a Derived feature stands for besides its own values: a short text that is another one when a source (or a source of it) changed. */
export function sourceMark(f, sources, seen = []) {
  if (f.type !== 'derived' || !f.params?.source) return '';
  const key = sourceKey(f.params), c = sources?.[key];
  if (!c || seen.includes(key)) return key;
  return digest(JSON.stringify([c.features, c.parts, c.format, c.asWritten]) + derived(c).map(x => sourceMark(x, sources, [...seen, key])).join());
}

/**
 * The feature. h: { FeatureError, sources, chain (the sources that are being made), build(content, key) -> { parts: [Part with name, color], status, threads }, findMatrix(params),
 * moved(part, matrix), relabel(body of a part, name -> name), newPart, warn }
 */
export function derivedFeature(ctx, h) {
  const { FeatureError } = h;
  return f => {
    const p = f.params, key = sourceKey(p);
    if (!p.source) throw new FeatureError('Feature.NoSource');
    if (h.chain.includes(key)) throw new FeatureError('Feature.DerivedCircle');
    const content = h.sources?.[key];
    if (!content) throw new FeatureError('Feature.SourceGone');
    const made = h.build(content, key), states = Object.values(made.status);
    if (states.some(s => s.key === 'Feature.DerivedCircle')) throw new FeatureError('Feature.DerivedCircle');
    const wanted = p.parts?.length ? p.parts.map(id => made.parts.find(x => x.id === id)).filter(Boolean) : made.parts;
    if (!wanted.length) throw new FeatureError(p.parts?.length ? 'Feature.SourceParts' : 'Feature.SourceEmpty');
    const matrix = h.matrix(p), prefix = name => `${f.id}/${name}`;
    for (const part of wanted) h.newPart(`${f.id}.${part.id}`, h.relabel(matrix ? h.moved(part, matrix) : part.bodies || part.manifold, prefix), { name: part.name, color: part.color, material: part.material, density: part.density });
    made.threads.forEach((t, fid) => { if (!t.marks) ctx.threads.set(prefix(fid), t); });
    if (content.asWritten) h.warn('Feature.SourceConfiguration');
    else if (p.parts?.length > wanted.length) h.warn('Feature.PartsMissing', p.parts.length - wanted.length);
    else if (states.some(s => s.state === 'error')) h.warn('Feature.SourceErrors');
  };
}

/** The other Part Studios of the open model, for the dialog of Derived (feature-forms.js): set by connectStudios, empty without the editor. */
export const studios = { list: () => [], parts: async () => [] };

/** Lets the kernel and the dialog find the other tabs. */
export function connectStudios(app) {
  const { state } = app, content = id => app.saving.store.content(id);
  state.kernel.sources = content;
  /** [{ id, name, configurations: [{ id, name }] }] but the open one. */
  studios.list = () => app.saving.store.tabs().filter(s => s.id !== state.studio?.id && s.content?.features && !s.content.drawing && !s.content.assembly).map(s => ({ id: s.id, name: s.name, configurations: s.content.configurations || [] }));
  /** The parts a studio makes: [{ id, name, color }]. */
  studios.parts = async (id, configuration) => {
    const found = content(id);
    if (!found) return [];
    const result = await state.kernel.regenerate(configured(found, configuration || null), state.model.units, 'source');
    if (!result) return [];
    const parts = result.parts.map(p => ({ id: p.id, name: app.parts.name(p), color: p.color }));
    state.kernel.release(result);
    return parts;
  };
}
