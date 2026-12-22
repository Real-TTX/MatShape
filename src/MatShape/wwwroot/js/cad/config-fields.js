/* MatShape – what a field of a dialog shows of the configurations: a value the shown configuration has for itself is marked with its name, because only this configuration changes with it;
   every other value that can differ gets a small button that makes it a column of the table. The fields (fields.js) call vary(); config-panel.js hears the event "ms-vary". */

import { isConfigurable } from './config-params.js';
import { el, icon, t } from './util.js';

const say = (node, detail) => node.dispatchEvent(new CustomEvent('ms-vary', { bubbles: true, detail }));

/** node: the field, or the button or switch, of the parameter `key` of the feature that is open. */
export function vary(ctx, key, node) {
  const { feature, isNew } = ctx, { base } = feature, own = !!base?.params?.[key], isField = node.classList.contains('mat-field');
  if (own) {
    node.classList.add('is-configured');
    const tip = t('Config.OnlyIn', base.name);
    if (isField) node.append(el('button', { type: 'button', class: 'ms-vary ms-vary--on', tabindex: '-1', title: tip, 'aria-label': tip, onclick: () => say(node, null) }, icon('configurations'), el('span', null, base.name)));
    else node.title = tip;
  } else if (isField && !isNew && isConfigurable(feature.type, key)) {
    node.append(el('button', { type: 'button', class: 'ms-vary', tabindex: '-1', title: t('Config.Vary'), 'aria-label': t('Config.Vary'), onclick: () => say(node, { feature: feature.id, key }) }, icon('configurations')));
  }
  return node;
}
