// How much floor each prop takes, in metres (width across its front, depth
// front to back). The layout uses it to stand a prop flush against a wall;
// later steps use it to keep walkers out of furniture.

const SIZES: Record<string, [number, number]> = {
  chair: [0.5, 0.5], console: [4.2, 1.6], tray: [0.7, 0.5],
  bookshelf: [1.2, 0.36], plant: [0.5, 0.5], safe: [0.7, 0.6], filing_cabinet: [0.5, 0.6],
  chart_board: [1.6, 0.1], side_table: [0.6, 0.6], coin_stacks: [0.6, 0.6], shelves: [2.0, 0.5],
  archive_boxes: [1.0, 0.4], terminal: [0.7, 0.5], ladder: [0.5, 0.3], blackboard: [2.6, 0.1],
  globe: [0.5, 0.5], lamp: [0.4, 0.4], trophy_case: [1.7, 0.45], notice_board: [1.9, 0.06],
  easel: [0.8, 0.6], guitar: [0.4, 0.3], fridge: [0.75, 0.7], meal_board: [1.8, 0.06],
  body_scale: [0.36, 0.36], coffee_machine: [0.45, 0.4], cafe_table: [1.6, 0.8], sofa: [2.2, 0.9],
  armchair: [0.95, 0.85], coffee_table: [1.2, 0.6], bean_bag: [0.84, 0.84], water_cooler: [0.36, 0.36],
  speaker: [0.38, 0.2], dumbbell_rack: [1.9, 0.5], squat_rack: [1.8, 1.8], weight_bench: [0.45, 1.2],
  treadmill: [0.85, 2.0], exercise_bike: [0.5, 1.1], yoga_mat: [0.6, 1.8], kettlebells: [1.0, 0.3],
  lockers: [2.4, 0.45], server_rack: [0.62, 0.95], holo_table: [3.6, 3.6], hologram: [3.6, 3.6], crate: [0.8, 0.8],
  exec_desk: [2.0, 0.9], ball: [0.44, 0.44], guide_line: [0.12, 4],
  desk: [1.6, 0.8], brain_core: [2.6, 2.6], memory_case: [0.84, 0.84], vault_door: [2.9, 0.3],
  trading_desk: [3.0, 0.95], cash_cart: [1.0, 0.6], study_desk: [1.1, 0.6], project_table: [2.6, 1.3],
  paint_table: [1.2, 0.6], keyboard_stand: [1.3, 0.36], amp: [0.6, 0.32], drum_kit: [1.6, 1.2], craft_shelf: [1.6, 0.4],
  tall_bookshelf: [1.3, 0.46],
  cable_machine: [1.9, 0.9], rower: [0.45, 2.3], plate_tree: [0.6, 0.6], med_ball_rack: [1.2, 0.4], foam_rollers: [0.7, 0.4],
  plan_board: [1.8, 0.5], ping_pong: [2.8, 1.6], arcade: [0.75, 0.8], nap_pod: [2.1, 1.1], clinic_scale: [0.42, 0.42],
  exam_couch: [1.9, 0.7], fruit_bowl: [0.7, 0.7], food_pyramid: [1.2, 0.04], sled: [0.7, 1.0],
  plyo_boxes: [2.8, 0.75], punch_bags: [3.2, 0.6], boxing_ring: [3.6, 3.6], library_ladder: [0.5, 0.6], reading_table: [3.6, 2.8], study_desk_buried: [1.8, 0.85],
};

/** Props whose `size` is width by height, not width by depth: their depth front to back. */
const UPRIGHT: Record<string, number> = {
  tall_bookshelf: 0.46, pendant_lights: 0.3, tv_row: 0.2,
  wall_screen: 0.08, mirror: 0.08, screen_wall: 1.0, screen_stand: 0.2, name_sign: 0.06, data_wall: 0.08, ticker_board: 0.06, deposit_boxes: 0.42, deadline_wall: 0.08,
};

/** How high the bottom of HQ's screen wall is: above the console's monitors, so I can see the screens from my seat. */
export const SCREEN_WALL_BASE = 1.0;

/**
 * Walls some props build round themselves (a glass room, the chief's corner
 * office), as segments in the prop's own frame (front +z). Doors are gaps.
 * The scene draws them; walkers keep out of them and use the gaps.
 */
export function propWalls(type: string, size: [number, number] | null): [number, number, number, number][] {
  if (type === 'corner_office') {
    // A back wall and a west wall with a 1.3 m door in its middle; the room's own walls close the other sides.
    const [w, d] = size ?? [6, 5];
    const door = 1.3, side = (d - door) / 2;
    return [[-w / 2, -d / 2, w / 2, -d / 2], [-w / 2, -d / 2, -w / 2, -d / 2 + side], [-w / 2, d / 2 - side, -w / 2, d / 2]];
  }
  if (type === 'glass_room') {
    // Four walls, a 1.4 m door in the middle of the front one.
    const [w, d] = size ?? [5, 5];
    return [[-w / 2, -d / 2, w / 2, -d / 2], [w / 2, -d / 2, w / 2, d / 2], [-w / 2, -d / 2, -w / 2, d / 2], [-w / 2, d / 2, -0.7, d / 2], [0.7, d / 2, w / 2, d / 2]];
  }
  return [];
}

/** Props that lie flat on the floor or hang overhead: people can stand on or under them. */
export const WALKABLE = new Set([
  'corner_office', 'glass_room',
  'rug', 'floor_zone', 'turf_zone', 'turf_strip', 'guide_line', 'lane_stripe', 'light_line', 'yoga_mat',
  'pendant_lights', 'dome_pendants', 'name_sign', 'speaker', 'wall_screen', 'mirror', 'ticker_board', 'platform',
]);

export function footprint(type: string, size: [number, number] | null): [number, number] {
  if (size && type in UPRIGHT) return [size[0], UPRIGHT[type]];
  if (size && type === 'platform') return [size[0] * 2, size[0] * 2];
  if (size) return size;
  return SIZES[type] ?? SIZES.crate;
}
