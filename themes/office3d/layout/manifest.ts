// The shape of manifest.json: which floor and rectangle each place gets, what
// props stand in it and how each unit's agents look. Anything the manifest
// does not name gets a default look and a spot on an overflow floor.

/** `curtain`: a dark base with a lit line, tall glass panes, posts and a dark top rail. */
export type WallKind = 'solid' | 'glass' | 'curtain' | 'none';
export type Side = 'n' | 's' | 'e' | 'w';

/** A prop by name, or with a position. Positions are fractions of the room. */
export type PropSpec = string | {
  type: string;
  /** Centre as fractions of the room: 0..1 across (x), 0..1 deep (z). */
  at?: [number, number];
  /**
   * Stand flush against this wall, facing into the room. Only the fraction
   * along the wall is read from `at` (x for n/s, z for e/w).
   */
  wall?: Side;
  /** Degrees. 0 faces the front of the building (+z). Set by `wall` if not given. */
  rot?: number;
  /** Metres above the floor, for a prop standing on a platform. */
  y?: number;
  /** Metres, for props that stretch (partitions, rugs, counters, screens). */
  size?: [number, number];
  /** '#rrggbb', or 'unit' for the unit's own colour. */
  color?: string;
  /** An agent of this place works here. */
  station?: boolean;
  /** This prop is the named tray. */
  tray?: string;
  /** A screen the scene fills with content. */
  screen?: string;
  /** A floor finish, for props that are a patch of floor (`floor_zone`). */
  finish?: string;
};


export type PlaceLook = {
  label?: string;
  color?: string;
  /** Floor finish name (see scene/materials.ts). */
  finish?: string;
  walls?: WallKind;
  /** A different wall on some sides, e.g. `{"s": "glass"}` for glass facing the hall. */
  sides?: Partial<Record<Side, WallKind>>;
  /** A thin light in the place's colour along the foot of its back wall. */
  glow?: boolean;
  /** A dark band of this colour around the edge of the floor. */
  border?: string;
  door?: Side;
  props?: PropSpec[];
  /** How agents look while working here (step c). */
  work?: string;
  /** What resting agents do here (step c). */
  rest?: string[];
};

export type PlaceSpec = PlaceLook & {
  floor: string;
  /** Column, row, columns wide, rows deep. Fractions are allowed. */
  rect: [number, number, number, number];
  /** Drawn as a room inside that place (its rect must sit inside it). */
  inside?: string;
};

/**
 * How a unit's agents look: colour (defaults to the unit's), a hat, an item in
 * the right hand and one in the left, something worn round the neck, an
 * outfit (`shirt`, `jacket`, `suit`, `tracksuit`, `tee`, `polo`, `tank`),
 * `legs: "shorts"`, `glasses`, a `tie`, a `wristband`, and a build
 * (`athletic` is broader at the shoulders).
 */
export type AgentLook = {
  body?: string; hat?: string; item?: string; item2?: string; neck?: string;
  outfit?: string; build?: string; color?: string; legs?: string;
  glasses?: boolean; tie?: boolean; wristband?: boolean;
};

/**
 * `row_depth` (metres) makes this floor's rows deeper than `cell.d`, and
 * `col_width` its columns wider than `cell.w`. `view`
 * (degrees) is the angle home view leans towards; the screen shape may still
 * turn it.
 */
export type FloorSpec = {
  id: string; label: string; cols: number; rows: number; finish: string;
  row_depth?: number; col_width?: number; view?: { az: number; el: number };
};

export type Manifest = {
  version: 1;
  /** Size of one grid cell in metres. */
  cell: { w: number; d: number };
  /** Depth of the hall between the two rows (or in front of a single row). */
  hall: number;
  wall_height: number;
  floor_height: number;
  /** Top to bottom. */
  floors: FloorSpec[];
  places: Record<string, PlaceSpec>;
  /** By unit id. */
  agents: Record<string, AgentLook>;
  defaults: {
    /** By place kind: unit_home, rest, archive, hq. */
    kinds: Record<string, PlaceLook>;
    agent: AgentLook;
    overflow: { label: string; cols: number; rows: number; finish: string };
  };
};

/** Problems that would make the layout wrong. An empty list means the manifest is fine. */
export function checkManifest(m: Manifest): string[] {
  const errors: string[] = [];
  const floors = new Map(m.floors.map(f => [f.id, f]));
  if (floors.size !== m.floors.length) errors.push('Two floors share an id.');
  for (const f of m.floors) {
    if (f.rows < 1 || f.rows > 2) errors.push(`Floor ${f.id}: rows must be 1 or 2.`);
    if (f.cols < 1) errors.push(`Floor ${f.id}: needs at least one column.`);
    if (f.row_depth != null && !(f.row_depth > 0)) errors.push(`Floor ${f.id}: row_depth must be positive.`);
    if (f.col_width != null && !(f.col_width > 0)) errors.push(`Floor ${f.id}: col_width must be positive.`);
  }
  const o = m.defaults.overflow;
  if (o.rows < 1 || o.rows > 2 || o.cols < 1) errors.push('Overflow floor: rows must be 1 or 2, and cols at least 1.');
  for (const [id, p] of Object.entries(m.places)) {
    const f = floors.get(p.floor);
    if (!f) { errors.push(`Place ${id}: unknown floor ${p.floor}.`); continue; }
    const [c, r, w, h] = p.rect;
    if (w <= 0 || h <= 0) errors.push(`Place ${id}: rect needs a size.`);
    if (c < 0 || r < 0 || c + w > f.cols + 1e-9 || r + h > f.rows + 1e-9) errors.push(`Place ${id}: rect is outside floor ${f.id}.`);
    if (p.inside) {
      const parent = m.places[p.inside];
      if (!parent) errors.push(`Place ${id}: inside unknown place ${p.inside}.`);
      else if (parent.floor !== p.floor) errors.push(`Place ${id}: not on the same floor as ${p.inside}.`);
      else {
        const [pc, pr, pw, ph] = parent.rect;
        if (c < pc || r < pr || c + w > pc + pw + 1e-9 || r + h > pr + ph + 1e-9) errors.push(`Place ${id}: rect is not inside ${p.inside}.`);
      }
    } else if (f.rows === 2 && r < 1 && r + h > 1 + 1e-9) {
      errors.push(`Place ${id}: a room cannot cross the hall.`);
    }
    for (const prop of p.props ?? []) {
      if (typeof prop === 'string') continue;
      if (prop.at && (prop.at[0] < 0 || prop.at[0] > 1 || prop.at[1] < 0 || prop.at[1] > 1)) errors.push(`Place ${id}: prop ${prop.type} is placed outside the room.`);
    }
  }
  return errors;
}
