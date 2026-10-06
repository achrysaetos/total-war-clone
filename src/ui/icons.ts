import type { UnitDef, UnitRole } from '../sim/types';

const ROLE_GLYPH: Record<UnitRole, string> = {
  sword: '<path d="M30 8 L34 8 L34 52 L38 56 L26 56 L30 52 Z" /><rect x="22" y="56" width="20" height="4"/><rect x="30" y="60" width="4" height="10"/>',
  spear: '<path d="M32 4 L37 18 L33.5 18 L33.5 72 L30.5 72 L30.5 18 L27 18 Z"/>',
  skirmisher: '<path d="M14 64 L48 10 L50 12 L17 66 Z"/><path d="M48 6 L54 4 L52 10 Z"/><path d="M22 66 L52 22 L54 24 L25 68 Z"/>',
  archer: '<path d="M22 6 Q52 38 22 70" fill="none" stroke-width="4"/><path d="M22 6 L22 70" fill="none" stroke-width="1.5"/><path d="M14 38 L50 38 L46 34 M50 38 L46 42" fill="none" stroke-width="2.5"/>',
  slinger: '<circle cx="44" cy="20" r="6"/><path d="M20 66 Q24 30 44 20" fill="none" stroke-width="3"/>',
  cavalry: '<path d="M12 50 Q14 36 26 34 L40 30 L46 18 L54 22 L50 34 Q52 50 46 52 L44 64 L40 64 L40 54 L24 54 L22 64 L18 64 L18 54 Z"/>',
  shock_cavalry: '<path d="M12 50 Q14 36 26 34 L40 30 L46 18 L54 22 L50 34 Q52 50 46 52 L44 64 L40 64 L40 54 L24 54 L22 64 L18 64 L18 54 Z"/><path d="M8 26 L44 12" stroke-width="3"/>',
  general: '<path d="M32 6 L38 22 L56 22 L42 32 L48 50 L32 40 L16 50 L22 32 L8 22 L26 22 Z"/>',
};

export const FACTION_COLORS = {
  rome: { field: '#8e1c16', trim: '#d9b45a', ink: '#f3e6c4' },
  gaul: { field: '#24497e', trim: '#c9cfd6', ink: '#eef2f6' },
} as const;

/** Unit-card fallback art: a role glyph on the faction's colours. */
export function unitIconSvg(def: UnitDef): string {
  const c = FACTION_COLORS[def.faction];
  return `<svg viewBox="0 0 64 76" xmlns="http://www.w3.org/2000/svg">
    <defs><linearGradient id="g${def.id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.field}" stop-opacity=".95"/><stop offset="1" stop-color="#1b1009"/></linearGradient></defs>
    <rect width="64" height="76" fill="url(#g${def.id})"/>
    <g fill="${c.ink}" stroke="${c.ink}" stroke-linejoin="round">${ROLE_GLYPH[def.role]}</g>
  </svg>`;
}

export function cardUrl(def: UnitDef): string {
  return `/assets/models/${def.models[0]}/card.png`;
}
