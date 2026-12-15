// Pure functions: turn the router's answers (leases and UCI sections) into one
// row per active lease. No LuCI, no browser, no Tabulator in here, so every
// rule is testable on the PC.

export type MacType = 'global' | 'local' | 'multicast' | 'unknown';
export type ReservationState = 'none' | 'match' | 'mismatch' | 'address-taken';

export interface Lease {
	hostname?: string;
	macaddr: string;
	ipaddr: string;
	expires?: number;
}

/** A UCI section as LuCI returns it (uci.sections()). */
export interface Section {
	'.name': string;
	'.type': string;
	[option: string]: unknown;
}

export interface Inputs {
	leases: Lease[];
	network: Section[];
	dhcp: Section[];
	firewall: Section[];
}

export interface Row {
	hostname: string;
	ip: string;
	mac: string;
	macType: MacType;
	segment: string;
	vlan: string;
	zone: string;
	dnsProfile: string;
	reservation: ReservationState;
	tags: string[];
	expires: number;
}

export interface Segment {
	name: string;
	device: string;
	base: number;
	prefix: number;
}

const MAC = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i;

/** Bit 0 of the first byte: group address. Bit 1: locally administered. */
export function classifyMac(mac: string): MacType {
	if (typeof mac !== 'string' || !MAC.test(mac))
		return 'unknown';
	const first = parseInt(mac.slice(0, 2), 16);
	if (first & 1)
		return 'multicast';
	return first & 2 ? 'local' : 'global';
}

export function normalizeMac(mac: string): string {
	return String(mac).trim().toLowerCase();
}

/** UCI options come as a string or a list; a list of words may also be one blank-separated string. */
export function asList(value: unknown): string[] {
	if (value === undefined || value === null)
		return [];
	const items = Array.isArray(value) ? value : [ value ];
	return items.flatMap(v => String(v).split(/\s+/)).filter(v => v !== '');
}

export function ipToInt(ip: string): number | null {
	const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip));
	if (!m)
		return null;
	const parts = m.slice(1).map(Number);
	if (parts.some(p => p > 255))
		return null;
	return ((parts[0] * 256 + parts[1]) * 256 + parts[2]) * 256 + parts[3];
}

function netmaskToPrefix(mask: string): number | null {
	const n = ipToInt(mask);
	if (n === null)
		return null;
	let bits = 0;
	let seen0 = false;
	for (let i = 31; i >= 0; i--) {
		const one = Math.floor(n / 2 ** i) % 2 === 1;
		if (one && seen0)
			return null;
		if (one)
			bits++;
		else
			seen0 = true;
	}
	return bits;
}

/** Static IPv4 interfaces of the router: "ipaddr" with "netmask", or as a/nn. */
export function segments(network: Section[]): Segment[] {
	const result: Segment[] = [];
	for (const s of network) {
		if (s['.type'] !== 'interface')
			continue;
		for (const entry of asList(s.ipaddr)) {
			let address = entry;
			let prefix: number | null = null;
			const slash = entry.indexOf('/');
			if (slash >= 0) {
				address = entry.slice(0, slash);
				prefix = Number(entry.slice(slash + 1));
			} else if (typeof s.netmask === 'string') {
				prefix = netmaskToPrefix(s.netmask);
			}
			const ip = ipToInt(address);
			if (ip === null || prefix === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32)
				continue;
			const size = 2 ** (32 - prefix);
			result.push({
				name: s['.name'],
				device: typeof s.device === 'string' ? s.device : '',
				base: Math.floor(ip / size) * size,
				prefix
			});
		}
	}
	return result;
}

/** Longest prefix wins. No match: "unknown". Two of equal length: "ambiguous". */
export function matchSegment(ip: string, segs: Segment[]): { name: string; seg?: Segment } {
	const n = ipToInt(ip);
	if (n === null)
		return { name: 'unknown' };
	let best: Segment[] = [];
	for (const seg of segs) {
		const size = 2 ** (32 - seg.prefix);
		if (Math.floor(n / size) * size !== seg.base)
			continue;
		if (best.length === 0 || seg.prefix > best[0].prefix)
			best = [ seg ];
		else if (seg.prefix === best[0].prefix)
			best.push(seg);
	}
	if (best.length === 0)
		return { name: 'unknown' };
	if (best.length > 1)
		return { name: 'ambiguous' };
	return { name: best[0].name, seg: best[0] };
}

/** VLAN from the bridge-vlan section that belongs to the interface's device; never from the device name. */
export function vlanOf(device: string, network: Section[]): string {
	for (const s of network) {
		if (s['.type'] !== 'bridge-vlan')
			continue;
		if (`${s.device}.${s.vlan}` === device)
			return String(s.vlan);
	}
	return 'unknown';
}

export function zoneOf(segment: string, firewall: Section[]): string {
	for (const s of firewall)
		if (s['.type'] === 'zone' && asList(s.network).includes(segment))
			return String(s.name ?? s['.name']);
	return 'none';
}

/**
 * DNS profile of a segment: the name of the name service instance (dnsmasq
 * section) that serves it, taken from /etc/config/dhcp. The original instance
 * has no name of its own (anonymous section); it is the unfiltered one.
 * A segment whose instance cannot be found is "unresolved", never a guess.
 */
export function dnsProfileOf(segment: string, dhcp: Section[]): string {
	const dhcpSection = dhcp.find(s => s['.type'] === 'dhcp' && s.interface === segment);
	if (!dhcpSection || typeof dhcpSection.instance !== 'string')
		return 'unresolved';
	const instance = dhcp.find(s => s['.type'] === 'dnsmasq' && s['.name'] === dhcpSection.instance);
	if (!instance)
		return 'unresolved';
	return instance['.anonymous'] === true ? 'unfiltered' : instance['.name'];
}

export function reservationOf(mac: string, ip: string, dhcp: Section[]): ReservationState {
	const m = normalizeMac(mac);
	let known = false;
	let match = false;
	let taken = false;
	for (const s of dhcp) {
		if (s['.type'] !== 'host')
			continue;
		const macs = asList(s.mac).map(normalizeMac);
		const sameMac = macs.includes(m);
		// A host entry without an address only names or tags the device; it reserves nothing.
		if (typeof s.ip !== 'string' || s.ip === '')
			continue;
		const sameIp = typeof s.ip === 'string' && s.ip === ip;
		if (sameMac) {
			known = true;
			if (sameIp)
				match = true;
		} else if (sameIp) {
			taken = true;
		}
	}
	if (match)
		return 'match';
	if (known)
		return 'mismatch';
	if (taken)
		return 'address-taken';
	return 'none';
}

/**
 * Tags of a device: the "tag" option of the dhcp host entries with its MAC
 * (/etc/config/dhcp, written by Salt, also what dnsmasq uses). dnsmasq takes
 * several tags as one text separated by spaces; a list is accepted too.
 */
export function tagsOf(mac: string, dhcp: Section[]): string[] {
	const m = normalizeMac(mac);
	const tags = new Set<string>();
	for (const s of dhcp) {
		if (s['.type'] !== 'host')
			continue;
		if (asList(s.mac).map(normalizeMac).includes(m))
			asList(s.tag).forEach(t => tags.add(t));
	}
	return [ ...tags ].sort();
}

export function buildRows(input: Inputs): Row[] {
	const segs = segments(input.network);
	return input.leases.map(lease => {
		const hit = matchSegment(lease.ipaddr, segs);
		return {
			hostname: lease.hostname ?? '',
			ip: lease.ipaddr,
			mac: normalizeMac(lease.macaddr),
			macType: classifyMac(lease.macaddr),
			segment: hit.name,
			vlan: hit.seg ? vlanOf(hit.seg.device, input.network) : 'unknown',
			zone: hit.seg ? zoneOf(hit.name, input.firewall) : 'none',
			dnsProfile: hit.seg ? dnsProfileOf(hit.name, input.dhcp) : 'unresolved',
			reservation: reservationOf(lease.macaddr, lease.ipaddr, input.dhcp),
			tags: tagsOf(lease.macaddr, input.dhcp),
			expires: typeof lease.expires === 'number' ? lease.expires : 0
		};
	});
}
