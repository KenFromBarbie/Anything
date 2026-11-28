'use strict';

// The office is built to the team's size (scene/office/modularOffice.ts).
// Whatever the headcount, everyone must have a desk, and every place people
// walk to (desks, errands, the task boards, the café) must be reachable from
// the entrance.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const loadTs = require('./load-ts.cjs');

const { buildModularOffice, comfortFor, officeLayoutKey } = loadTs('src/renderer/src/scene/office/modularOffice.ts');
const source = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'src/renderer/src/assets/maps/office.tmj'), 'utf8'),
);

const TEAMS = [
  { workers: 0, staff: 0 },
  { workers: 2, staff: 0 },
  { workers: 5, staff: 2 },
  { workers: 9, staff: 3 },
  { workers: 14, staff: 4 },
  { workers: 30, staff: 4 },
  { workers: 12, staff: 7 },
];

function inspect(office) {
  const { map } = office;
  const layer = (name) => map.layers.find((l) => l.name === name);
  const collision = layer('collision').data;
  const walkable = (x, y) => x >= 0 && y >= 0 && x < map.width && y < map.height && !collision[y * map.width + x];
  const spawns = new Map(layer('spawn-points').objects.map((o) => [o.name, { x: o.x / 16, y: o.y / 16 }]));
  const reach = new Set();
  const start = spawns.get('entrance');
  const queue = [start];
  reach.add(`${start.x},${start.y}`);
  while (queue.length) {
    const { x, y } = queue.shift();
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
      const k = `${nx},${ny}`;
      if (!reach.has(k) && walkable(nx, ny)) { reach.add(k); queue.push({ x: nx, y: ny }); }
    }
  }
  const reachable = (t) => reach.has(`${t.x},${t.y}`);
  const nextToReach = (t) => [[1, 0], [-1, 0], [0, 1], [0, -1], [0, 0]].some(([dx, dy]) => reachable({ x: t.x + dx, y: t.y + dy }));
  return { map, layer, spawns, walkable, reachable, nextToReach };
}

for (const team of TEAMS) {
  test(`an office for ${team.workers} (${team.staff} staff) seats everyone and keeps them reachable`, () => {
    const office = buildModularOffice(source, team);
    const { map, layer, spawns, walkable, reachable, nextToReach } = inspect(office);
    for (const l of map.layers) {
      if (l.type === 'tilelayer') assert.equal(l.data.length, map.width * map.height, l.name);
    }
    const desks = office.primarySeatNames.length - 1 + office.staffSeatNames.length;
    assert.ok(desks >= team.workers, `${desks} desks for ${team.workers} people`);
    for (const name of [...office.primarySeatNames, ...office.staffSeatNames]) {
      const seat = spawns.get(name);
      assert.ok(seat, `seat ${name} is on the map`);
      // A desk is reached from the chair below it.
      assert.ok(nextToReach({ x: seat.x, y: seat.y + 1 }), `${name} can be reached`);
    }
    for (const e of office.errands) {
      assert.ok(walkable(e.stand.x, e.stand.y) && reachable(e.stand), `${e.kind} errand stand ${JSON.stringify(e.stand)}`);
      assert.equal(Math.abs(e.stand.x - e.fx.x) + Math.abs(e.stand.y - e.fx.y), 1, `${e.kind} errand is beside its prop`);
    }
    // OfficeFloor's task-board stands are fixed tiles under the boards.
    for (const t of [{ x: 8, y: 11 }, { x: 9, y: 11 }, { x: 12, y: 11 }]) assert.ok(reachable(t), `board stand ${t.x},${t.y}`);
    for (const name of ['cafe-seat-1', 'cafe-stand-coffee', 'cafe-stand-vending']) {
      assert.ok(spawns.get(name) && nextToReach(spawns.get(name)), `${name} can be reached`);
    }
    const coffee = office.place({ x: 26, y: 20 });
    assert.ok(reachable(coffee), 'the coffee machine stand');
    assert.ok(layer('zones').objects.some((z) => z.name === 'boardroom'));
    assert.ok(layer('zones').objects.some((z) => z.name === 'cafeteria'));
  });
}

test('the office grows with the team and gets plainer', () => {
  const widths = TEAMS.map((t) => buildModularOffice(source, t).map.width);
  assert.ok(widths[widths.length - 1] > widths[0], widths.join(' '));
  assert.ok(widths[0] < source.width, 'a small team gets a smaller office than the hand-drawn one');
  assert.deepEqual([1, 5, 10, 16].map(comfortFor), ['luxury', 'comfort', 'standard', 'lean']);
});

test('the layout key changes only when the layout does', () => {
  assert.equal(officeLayoutKey({ workers: 0, staff: 0 }), officeLayoutKey({ workers: 1, staff: 0 }));
  assert.notEqual(officeLayoutKey({ workers: 2, staff: 0 }), officeLayoutKey({ workers: 12, staff: 0 }));
  assert.equal(officeLayoutKey({ workers: 7, staff: 2 }), buildModularOffice(source, { workers: 7, staff: 2 }).key);
});

test('a wide view widens the floor with open floor, not furniture', () => {
  const narrow = buildModularOffice(source, { workers: 2, staff: 0 });
  const wide = buildModularOffice(source, { workers: 2, staff: 0, viewAspect: 1.8 });
  // No bars beside the floor: it fills the view's shape.
  assert.ok(wide.map.width > narrow.map.width);
  assert.ok((wide.map.width - 2) / (wide.map.height - 2) >= 1.7);
  // A wide view used to add lounges and libraries until the floor filled it.
  const pieces = (o) => o.map.layers.filter((l) => l.name === 'furniture-below' || l.name === 'furniture-above')
    .reduce((n, l) => n + l.data.filter(Boolean).length, 0);
  // (The reception by the door, once there is room for it.)
  assert.ok(pieces(wide) <= pieces(narrow) + 12, `${pieces(wide)} vs ${pieces(narrow)}`);
  assert.equal(wide.primarySeatNames.length, narrow.primarySeatNames.length);
});

test('a large team gets more bands of desks, not an ever wider floor', () => {
  for (const workers of [20, 40, 60]) {
    const office = buildModularOffice(source, { workers, staff: 4, viewAspect: 1.8 });
    const { map, spawns, nextToReach } = inspect(office);
    const shape = (map.width - 2) / (map.height - 2);
    assert.ok(shape <= 2.3, `${workers} people: ${map.width}x${map.height}`);
    assert.ok(office.primarySeatNames.length - 1 + office.staffSeatNames.length >= workers);
    for (const name of office.primarySeatNames) {
      const seat = spawns.get(name);
      assert.ok(nextToReach({ x: seat.x, y: seat.y + 1 }), `${workers} people: ${name} can be reached`);
    }
  }
  assert.ok(buildModularOffice(source, { workers: 40, staff: 4, viewAspect: 1.8 }).map.height > source.height);
});

test('desks stand side by side, with a cubicle panel between neighbours', () => {
  const office = buildModularOffice(source, { workers: 20, staff: 0, viewAspect: 1.8 });
  const panels = office.map.layers.find((l) => l.name === 'partitions').objects;
  // Two panels (front and back row) for each desk pair beside another (runs
  // of desks are broken by aisles).
  assert.ok(panels.length >= office.desks / 3, `${panels.length} panels for ${office.desks} desks`);
});

test('the café seats about a third of the team, in pairs across tables', () => {
  for (const workers of [2, 14, 30]) {
    const office = buildModularOffice(source, { workers, staff: 2, viewAspect: 1.8 });
    const { spawns, nextToReach } = inspect(office);
    assert.ok(office.cafeSeatNames.length >= Math.ceil((workers + 1) / 3), `${workers}: ${office.cafeSeatNames.length} café seats`);
    for (const name of office.cafeSeatNames) {
      const seat = spawns.get(name);
      assert.ok(seat && nextToReach(seat), `${workers}: ${name} can be reached`);
      const partner = office.cafeSeatNames.map((n) => spawns.get(n)).some((t) => t.x === seat.x && [2, 3].includes(Math.abs(t.y - seat.y)));
      assert.ok(partner, `${name} has a seat across the table`);
    }
  }
});

test('printers are on the props layer, beside a walkway', () => {
  const office = buildModularOffice(source, { workers: 12, staff: 0, viewAspect: 1.8 });
  const printers = office.map.layers.find((l) => l.name === 'props').objects.filter((o) => o.name === 'printer');
  assert.ok(printers.length > 0);
  const { nextToReach } = inspect(office);
  for (const p of printers) {
    const x = p.x / 16, y = p.y / 16;
    assert.ok(nextToReach({ x, y: y - 1 }) || nextToReach({ x: x - 1, y }) || nextToReach({ x, y: y + 2 }), `printer at ${x},${y}`);
  }
});

test('more than four executives each get a private desk', () => {
  const office = buildModularOffice(source, { workers: 12, staff: 7, viewAspect: 1.8 });
  assert.equal(office.staffSeatNames.length, 7);
});
