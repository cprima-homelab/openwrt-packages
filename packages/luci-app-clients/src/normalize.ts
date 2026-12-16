// Pure functions: turn the router's answers (leases and UCI sections) into one
// row per device and segment (leases, Wi-Fi associations, neighbours). No LuCI, no browser, no Tabulator in here, so every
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

/** One entry of luci-rpc getHostHints: what the router has seen of a MAC (no state is kept). */
export interface HostHint {
	ipaddrs?: string[];
	ip6addrs?: string[];
	name?: string;
}

/** A wireless access point interface from "network.wireless status", reduced to what is needed. */
export interface WifiIface {
	ifname: string;
	ssid: string;
	/** Logical networks of the interface (names of network interfaces). */
	networks: string[];
}

/** One station of "iwinfo assoclist". */
export interface Assoc {
	mac: string;
	signal?: number;
	connected_time?: number;
}

export interface Inputs {
	leases: Lease[];
	hints?: Record<string, HostHint>;
	wifi?: WifiIface[];
	/** Stations per interface name (key = WifiIface.ifname). */
	assoc?: Record<string, Assoc[]>;
	network: Section[];
	dhcp: Section[];
	firewall: Section[];
}

export type Via = 'dhcp' | 'wifi' | 'neighbour';
export type Admission = 'known' | 'unknown';

export interface Row {
	hostname: string;
	/** First IPv4 address; empty when none is known. */
	ip: string;
	/** IPv6 addresses seen for the MAC, separated by spaces. */
	ip6: string;
	mac: string;
	macType: MacType;
	/** Known = the MAC has a host entry in /etc/config/dhcp. It says nothing about network access. */
	admission: Admission;
	/** Which sources observed this device on this segment. */
	seenVia: Via[];
	segment: string;
	vlan: string;
	zone: string;
	dnsProfile: string;
	reservation: ReservationState;
	tags: string[];
	ssid: string;
	/** dBm, only for a current Wi-Fi association. */
	signal: number | null;
	/** Seconds associated, only for a current Wi-Fi association. */
	connected: number | null;
	/** Seconds of lease left, only for a DHCP lease. */
	expires: number | null;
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
 * DNS profile of a segment: the name service (dnsmasq) instance that answers the
 * segment's clients' DNS queries, read from what each instance listens on (its
 * "interface" list holds network devices), not from the instance that hands out
 * addresses. An instance on a port other than 53 (the central address handout)
 * answers no client and is skipped. The original instance has no name of its
 * own (anonymous section); it is the unfiltered one. Nothing found: "unresolved";
 * two instances: "ambiguous". Never a guess.
 */
export function dnsProfileOf(device: string, dhcp: Section[]): string {
	if (!device)
		return 'unresolved';
	const serving = dhcp.filter(s => s['.type'] === 'dnsmasq'
		&& (s.port === undefined || String(s.port) === '53')
		&& asList(s.interface).includes(device));
	if (serving.length === 0)
		return 'unresolved';
	if (serving.length > 1)
		return 'ambiguous';
	return serving[0]['.anonymous'] === true ? 'unfiltered' : serving[0]['.name'];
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

interface Observation {
	mac: string;
	segment: string;
	hostname: string;
	ip: string;
	ip6: string[];
	via: Set<Via>;
	ssid: string;
	signal: number | null;
	connected: number | null;
	expires: number | null;
}

/** Addresses of the router itself (IPv4 of its network interfaces). The router is not a client. */
export function ownAddresses(network: Section[]): Set<string> {
	const own = new Set<string>();
	for (const s of network)
		if (s['.type'] === 'interface')
			for (const a of asList(s.ipaddr))
				own.add(a.split('/')[0]);
	return own;
}

const VIA_ORDER: Via[] = [ 'dhcp', 'wifi', 'neighbour' ];

/** Segment of a wireless interface: its one logical network. Never guessed from the SSID. */
function wifiSegment(iface: WifiIface): string {
	if (iface.networks.length === 1)
		return iface.networks[0];
	return iface.networks.length === 0 ? 'unknown' : 'ambiguous';
}

/**
 * One row per device (MAC) and segment, merged from what each source saw:
 * DHCP lease, current Wi-Fi association, and the router's neighbour list (which
 * only says "seen", not "connected now"). A missing or empty source simply
 * contributes nothing; it never removes what another source saw.
 */
export function buildRows(input: Inputs): Row[] {
	const segs = segments(input.network);
	const found = new Map<string, Observation>();
	const observe = (macRaw: string, segment: string): Observation => {
		const mac = normalizeMac(macRaw);
		const key = `${mac}|${segment}`;
		let o = found.get(key);
		if (!o) {
			o = { mac, segment, hostname: '', ip: '', ip6: [], via: new Set(), ssid: '', signal: null, connected: null, expires: null };
			found.set(key, o);
		}
		return o;
	};

	for (const lease of input.leases) {
		const o = observe(lease.macaddr, matchSegment(lease.ipaddr, segs).name);
		o.via.add('dhcp');
		o.ip = o.ip || lease.ipaddr;
		o.hostname = o.hostname || lease.hostname || '';
		o.expires = typeof lease.expires === 'number' ? lease.expires : 0;
	}

	for (const iface of input.wifi ?? []) {
		const segment = wifiSegment(iface);
		for (const station of input.assoc?.[iface.ifname] ?? []) {
			const o = observe(station.mac, segment);
			o.via.add('wifi');
			o.ssid = iface.ssid;
			o.signal = typeof station.signal === 'number' ? station.signal : null;
			o.connected = typeof station.connected_time === 'number' ? station.connected_time : null;
		}
	}

	const own = ownAddresses(input.network);
	const hints = Object.entries(input.hints ?? {})
		.filter(([ mac ]) => MAC.test(mac))
		.filter(([ , hint ]) => !(hint.ipaddrs ?? []).some(ip => own.has(ip)));
	for (const [ mac, hint ] of hints)
		for (const ip of hint.ipaddrs ?? []) {
			const o = observe(mac, matchSegment(ip, segs).name);
			o.via.add('neighbour');
			o.ip = o.ip || ip;
		}
	for (const [ mac, hint ] of hints) {
		const m = normalizeMac(mac);
		let rows = [ ...found.values() ].filter(o => o.mac === m);
		if (rows.length === 0 && (hint.ip6addrs ?? []).length > 0) {
			const o = observe(mac, 'unknown');
			o.via.add('neighbour');
			rows = [ o ];
		}
		for (const o of rows) {
			o.ip6 = [ ...new Set([ ...o.ip6, ...(hint.ip6addrs ?? []) ]) ];
			o.hostname = o.hostname || hint.name || '';
		}
	}

	const known = new Set<string>();
	for (const s of input.dhcp)
		if (s['.type'] === 'host')
			asList(s.mac).forEach(m => known.add(normalizeMac(m)));

	return [ ...found.values() ].map(o => {
		const seg = segs.find(s => s.name === o.segment);
		return {
			hostname: o.hostname,
			ip: o.ip,
			ip6: o.ip6.join(' '),
			mac: o.mac,
			macType: classifyMac(o.mac),
			admission: known.has(o.mac) ? 'known' : 'unknown',
			seenVia: VIA_ORDER.filter(v => o.via.has(v)),
			segment: o.segment,
			vlan: seg ? vlanOf(seg.device, input.network) : 'unknown',
			zone: seg ? zoneOf(o.segment, input.firewall) : 'none',
			dnsProfile: seg ? dnsProfileOf(seg.device, input.dhcp) : 'unresolved',
			reservation: o.ip ? reservationOf(o.mac, o.ip, input.dhcp) : 'none',
			tags: tagsOf(o.mac, input.dhcp),
			ssid: o.ssid,
			signal: o.signal,
			connected: o.connected,
			expires: o.expires
		} satisfies Row;
	});
}
