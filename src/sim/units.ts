import type { UnitDef } from './types';

const INF = { walkSpeed: 1.5, runSpeed: 4.4, mass: 80, spacing: [1.0, 1.15] as const };
const LIGHT = { walkSpeed: 1.6, runSpeed: 5.0, mass: 72, spacing: [1.5, 1.6] as const };
const CAV = { walkSpeed: 3.2, runSpeed: 9.5, mass: 550, spacing: [1.7, 3.2] as const };

export const UNITS: readonly UnitDef[] = [
  {
    id: 'rome_hastati', name: 'Hastati', faction: 'rome', cls: 'infantry', role: 'sword',
    men: 160, hp: 100, meleeAttack: 32, meleeDefense: 30, weaponDamage: 28, apDamage: 7, chargeBonus: 14,
    armor: 45, shield: 40, leadership: 50, ...INF,
    missile: { kind: 'javelin', range: 35, ammo: 2, damage: 28, ap: 18, reload: 6, accuracy: 0.45, speed: 22 },
    abilities: ['testudo'], attributes: [], models: ['rome_hastati'], cost: 400,
    description: 'Young citizens armed with gladius, scutum and pila. They throw a volley before closing.',
  },
  {
    id: 'rome_triarii', name: 'Triarii', faction: 'rome', cls: 'infantry', role: 'spear',
    men: 120, hp: 110, meleeAttack: 30, meleeDefense: 42, weaponDamage: 24, apDamage: 8, chargeBonus: 10,
    armor: 60, shield: 45, leadership: 64, ...INF,
    abilities: ['shield_wall'], attributes: ['brace', 'encourage'], models: ['rome_triarii'], cost: 620,
    description: 'Veteran spearmen of the third line. Steady, armoured, and deadly to charging horse.',
  },
  {
    id: 'rome_velites', name: 'Velites', faction: 'rome', cls: 'missile', role: 'skirmisher',
    men: 120, hp: 85, meleeAttack: 22, meleeDefense: 18, weaponDamage: 20, apDamage: 4, chargeBonus: 6,
    armor: 10, shield: 25, leadership: 34, ...LIGHT,
    missile: { kind: 'javelin', range: 60, ammo: 8, damage: 30, ap: 16, reload: 5.5, accuracy: 0.5, speed: 24 },
    attributes: ['guerrilla'], models: ['rome_velites'], cost: 300,
    description: 'Light skirmishers who harass the enemy line with javelins and run from melee.',
  },
  {
    id: 'rome_archers', name: 'Cretan Archers', faction: 'rome', cls: 'missile', role: 'archer',
    men: 120, hp: 80, meleeAttack: 18, meleeDefense: 16, weaponDamage: 18, apDamage: 2, chargeBonus: 4,
    armor: 15, shield: 0, leadership: 38, ...LIGHT,
    missile: { kind: 'arrow', range: 150, ammo: 30, damage: 22, ap: 6, reload: 4.5, accuracy: 0.42, speed: 55 },
    attributes: [], models: ['rome_archer'], cost: 450,
    description: 'Mercenary bowmen from Crete with long range and plentiful arrows.',
  },
  {
    id: 'rome_equites', name: 'Equites', faction: 'rome', cls: 'cavalry', role: 'cavalry',
    men: 60, hp: 150, meleeAttack: 30, meleeDefense: 24, weaponDamage: 30, apDamage: 8, chargeBonus: 28,
    armor: 35, shield: 30, leadership: 50, ...CAV,
    abilities: ['wedge'], attributes: [], models: ['rome_eques', 'horse'], cost: 560,
    description: 'Wealthy citizens on horseback. Best used on the flanks and against the enemy rear.',
  },
  {
    id: 'rome_general', name: "General's Bodyguard", faction: 'rome', cls: 'cavalry', role: 'general',
    men: 40, hp: 220, meleeAttack: 40, meleeDefense: 34, weaponDamage: 34, apDamage: 12, chargeBonus: 32,
    armor: 60, shield: 35, leadership: 75, ...CAV,
    abilities: ['wedge', 'rally', 'inspire'], attributes: ['encourage'], models: ['rome_general', 'horse'], cost: 900,
    description: 'The general and his companions. Their presence steadies nearby troops; their death shakes the army.',
  },
  {
    id: 'gaul_warband', name: 'Sword Warband', faction: 'gaul', cls: 'infantry', role: 'sword',
    men: 160, hp: 110, meleeAttack: 40, meleeDefense: 27, weaponDamage: 32, apDamage: 7, chargeBonus: 26,
    armor: 28, shield: 35, leadership: 52, ...INF,
    abilities: ['warcry'], attributes: ['frighten'], models: ['gaul_swordsman'], cost: 360,
    description: 'Fierce tribal swordsmen with long oval shields who hit hard on the charge.',
  },
  {
    id: 'gaul_spearmen', name: 'Spear Warband', faction: 'gaul', cls: 'infantry', role: 'spear',
    men: 160, hp: 105, meleeAttack: 28, meleeDefense: 37, weaponDamage: 24, apDamage: 6, chargeBonus: 10,
    armor: 30, shield: 40, leadership: 52, ...INF,
    abilities: ['shield_wall'], attributes: ['brace'], models: ['gaul_spearman'], cost: 320,
    description: 'Tribesmen with long spears who hold the line and blunt cavalry charges.',
  },
  {
    id: 'gaul_skirmishers', name: 'Skirmisher Warband', faction: 'gaul', cls: 'missile', role: 'skirmisher',
    men: 120, hp: 85, meleeAttack: 22, meleeDefense: 16, weaponDamage: 18, apDamage: 4, chargeBonus: 6,
    armor: 10, shield: 25, leadership: 40, ...LIGHT,
    missile: { kind: 'javelin', range: 65, ammo: 10, damage: 32, ap: 18, reload: 5.5, accuracy: 0.5, speed: 24 },
    attributes: ['guerrilla'], models: ['gaul_skirmisher'], cost: 280,
    description: 'Young warriors who pelt the enemy with javelins before melting away.',
  },
  {
    id: 'gaul_slingers', name: 'Slingers', faction: 'gaul', cls: 'missile', role: 'slinger',
    men: 120, hp: 80, meleeAttack: 18, meleeDefense: 14, weaponDamage: 16, apDamage: 2, chargeBonus: 4,
    armor: 5, shield: 0, leadership: 32, ...LIGHT,
    missile: { kind: 'sling', range: 130, ammo: 32, damage: 24, ap: 10, reload: 4, accuracy: 0.45, speed: 45 },
    attributes: [], models: ['gaul_slinger'], cost: 300,
    description: 'Shepherds with slings whose stones dent helmets at range.',
  },
  {
    id: 'gaul_cavalry', name: 'Noble Horse', faction: 'gaul', cls: 'cavalry', role: 'shock_cavalry',
    men: 60, hp: 150, meleeAttack: 32, meleeDefense: 22, weaponDamage: 30, apDamage: 8, chargeBonus: 34,
    armor: 35, shield: 30, leadership: 52, ...CAV,
    abilities: ['wedge'], attributes: [], models: ['gaul_rider', 'horse'], cost: 600,
    description: 'Gallic aristocrats on fine horses. Devastating when they hit the flank.',
  },
  {
    id: 'gaul_general', name: "Chieftain's Bodyguard", faction: 'gaul', cls: 'cavalry', role: 'general',
    men: 40, hp: 220, meleeAttack: 42, meleeDefense: 30, weaponDamage: 34, apDamage: 12, chargeBonus: 36,
    armor: 55, shield: 35, leadership: 74, ...CAV,
    abilities: ['wedge', 'rally', 'inspire'], attributes: ['encourage', 'frighten'], models: ['gaul_chieftain', 'horse'], cost: 900,
    description: 'The chieftain and his sworn warriors.',
  },
];

export const UNIT_BY_ID: ReadonlyMap<string, UnitDef> = new Map(UNITS.map((u) => [u.id, u]));

export function unitDef(id: string): UnitDef {
  const def = UNIT_BY_ID.get(id);
  if (!def) throw new Error(`unknown unit ${id}`);
  return def;
}
