"""The roster as data. Each soldier row names a body, a skin tone, a kit list and an animation style.

Kit entries are (function name in lib/kit.py, kwargs). Riders add kind='rider'; the horse is built by lib/horse.py.
"""
from dataclasses import dataclass, field

ROMAN = {"gender": 1.0, "age": 0.42, "muscle": 0.72, "weight": 0.5, "proportions": 0.62, "height": 0.45,
         "cupsize": 0.5, "firmness": 0.6, "race": {"asian": 0.05, "caucasian": 0.8, "african": 0.15}}
GAUL = {"gender": 1.0, "age": 0.45, "muscle": 0.75, "weight": 0.55, "proportions": 0.62, "height": 0.62,
        "cupsize": 0.5, "firmness": 0.6, "race": {"asian": 0.0, "caucasian": 1.0, "african": 0.0}}
TAN = (0.42, 0.24, 0.15)       # linear skin albedo: sun-tanned Mediterranean
FAIR = (0.56, 0.33, 0.23)      # ruddy, weathered Celtic


def tone(base, k):
    """Small per-model variation around a skin tone."""
    return tuple(round(c * k, 3) for c in base)

PLAID_RED = ((0.32, 0.06, 0.03), (0.12, 0.10, 0.04), (0.55, 0.42, 0.12), 0.09)
PLAID_GREEN = ((0.06, 0.12, 0.05), (0.30, 0.22, 0.07), (0.45, 0.06, 0.03), 0.08)
PLAID_BLUE = ((0.05, 0.08, 0.20), (0.40, 0.36, 0.28), (0.40, 0.05, 0.03), 0.1)
PLAID_BROWN = ((0.22, 0.14, 0.07), (0.38, 0.30, 0.18), (0.10, 0.06, 0.03), 0.07)

RED, GOLD, CREAM = (0.33, 0.025, 0.02), (0.62, 0.44, 0.12), (0.75, 0.66, 0.48)


def body(macro, **over):
    m = dict(macro); m.update(over)
    return m


@dataclass
class Soldier:
    id: str
    macro: dict
    tone: tuple
    style: str
    kit: list
    kind: str = 'infantry'           # infantry | light | rider
    card_zoom: float = 1.0


SOLDIERS = [
    Soldier('rome_hastati', ROMAN, TAN, 'gladius', [
        ('hair', dict(mat='hair_dark')), ('tunic', dict(mat='tunic_red')), ('mail', {}), ('belt', {}),
        ('greaves', dict(sides='l')), ('footwear', {}), ('montefortino', dict(crest='feathers')),
        ('shield', dict(kind='scutum', design='scutum', base=RED, accent=GOLD, accent2=CREAM)),
        ('sword', dict(kind='gladius')), ('pilum', {})]),
    Soldier('rome_triarii', body(ROMAN, age=0.62, weight=0.6), tone(TAN, 0.9), 'spear', [
        ('hair', dict(mat='hair_brown')), ('tunic', dict(mat='tunic_red')), ('mail', dict(sleeve=0.34)), ('shoulder_doubling', {}),
        ('belt', {}), ('greaves', dict(sides='lr')), ('footwear', {}), ('montefortino', dict(crest='horsehair')),
        ('shield', dict(kind='scutum', design='scutum', base=RED, accent=GOLD, accent2=CREAM, seed=2)),
        ('spear', dict(length=2.4))]),
    Soldier('rome_velites', body(ROMAN, age=0.3, muscle=0.6, weight=0.42), tone(TAN, 1.08), 'javelin', [
        ('hair', dict(mat='hair_dark')), ('tunic', dict(mat='tunic_white', sleeve=0.35)), ('belt', {}), ('footwear', {}),
        ('wolf_pelt', {}), ('shield', dict(kind='parma', design='parma', base=(0.30, 0.03, 0.02), accent=CREAM, accent2=GOLD)),
        ('javelins', dict(n=1, side='r', bone='wpn_r')), ('javelins', dict(n=2, side='l', bone='wpn_l', lod=0, spread=0.05, upright=True))], 'light'),
    Soldier('rome_archer', body(ROMAN, age=0.4, muscle=0.6, weight=0.45, height=0.4), tone(TAN, 0.82), 'bow', [
        ('hair', dict(mat='hair_dark')), ('tunic', dict(mat='tunic_white', sleeve=0.3, hem=0.2)), ('belt', dict(mat='leather_light')),
        ('footwear', {}), ('pilos', {}), ('bow', {}), ('quiver', {})], 'light'),
    Soldier('gaul_swordsman', body(GAUL, muscle=0.85), FAIR, 'longsword', [
        ('hair', dict(mat='hair_blond', length='long')), ('moustache', dict(mat='hair_blond')),
        ('trousers', dict(mat_name='bracae_red', plaid=PLAID_RED)), ('belt', dict(mat='leather_light')), ('footwear', {}), ('torc', {}),
        ('shield', dict(kind='oval', design='triskele', base=(0.07, 0.14, 0.06), accent=(0.62, 0.48, 0.1), accent2=(0.55, 0.5, 0.4))),
        ('sword', dict(kind='longsword'))]),
    Soldier('gaul_spearman', GAUL, tone(FAIR, 0.93), 'spear', [
        ('hair', dict(mat='hair_brown', length='long')), ('moustache', dict(mat='hair_brown')),
        ('tunic', dict(mat='tunic_green', sleeve=1.7, hem=0.3)), ('trousers', dict(mat_name='bracae_check', plaid=PLAID_BROWN)),
        ('belt', {}), ('footwear', {}), ('cloak', dict(mat='cloak_blue', length=0.35)),
        ('shield', dict(kind='oval', design='rings', base=(0.06, 0.09, 0.22), accent=(0.6, 0.55, 0.45), accent2=(0.45, 0.06, 0.03), seed=3)),
        ('spear', dict(length=2.2))]),
    Soldier('gaul_skirmisher', body(GAUL, age=0.28, muscle=0.6, weight=0.45), tone(FAIR, 1.05), 'javelin', [
        ('hair', dict(mat='hair_red', length='long')), ('moustache', dict(mat='hair_red')),
        ('tunic', dict(mat='tunic_ochre', sleeve=0.3, hem=0.3)), ('trousers', dict(mat_name='bracae_green', plaid=PLAID_GREEN)),
        ('belt', {}), ('footwear', {}),
        ('shield', dict(kind='small_oval', design='chevron', base=(0.45, 0.08, 0.03), accent=(0.05, 0.04, 0.03), accent2=(0.6, 0.55, 0.4), seed=4)),
        ('javelins', dict(n=1, side='r', bone='wpn_r')), ('javelins', dict(n=2, side='l', bone='wpn_l', lod=0, spread=0.05, upright=True))], 'light'),
    Soldier('gaul_slinger', body(GAUL, age=0.3, muscle=0.6, weight=0.45, height=0.5), tone(FAIR, 0.88), 'sling', [
        ('hair', dict(mat='hair_brown', length='long')), ('moustache', dict(mat='hair_brown')),
        ('tunic', dict(mat='tunic_brown', sleeve=0.3, hem=0.25)), ('trousers', dict(mat_name='bracae_blue', plaid=PLAID_BLUE)),
        ('belt', {}), ('footwear', {}), ('sling', {})], 'light'),
]

RIDERS = [
    Soldier('rome_eques', body(ROMAN, age=0.4, weight=0.5), tone(TAN, 0.95), 'rider_spear', [
        ('hair', dict(mat='hair_dark')), ('tunic', dict(mat='tunic_red', hem=0.2)), ('mail', dict(sleeve=0.3)), ('belt', {}),
        ('footwear', {}), ('montefortino', dict(crest='horsehair_black')), ('cloak', dict(mat='cloak_red', length=0.28)),
        ('shield', dict(kind='round_cav', design='parma', base=(0.06, 0.09, 0.25), accent=CREAM, accent2=GOLD, seed=5)),
        ('spear', dict(length=2.5, grip_at=0.45, overhand=True))], 'rider'),
    Soldier('rome_general', body(ROMAN, age=0.55, weight=0.55, muscle=0.8), tone(TAN, 1.05), 'rider_sword', [
        ('hair', dict(mat='hair_dark')), ('tunic', dict(mat='tunic_red', hem=0.2)), ('cuirass', {}), ('belt', dict(mat='leather_light')),
        ('greaves', dict(sides='lr')), ('footwear', {}), ('montefortino', dict(crest='plume')),
        ('cloak', dict(mat='cloak_red', length=0.36, width=1.1)), ('sword', dict(kind='gladius'))], 'rider'),
    Soldier('gaul_rider', GAUL, tone(FAIR, 0.97), 'rider_spear', [
        ('hair', dict(mat='hair_blond', length='long')), ('moustache', dict(mat='hair_blond')),
        ('tunic', dict(mat='tunic_blue', sleeve=1.7, hem=0.3)), ('mail', dict(sleeve=0.3)), ('trousers', dict(mat_name='bracae_red', plaid=PLAID_RED)),
        ('belt', {}), ('footwear', {}), ('gallic_helmet', {}), ('cloak', dict(mat='cloak_blue', length=0.28)),
        ('shield', dict(kind='small_oval', design='rings', base=(0.5, 0.42, 0.25), accent=(0.35, 0.04, 0.03), accent2=(0.05, 0.06, 0.15), seed=6)),
        ('spear', dict(length=2.5, grip_at=0.45, overhand=True))], 'rider'),
    Soldier('gaul_chieftain', body(GAUL, age=0.55, muscle=0.85, weight=0.6), tone(FAIR, 0.9), 'rider_sword', [
        ('hair', dict(mat='hair_red', length='long')), ('moustache', dict(mat='hair_red', beard=True)),
        ('tunic', dict(mat='tunic_green', sleeve=1.7, hem=0.3)), ('mail', dict(sleeve=0.32)), ('trousers', dict(mat_name='bracae_check', plaid=PLAID_GREEN)),
        ('belt', dict(mat='leather_light')), ('footwear', {}), ('torc', {}), ('gallic_helmet', dict(mat='bronze', wings=True)),
        ('cloak', dict(mat='cloak_red', length=0.36, width=1.1)), ('sword', dict(kind='longsword'))], 'rider'),
]
SOLDIERS = SOLDIERS + RIDERS

BY_ID = {s.id: s for s in SOLDIERS}
ALL_IDS = [s.id for s in SOLDIERS]
