import type { Rng } from '../core/rng';

const RUN_NAMES: string[][] = [
  ['Snowshoe Lane', 'Lazy Marmot', 'Cocoa Cruise', 'Bunny Hollow', 'Meadow Glide', 'Slow Poke', 'First Tracks', 'Dawdle', 'Mitten Way', 'Tea Time', 'Pinecone Path', 'Easy Does It', 'Snowdrop', 'Wander', 'Featherbed'],
  ['Fox Trot', 'Larch Line', 'Bluebird', 'Corduroy Road', 'Switchback', 'Sidewinder', 'Otter Slide', 'Juniper', 'High Street', 'Ridge Runner', 'Rolling Thunder', 'Cloud Nine', 'Hare Raiser', 'Goldrush', 'Tailwind'],
  ['Black Ice', 'Raven', 'Powder Keg', 'The Plunge', 'Nightjar', 'Thunderbolt', 'Hawk Dive', 'Cold Snap', 'Sawtooth', 'Free Fall', 'Wolf Run', 'Gunbarrel', 'Lightning Rod', 'The Flume', 'Storm Door'],
  ['The Widow', 'Last Rites', 'Vertigo', 'Goat Only', 'Elevator Shaft', 'No Refunds', 'The Cheese Grater', 'Regret', 'Edge of Reason', 'Abyss', 'Point of No Return', 'Jawbreaker'],
];
const LIFT_NAMES = ['Summit', 'Pinecrest', 'Larkspur', 'Eagle', 'Timberline', 'Sunrise', 'Marmot', 'Northstar', 'Bluebird', 'Foxglove', 'Cornice', 'Silver Fir', 'Alpenglow', 'Ptarmigan', 'Juniper', 'Ridgeline', 'Stargazer', 'Snowbowl'];
const LIFT_SUFFIX: Record<string, string> = { carpet: 'Carpet', rope: 'Rope Tow', tbar: 'T-Bar', double: 'Double', quad: 'Express', gondola: 'Gondola' };
const BUILDING_NAMES: Record<string, string[]> = {
  lodge: ['The Hearth', 'Timber Lodge', 'Fireside Lodge', 'The Antler', 'Snowline Lodge', 'The Larder', 'Elk Horn Lodge'],
  hut: ['Cocoa Corner', 'The Warm Mitten', 'Marshmallow Hut', 'Sip & Ski', 'The Thermos', 'Mug Shot', 'Fondue Stop'],
  cafe: ['The Top Shot', 'Cloud Café', 'Bean There', 'High Grounds', 'The Daily Grind', 'Latte Altitude', 'Peak Roast', 'Flat White Out'],
  toilet: ['The Long Drop', 'Powder Room', 'Yellow Snow', 'The Thunderbox', 'Relief Station', 'The Dunny', 'Comfort Stop', 'Spend a Penny'],
  kiosk: ['Ticket Kiosk', 'Pass Office', 'Ticket Window', 'Day Pass Desk', 'Tickets East', 'Tickets West'],
  staffbase: ['Staff Base', 'Liftie Lodge', 'The Bunkhouse', 'Crew Quarters', 'Upper Staff Base'],
  carpark: ['Lot A', 'Lot B', 'Lot C', 'Lot D', 'Lot E', 'Lot F', 'Lot G', 'Lot H', 'Overflow Lot', 'Creekside Lot', 'Sunny Lot'],
  lookout: ['Eagle Eye', 'Top of the World', 'Panorama Deck', 'Cloud Deck', 'The Perch', 'Vista Point'],
};
const FIRST = ['Mia', 'Leo', 'Ava', 'Noah', 'Zoe', 'Finn', 'Ivy', 'Kai', 'Ruby', 'Max', 'Nora', 'Eli', 'Lena', 'Hugo', 'Tess', 'Owen', 'Maya', 'Jack', 'Elsa', 'Sam', 'Aria', 'Theo', 'Cleo', 'Luca', 'Anya', 'Ben', 'Freya', 'Otto', 'Wren', 'Milo', 'Sana', 'Raj', 'Yuki', 'Omar', 'Lucia', 'Dev', 'Ines', 'Tomas', 'Priya', 'Jonas', 'Keiko', 'Mateo', 'Sofia', 'Arlo', 'Greta', 'Niko', 'Hana', 'Felix'];
const LAST = 'ABCDEFGHJKLMNPRSTVW';

function unused(pool: string[], taken: Set<string>, rng: Rng): string {
  const free = pool.filter((n) => !taken.has(n));
  if (free.length) return rng.pick(free);
  return `${rng.pick(pool)} ${rng.int(2, 9)}`;
}

export function runName(difficulty: number, taken: Set<string>, rng: Rng): string {
  return unused(RUN_NAMES[difficulty], taken, rng);
}
export function liftName(type: string, taken: Set<string>, rng: Rng): string {
  const suffix = LIFT_SUFFIX[type] ?? 'Lift';
  const free = LIFT_NAMES.filter((n) => ![...taken].some((t) => t.startsWith(n + ' ')));
  return `${free.length ? rng.pick(free) : rng.pick(LIFT_NAMES) + ' ' + rng.int(2, 9)} ${suffix}`;
}
export function buildingName(type: string, taken: Set<string>, rng: Rng): string {
  return unused(BUILDING_NAMES[type] ?? ['Building'], taken, rng);
}
export function guestName(rng: Rng): string {
  return `${rng.pick(FIRST)} ${LAST[Math.floor(rng.next() * LAST.length)]}.`;
}
