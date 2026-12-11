'use client';

import { focusedTypeIds, productTypes } from '@katondo/contracts';
import PatternArt from './PatternArt';
import { recordConversion, useVariant } from '../lib/experiments';

/**
 * "Shop by type" on the home page. Experiment `home_category_choices` (Hick's law):
 * "focused" shows five main types and a More chip; control shows all of them.
 */
export default function TypeRail() {
  const variant = useVariant('home_category_choices', { exposeOnRender: true });
  const focused = variant === 'focused';
  const shown = focused ? productTypes.filter((type) => (focusedTypeIds as readonly string[]).includes(type.id)) : productTypes;
  return (
    <nav className="type-rail" aria-label="Shop by type">
      {shown.map((type) => (
        <a key={type.id} href={`/browse?type=${type.id}`} className="type-chip" onClick={() => recordConversion('category_clicked', true)}>
          <span className="type-swatch"><PatternArt type={type.id} label="" /></span>
          {type.label}
        </a>
      ))}
      {focused && <a href="/browse" className="type-chip" onClick={() => recordConversion('category_clicked', true)}>More types</a>}
    </nav>
  );
}
