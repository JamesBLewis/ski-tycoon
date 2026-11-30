import type { Rng } from '../core/rng';
import type { RunKind } from './runs';

// Every lift, run and building name below is borrowed from a real Australian
// ski field: Thredbo, Perisher, Charlotte Pass, Mt Buller, Falls Creek, Mt Hotham
// and the Main Range backcountry around Kosciuszko.
const RUN_NAMES: string[][] = [
  ['Friday Flat', 'Bunny Walk', 'Village Trail', 'Front Valley', 'Bourke Street', 'Wombats Ramble', 'Village Bowl', 'Pretty Valley'],
  ['Supertrail', 'High Noon', 'Sundance', 'Walkabout', 'Snowgums', 'Cruiser', 'Drovers Dream', 'Little Buller Spur', 'Federation', 'Heavenly Valley', 'Sun Valley', 'Pleasant Valley', 'Ruined Castle', 'Burnt Hut Spur', 'Olympic'],
  ['Funnel Web', "Michael's Mistake", 'World Cup', 'Kamikaze', "Fanny's Finish", "Mary's Slide", 'Blue Ribbon', 'Gotcha', 'International', 'Gunbarrel'],
  ['Main Range', 'Club Lake Couloir', 'Watsons Crags', 'Twynam', 'Carruthers Peak', 'Mt Townsend', 'Ramshead', 'Abbott Peak', 'The Sentinel', 'Mt Feathertop', 'Hannels Spur'],
];
const LIFT_NAMES = ['Kosciuszko', 'Crackenback', 'Karels', 'Merritts', 'Sponars', 'Antons', 'Ramshead', 'Eyre', 'Interceptor', 'Freedom', 'Leichhardt', 'Mt Perisher', 'Ridge', 'Drift', 'Blue Cow', 'Guthega', 'Scotts', 'Maguires', 'Eagle', 'Bourke Street', 'Blue Bullet', 'Howqua', 'Chamois', 'Wombat', 'Big D', 'Orchard', 'Road Runner', 'Summit', 'Playground'];
const LIFT_SUFFIX: Record<string, string> = { carpet: 'Carpet', rope: 'Rope Tow', tbar: 'T-Bar', double: 'Double', quad: 'Express', gondola: 'Gondola' };
const BUILDING_NAMES: Record<string, string[]> = {
  lodge: ['Kosciuszko Chalet', 'Merritts Mountain House', 'Perisher Centre', 'Thredbo Alpine Hotel', 'The Man From Snowy River', 'Arlberg Hotham', 'Pender Lea'],
  hut: ['Seamans Hut', 'Wallace Hut', 'Cope Hut', 'Cesjacks Hut', 'Cascade Hut', 'Derschkos Hut'],
  cafe: ['Eagles Nest', 'Koflers Hut', 'Frying Pan Inn', 'Black Bear Inn'],
  toilet: ['Valley Terminal Amenities', 'Friday Flat Amenities', 'Smiggins Amenities', 'Guthega Amenities', 'Blue Cow Amenities', 'Windy Corner Amenities', 'Hotham Central Amenities', 'Mirimbah Amenities'],
  kiosk: ['Valley Terminal Tickets', 'Bullocks Flat Tickets', 'Perisher Valley Tickets', 'Windy Corner Tickets', 'Mirimbah Tickets', 'Hotham Central Tickets'],
  staffbase: ['Jindabyne Staff Base', 'Crackenback Staff Base', 'Mt Beauty Staff Base', 'Bright Staff Base', 'Mansfield Staff Base'],
  carpark: ['Bullocks Flat', 'Friday Flat', 'Perisher Valley', 'Smiggin Holes', 'Guthega', 'Charlotte Pass', 'Windy Corner', 'Mirimbah', 'Hotham Central', 'Dinner Plain', 'Sawpit Gully'],
  hire: ['Friday Flat Rentals', 'Valley Terminal Hire', 'Bullocks Flat Hire', 'Smiggins Ski Hire', 'Mirimbah Ski Hire', 'Windy Corner Rentals'],
  school: ['Thredbo Snowsports School', 'Perisher Snowsports School', 'Buller Ski School', 'Falls Creek Snowsports School', 'Hotham Ski School'],
  chalet: ['Boali Lodge', 'Sastrugi Lodge', 'Candlelight Lodge', 'Bernti\'s Mountain Inn', 'Kareela Hutte', 'Pygmy Possum Lodge', 'Ski Club of Victoria Lodge', 'Illawong Lodge', 'Snowgoose Lodge'],
  hotel: ['The Denman', 'Perisher Valley Hotel', 'Marritz Hotel', 'Pension Grimus', 'Hotham Heights Hotel', 'Falls Creek Hotel', 'Charlotte Pass Hotel'],
  lookout: ['Kosciuszko Lookout', 'Rawsons Pass', 'Charlotte Pass Lookout', 'Mt Hotham Summit', 'Mt Buller Summit', 'Mt Stirling', 'Ramshead Lookout'],
};
const FIRST = ['Bazza', 'Shazza', 'Davo', 'Robbo', 'Gazza', 'Kylie', 'Shane', 'Bruce', 'Sheila', 'Matilda', 'Banjo', 'Jarrah', 'Kirra', 'Bindi', 'Tahlia', 'Brodie', 'Jye', 'Lachlan', 'Lachie', 'Hamish', 'Angus', 'Mitch', 'Jono', 'Macca', 'Tazza', 'Jacinta', 'Kayla', 'Chloe', 'Jayden', 'Kane', 'Dazza', 'Tracey', 'Trent', 'Narelle', 'Darren', 'Craig', 'Bec', 'Steph', 'Mick', 'Wayne', 'Lorraine', 'Cheryl', 'Kev', 'Nathan', 'Ash', 'Jess', 'Mel', 'Brendan'];
const LAST = 'ABCDEFGHJKLMNPRSTVW';
const SURNAMES = ['Smith', 'Jones', 'Williams', 'Brown', 'Wilson', 'Taylor', 'Nguyen', 'Kelly', 'Murphy', 'Ryan', "O'Brien", 'Walsh', 'McDonald', 'Campbell', 'Kennedy', 'Paterson', 'Lawson', 'Mitchell', 'Clarke', 'Thompson', 'Russo', 'Papadopoulos', 'Chen', 'Singh', 'Doyle', 'Fitzgerald', 'McKenzie', 'Hughes'];

function unused(pool: string[], taken: Set<string>, rng: Rng): string {
  const free = pool.filter((n) => !taken.has(n));
  if (free.length) return rng.pick(free);
  return `${rng.pick(pool)} ${rng.int(2, 9)}`;
}

const TRACK_NAMES = ['Home Trail', 'Village Way', 'Crackenback Track', 'Sun Valley Track', 'Lovers Leap Road', 'Summit Road', 'Snowgum Track', 'Fire Trail', 'Wombat Track', 'Bogong Traverse', 'Ridge Road', 'Kaaten Track'];
const GLADE_NAMES = ['The Glades', 'Snowgum Glades', 'Ghost Gums', 'Black Sallee Trees', 'Hidden Valley', 'Back Bowls', 'Candlebark Trees', 'Heathy Spur', 'Paralyser Trees', 'Castle Glades', 'Golden Gully', 'Ninety Nine Steps'];

export function runName(difficulty: number, taken: Set<string>, rng: Rng, kind: RunKind = 'piste'): string {
  return unused(kind === 'track' ? TRACK_NAMES : kind === 'glade' ? GLADE_NAMES : RUN_NAMES[difficulty], taken, rng);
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
/** A full name for a member of staff, avoiding any first name already on the books. */
export function staffName(taken: Set<string>, rng: Rng): string {
  const used = new Set([...taken].map((n) => n.split(' ')[0]));
  const free = FIRST.filter((f) => !used.has(f));
  for (let i = 0; i < 50; i++) {
    const name = `${rng.pick(free.length ? free : FIRST)} ${rng.pick(SURNAMES)}`;
    if (!taken.has(name)) return name;
  }
  return `${rng.pick(FIRST)} ${rng.pick(SURNAMES)} ${rng.int(2, 9)}`;
}
