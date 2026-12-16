import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	buildRows, classifyMac, matchSegment, segments, vlanOf, dnsProfileOf, reservationOf, tagsOf,
	type Section
} from '../src/normalize.ts';
import { safeCell, toCsv } from '../src/csv.ts';

const sec = (type: string, name: string, o: Record<string, unknown> = {}): Section =>
	({ '.name': name, '.type': type, ...o });

test('mac type', () => {
	assert.equal(classifyMac('02:00:00:00:00:01'), 'local');
	assert.equal(classifyMac('0E:88:F7:4D:29:5F'), 'local');
	assert.equal(classifyMac('00:11:22:33:44:55'), 'global');
	assert.equal(classifyMac('01:00:5E:00:00:01'), 'multicast');
	assert.equal(classifyMac('not a mac'), 'unknown');
	assert.equal(classifyMac(''), 'unknown');
});

const network = [
	sec('interface', 'home', { device: 'br-lan.127', ipaddr: '10.38.127.1', netmask: '255.255.255.0' }),
	sec('interface', 'wide', { device: 'br-lan.9', ipaddr: '10.38.0.1/16' }),
	sec('interface', 'twinA', { device: 'br-lan.7', ipaddr: '10.99.0.1', netmask: '255.255.255.0' }),
	sec('interface', 'twinB', { device: 'br-lan.8', ipaddr: '10.99.0.2', netmask: '255.255.255.0' }),
	sec('interface', 'wan6', { proto: 'dhcpv6' }),
	sec('bridge-vlan', 'vlan127', { device: 'br-lan', vlan: '127' }),
	sec('bridge-vlan', 'weird', { device: 'br-lan', vlan: '9' })
];

test('segment: longest prefix, unknown, ambiguous', () => {
	const segs = segments(network);
	assert.equal(segs.length, 4);
	assert.equal(matchSegment('10.38.127.20', segs).name, 'home');
	assert.equal(matchSegment('10.38.5.5', segs).name, 'wide');
	assert.equal(matchSegment('192.168.1.1', segs).name, 'unknown');
	assert.equal(matchSegment('10.99.0.50', segs).name, 'ambiguous');
	assert.equal(matchSegment('garbage', segs).name, 'unknown');
});

test('vlan comes from bridge-vlan, not from the device name', () => {
	assert.equal(vlanOf('br-lan.127', network), '127');
	assert.equal(vlanOf('br-lan.9', network), '9');
	assert.equal(vlanOf('br-lan.55', network), 'unknown');
});

test('dns profile: from the instance that listens on the segment\'s device', () => {
	const anon = { ...sec('dnsmasq', 'cfgAAAAAA', { interface: [ 'br-lan.127', 'br-lan.42' ] }), '.anonymous': true };
	const dhcp = [
		anon,
		sec('dnsmasq', 'aggressive', { interface: 'br-lan.51' }),
		sec('dnsmasq', 'central', { port: '5353', interface: [ 'br-lan.127', 'br-lan.42', 'br-lan.51', 'br-lan.200' ] }),
		sec('dhcp', 'home', { interface: 'home', instance: 'central' })
	];
	assert.equal(dnsProfileOf('br-lan.127', dhcp), 'unfiltered');   // the anonymous original, whatever its id
	assert.equal(dnsProfileOf('br-lan.51', dhcp), 'aggressive');
	assert.equal(dnsProfileOf('br-lan.200', dhcp), 'unresolved');   // only the central instance lists it: it answers no client
	assert.equal(dnsProfileOf('', dhcp), 'unresolved');             // no such segment
	// the same device on two answering instances is reported, not guessed
	const twice = [ ...dhcp, sec('dnsmasq', 'moderate', { interface: 'br-lan.51' }) ];
	assert.equal(dnsProfileOf('br-lan.51', twice), 'ambiguous');
	// the anonymous id changes after a rebuild: nothing else to keep in step
	const rebuilt = [ { ...sec('dnsmasq', 'cfgBBBBBB', { interface: 'br-lan.127' }), '.anonymous': true } ];
	assert.equal(dnsProfileOf('br-lan.127', rebuilt), 'unfiltered');
	// port 53 written out is the same as no port
	assert.equal(dnsProfileOf('br-lan.9', [ sec('dnsmasq', 'moderate', { port: '53', interface: 'br-lan.9' }) ]), 'moderate');
});

test('reservation states', () => {
	const dhcp = [
		sec('host', 'a', { mac: 'AA:BB:CC:00:00:01', ip: '10.0.0.5' }),
		sec('host', 'b', { mac: [ 'aa:bb:cc:00:00:02', 'aa:bb:cc:00:00:03' ], ip: '10.0.0.6' })
	];
	assert.equal(reservationOf('aa:bb:cc:00:00:01', '10.0.0.5', dhcp), 'match');
	assert.equal(reservationOf('aa:bb:cc:00:00:01', '10.0.0.99', dhcp), 'mismatch');
	assert.equal(reservationOf('aa:bb:cc:00:00:03', '10.0.0.6', dhcp), 'match');
	assert.equal(reservationOf('de:ad:be:ef:00:01', '10.0.0.5', dhcp), 'address-taken');
	assert.equal(reservationOf('de:ad:be:ef:00:01', '10.0.0.77', dhcp), 'none');
	// a host entry without an address (name or tags only) is not a reservation
	const nameOnly = [ sec('host', 'n', { mac: 'cc:cc:cc:00:00:01', tag: 'android' }) ];
	assert.equal(reservationOf('cc:cc:cc:00:00:01', '10.0.0.50', nameOnly), 'none');
});

test('tags: from dhcp host entries; text or list, several macs, case-insensitive, no address needed', () => {
	const dhcp = [
		sec('host', 'tablet', { mac: [ '0E:88:F7:4D:29:5F', '0e:88:f7:4d:29:60' ], tag: 'ios  tablet mobile' }),
		sec('host', 'other', { mac: '0e:88:f7:4d:29:5f', tag: [ 'extra' ] }),     // second entry, same device
		sec('host', 'noip', { mac: 'aa:aa:aa:aa:aa:aa', tag: 'android' }),        // tagged without a fixed address
		sec('host', 'plain', { mac: 'bb:bb:bb:bb:bb:bb', ip: '10.0.0.9' }),       // reservation without tags
		sec('dhcp', 'x', { mac: '00:00:00:00:00:00', tag: 'wrongtype' })          // not a host entry
	];
	assert.deepEqual(tagsOf('0e:88:f7:4d:29:5f', dhcp), [ 'extra', 'ios', 'mobile', 'tablet' ]);
	assert.deepEqual(tagsOf('0e:88:f7:4d:29:60', dhcp), [ 'ios', 'mobile', 'tablet' ]);
	assert.deepEqual(tagsOf('AA:AA:AA:AA:AA:AA', dhcp), [ 'android' ]);
	assert.deepEqual(tagsOf('bb:bb:bb:bb:bb:bb', dhcp), []);
	assert.deepEqual(tagsOf('00:00:00:00:00:00', dhcp), []);
});

test('rows: empty lease list is a valid empty table', () => {
	assert.deepEqual(buildRows({ leases: [], network, dhcp: [], firewall: [] }), []);
});

test('rows: one lease end to end', () => {
	const rows = buildRows({
		leases: [ { hostname: 'tablet', macaddr: '0E:88:F7:4D:29:5F', ipaddr: '10.38.127.108', expires: 60 } ],
		network,
		dhcp: [
			sec('dnsmasq', 'moderate', { interface: 'br-lan.127' }), sec('dnsmasq', 'central', { port: '5353', interface: 'br-lan.127' }),
			sec('dhcp', 'home', { interface: 'home', instance: 'central' }),
			sec('host', 't', { mac: '0e:88:f7:4d:29:5f', tag: 'ios' })
		],
		firewall: [ sec('zone', 'z1', { name: 'home', network: [ 'home' ] }) ]
	});
	assert.equal(rows.length, 1);
	assert.deepEqual(rows[0], {
		hostname: 'tablet', ip: '10.38.127.108', ip6: '', mac: '0e:88:f7:4d:29:5f', macType: 'local',
		admission: 'known', seenVia: [ 'dhcp' ],
		segment: 'home', vlan: '127', zone: 'home', dnsProfile: 'moderate',
		reservation: 'none', tags: [ 'ios' ], ssid: '', signal: null, connected: null, expires: 60
	});
});

const wifi = [
	{ ifname: 'phy0-ap2', ssid: 'WLAN-HOME', networks: [ 'home' ] },
	{ ifname: 'phy1-ap2', ssid: 'WLAN-HOME', networks: [ 'home' ] },
	{ ifname: 'phy0-ap9', ssid: 'WLAN-TWO', networks: [ 'twinA', 'twinB' ] },
	{ ifname: 'phy0-ap8', ssid: 'WLAN-NONE', networks: [] }
];
const base = { network, dhcp: [] as Section[], firewall: [] as Section[] };

test('rows: Wi-Fi association without a lease appears; segment from the interface network, not the SSID', () => {
	const rows = buildRows({
		...base, leases: [], wifi,
		assoc: { 'phy0-ap2': [ { mac: 'DE:AD:BE:EF:00:01', signal: -61, connected_time: 120 } ] }
	});
	assert.equal(rows.length, 1);
	assert.equal(rows[0].segment, 'home');
	assert.equal(rows[0].ssid, 'WLAN-HOME');
	assert.deepEqual(rows[0].seenVia, [ 'wifi' ]);
	assert.equal(rows[0].signal, -61);
	assert.equal(rows[0].connected, 120);
	assert.equal(rows[0].expires, null);
	assert.equal(rows[0].ip, '');
	assert.equal(rows[0].admission, 'unknown');
	assert.equal(rows[0].macType, 'local');
});

test('rows: wireless interface with two networks or none is ambiguous or unknown, never guessed', () => {
	const rows = buildRows({
		...base, leases: [], wifi,
		assoc: { 'phy0-ap9': [ { mac: '00:00:00:00:00:01' } ], 'phy0-ap8': [ { mac: '00:00:00:00:00:02' } ] }
	});
	assert.deepEqual(rows.map(r => r.segment).sort(), [ 'ambiguous', 'unknown' ]);
});

test('rows: lease and Wi-Fi observation of one device merge', () => {
	const rows = buildRows({
		...base,
		leases: [ { hostname: 'phone', macaddr: 'AA:00:00:00:00:01', ipaddr: '10.38.127.50', expires: 90 } ],
		wifi, assoc: { 'phy1-ap2': [ { mac: 'aa:00:00:00:00:01', signal: -50, connected_time: 30 } ] },
		hints: { 'AA:00:00:00:00:01': { ipaddrs: [ '10.38.127.50' ], ip6addrs: [ 'fe80::1' ], name: 'phone.lan' } }
	});
	assert.equal(rows.length, 1);
	assert.deepEqual(rows[0].seenVia, [ 'dhcp', 'wifi', 'neighbour' ]);
	assert.equal(rows[0].hostname, 'phone');           // the lease name wins over the neighbour name
	assert.equal(rows[0].ip6, 'fe80::1');
	assert.equal(rows[0].expires, 90);
	assert.equal(rows[0].signal, -50);
});

test('rows: a device that left the Wi-Fi loses the Wi-Fi mark but keeps the lease', () => {
	const input = {
		...base,
		leases: [ { hostname: 'phone', macaddr: 'aa:00:00:00:00:01', ipaddr: '10.38.127.50', expires: 90 } ], wifi
	};
	const on = buildRows({ ...input, assoc: { 'phy1-ap2': [ { mac: 'aa:00:00:00:00:01', signal: -50, connected_time: 30 } ] } });
	const off = buildRows({ ...input, assoc: { 'phy1-ap2': [] } });
	assert.deepEqual(on[0].seenVia, [ 'dhcp', 'wifi' ]);
	assert.deepEqual(off[0].seenVia, [ 'dhcp' ]);
	assert.equal(off[0].signal, null);
	assert.equal(off[0].connected, null);
	assert.equal(off[0].ssid, '');
});

test('rows: neighbour-only device is marked as seen, nothing more; IPv6-only still shows', () => {
	const rows = buildRows({
		...base, leases: [],
		hints: {
			'BB:00:00:00:00:01': { ipaddrs: [ '10.38.127.77' ], ip6addrs: [], name: 'ghost' },
			'BB:00:00:00:00:02': { ipaddrs: [], ip6addrs: [ 'fd00::2' ] },
			'not-a-mac': { ipaddrs: [ '10.38.127.78' ] }
		}
	});
	assert.equal(rows.length, 2);
	const ghost = rows.find(r => r.mac === 'bb:00:00:00:00:01')!;
	assert.deepEqual(ghost.seenVia, [ 'neighbour' ]);
	assert.equal(ghost.segment, 'home');
	assert.equal(ghost.hostname, 'ghost');
	assert.equal(ghost.expires, null);
	assert.equal(ghost.signal, null);
	const v6 = rows.find(r => r.mac === 'bb:00:00:00:00:02')!;
	assert.equal(v6.segment, 'unknown');
	assert.equal(v6.ip6, 'fd00::2');
	assert.equal(v6.ip, '');
});

test('rows: the router itself (any of its own addresses) is not listed as a device', () => {
	const rows = buildRows({
		...base, leases: [],
		hints: {
			'94:83:C4:E3:C2:A4': { ipaddrs: [ '10.38.127.1', '10.99.0.1' ], ip6addrs: [ 'fe80::1' ], name: 'router' },
			'BB:00:00:00:00:09': { ipaddrs: [ '10.38.127.77' ] }
		}
	});
	assert.deepEqual(rows.map(r => r.mac), [ 'bb:00:00:00:00:09' ]);
});

test('rows: identity is MAC plus segment; one MAC on two networks gives two rows', () => {
	const rows = buildRows({
		...base,
		leases: [ { hostname: 'laptop', macaddr: 'CC:00:00:00:00:01', ipaddr: '10.38.127.60', expires: 10 } ],
		hints: { 'CC:00:00:00:00:01': { ipaddrs: [ '10.38.127.60', '10.99.0.50' ] } }
	});
	assert.equal(rows.length, 2);
	assert.deepEqual(rows.map(r => r.segment).sort(), [ 'ambiguous', 'home' ]);
	assert.deepEqual(rows.find(r => r.segment === 'home')!.seenVia, [ 'dhcp', 'neighbour' ]);
});

test('rows: admission is known only when the MAC has a dhcp host entry (address not needed)', () => {
	const rows = buildRows({
		...base,
		dhcp: [ sec('host', 'h1', { mac: 'dd:00:00:00:00:01', tag: 'x' }), sec('host', 'h2', { mac: 'dd:00:00:00:00:02', ip: '10.38.127.9' }) ],
		leases: [
			{ macaddr: 'DD:00:00:00:00:01', ipaddr: '10.38.127.1' },
			{ macaddr: 'DD:00:00:00:00:02', ipaddr: '10.38.127.9' },
			{ macaddr: 'DD:00:00:00:00:03', ipaddr: '10.38.127.3' }
		]
	});
	assert.deepEqual(rows.map(r => r.admission), [ 'known', 'known', 'unknown' ]);
});

test('rows: a source that gives nothing never removes what another saw', () => {
	const leases = [ { hostname: 'a', macaddr: 'EE:00:00:00:00:01', ipaddr: '10.38.127.5', expires: 5 } ];
	const full = buildRows({ ...base, leases, hints: { 'EE:00:00:00:00:02': { ipaddrs: [ '10.38.127.6' ] } } });
	const noHints = buildRows({ ...base, leases });
	const noLeases = buildRows({ ...base, leases: [], hints: { 'EE:00:00:00:00:02': { ipaddrs: [ '10.38.127.6' ] } } });
	assert.equal(full.length, 2);
	assert.deepEqual(noHints.map(r => r.mac), [ 'ee:00:00:00:00:01' ]);
	assert.deepEqual(noLeases.map(r => r.mac), [ 'ee:00:00:00:00:02' ]);
});

test('csv: formula characters get an apostrophe', () => {
	assert.equal(safeCell("=cmd|' /C calc'!A0"), "'=cmd|' /C calc'!A0");
	assert.equal(safeCell('+1'), "'+1");
	assert.equal(safeCell('-1'), "'-1");
	assert.equal(safeCell('@SUM(1)'), "'@SUM(1)");
	assert.equal(safeCell('\tx'), "'\tx");
	assert.equal(safeCell('plain'), 'plain');
	assert.equal(safeCell([ 'a', 'b' ]), 'a b');
	assert.equal(toCsv([ 'h' ], [ [ '=1+1' ], [ 'a,"b"' ] ]), "h\r\n'=1+1\r\n\"a,\"\"b\"\"\"\r\n");
});
