// Anonymize: swap hostname, IP addresses and MAC address for made-up values taken
// from the places networking textbooks and standards keep for examples, so a
// screenshot, copy or export can be shared without showing the real network.
//
//   hostnames  the cast of cryptography textbooks (Alice, Bob, Carol ...)
//   IPv4       RFC 5737 documentation networks (192.0.2.0/24, 198.51.100.0/24,
//              203.0.113.0/24), then RFC 2544 benchmark networks (198.18.0.0/15)
//   IPv6       RFC 3849 documentation prefix 2001:db8::/32
//   MAC        RFC 7042 documentation ranges: 00-00-5E-00-53-xx (unicast),
//              01-00-5E-90-10-xx (multicast); locally administered addresses keep
//              their flag (02-00-5E-00-53-xx) so the MAC type column stays true
//
// The choice is random, but one real value always gets the same made-up value
// while the mapping lives (so a device seen twice is still one device, and the
// devices of one segment still share one network). Nothing is sent anywhere
// and nothing is stored: switching it off, or reloading, forgets the mapping.

import type { Row } from './normalize.ts';

/** Alice, Bob and friends: the usual cast of cryptography and protocol textbooks. */
export const CAST = [
	'alice', 'bob', 'carol', 'dave', 'eve', 'frank', 'grace', 'heidi', 'ivan', 'judy',
	'mallory', 'niaj', 'olivia', 'peggy', 'rupert', 'sybil', 'trent', 'victor', 'walter'
];

const DOC_V4 = [ '192.0.2', '198.51.100', '203.0.113' ];

/** Small seeded random generator (mulberry32): same seed, same sequence. */
export function seededRandom(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6D2B79F5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function freshSeed(): number {
	const c = (globalThis as { crypto?: { getRandomValues?(a: Uint32Array): Uint32Array } }).crypto;
	if (c?.getRandomValues)
		return c.getRandomValues(new Uint32Array(1))[0];
	return Math.floor(Math.random() * 4294967296);
}

const hex2 = (n: number) => n.toString(16).padStart(2, '0');

export class Anonymizer {
	private random: () => number;
	private names = new Map<string, string>();
	private usedNames = new Set<string>();
	private macs = new Map<string, string>();
	private usedMacs = new Set<string>();
	private v4 = new Map<string, string>();
	private v4Blocks = new Map<string, string>();    // segment (and overflow step) -> prefix "a.b.c"
	private v4Used = new Map<string, Set<number>>();  // prefix -> host numbers taken
	private v6 = new Map<string, string>();
	private v6Used = new Set<number>();
	private v6Segments = new Map<string, number>();

	constructor(seed: number = freshSeed()) {
		this.random = seededRandom(seed);
	}

	/** The rows with hostname, IPs and MAC replaced. Everything else is left as it is. */
	apply(rows: Row[]): Row[] {
		return rows.map(row => ({
			...row,
			hostname: row.hostname ? this.hostname(row.hostname) : '',
			ip: row.ip ? this.ipv4(row.ip, row.segment) : '',
			ip6: row.ip6 ? row.ip6.split(' ').filter(Boolean).map(a => this.ipv6(a, row.segment)).join(' ') : '',
			mac: this.mac(row.mac, row.macType)
		}));
	}

	private pick(count: number, taken: (n: number) => boolean): number {
		let n = Math.floor(this.random() * count);
		for (let i = 0; i < count; i++, n = (n + 1) % count)
			if (!taken(n))
				return n;
		return -1;
	}

	hostname(real: string): string {
		const key = real.toLowerCase();
		const known = this.names.get(key);
		if (known)
			return known;
		let fake = '';
		const free = CAST.filter(n => !this.usedNames.has(n));
		if (free.length)
			fake = free[Math.floor(this.random() * free.length)];
		else {
			// the cast is used up: continue as alice-2, bob-2 ...
			for (let round = 2; !fake; round++) {
				const options = CAST.map(n => `${n}-${round}`).filter(n => !this.usedNames.has(n));
				if (options.length)
					fake = options[Math.floor(this.random() * options.length)];
			}
		}
		this.usedNames.add(fake);
		this.names.set(key, fake);
		return fake;
	}

	mac(real: string, type: string): string {
		const key = real.toLowerCase();
		const known = this.macs.get(key);
		if (known)
			return known;
		// documentation ranges; a locally administered address keeps its flag
		const prefix = type === 'multicast' ? '01:00:5e:90:10'
			: type === 'local' ? '02:00:5e:00:53'
			: '00:00:5e:00:53';
		let fake = '';
		const n = this.pick(256, x => this.usedMacs.has(`${prefix}:${hex2(x)}`));
		if (n >= 0)
			fake = `${prefix}:${hex2(n)}`;
		else {
			// more than 256 devices of one kind: carry on in the next block (no longer a documented range)
			for (let block = 0x54; !fake; block++) {
				const p = `${prefix.slice(0, 11)}:${hex2(block)}`;
				const m = this.pick(256, x => this.usedMacs.has(`${p}:${hex2(x)}`));
				if (m >= 0)
					fake = `${p}:${hex2(m)}`;
			}
		}
		this.usedMacs.add(fake);
		this.macs.set(key, fake);
		return fake;
	}

	private blockPrefix(step: number): string {
		return step < DOC_V4.length ? DOC_V4[step] : `198.${18 + ((step - DOC_V4.length) >> 8)}.${(step - DOC_V4.length) & 255}`;
	}

	ipv4(real: string, segment: string): string {
		const known = this.v4.get(real);
		if (known)
			return known;
		// one made-up network per real segment; a full one overflows into the next
		for (let overflow = 0; ; overflow++) {
			const key = `${segment}#${overflow}`;
			let prefix = this.v4Blocks.get(key);
			if (!prefix) {
				prefix = this.blockPrefix(this.v4Blocks.size);
				this.v4Blocks.set(key, prefix);
			}
			const used = this.v4Used.get(prefix) ?? new Set<number>();
			this.v4Used.set(prefix, used);
			const n = this.pick(254, x => used.has(x + 1));
			if (n >= 0) {
				used.add(n + 1);
				const fake = `${prefix}.${n + 1}`;
				this.v4.set(real, fake);
				return fake;
			}
		}
	}

	ipv6(real: string, segment: string): string {
		const key = real.toLowerCase();
		const known = this.v6.get(key);
		if (known)
			return known;
		let net = this.v6Segments.get(segment);
		if (net === undefined) {
			net = this.v6Segments.size + 1;
			this.v6Segments.set(segment, net);
		}
		const n = this.pick(65535, x => this.v6Used.has(x + 1));
		this.v6Used.add(n + 1);
		const fake = `2001:db8:${net.toString(16)}::${(n + 1).toString(16)}`;
		this.v6.set(key, fake);
		return fake;
	}
}

/** The name the page was opened under, with the router's name hidden when anonymized. */
export const ANON_HOST = 'router.example';
