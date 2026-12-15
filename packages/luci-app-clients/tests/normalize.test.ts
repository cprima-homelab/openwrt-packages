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

test('dns profile: from the dnsmasq instance a segment uses', () => {
	const anon = { ...sec('dnsmasq', 'cfgAAAAAA', {}), '.anonymous': true };
	const dhcp = [
		anon,
		sec('dnsmasq', 'aggressive', {}),
		sec('dhcp', 'home', { interface: 'home', instance: 'cfgAAAAAA' }),
		sec('dhcp', 'iot', { interface: 'iot', instance: 'aggressive' }),
		sec('dhcp', 'bare', { interface: 'bare' }),
		sec('dhcp', 'ghost', { interface: 'ghost', instance: 'gone' })
	];
	assert.equal(dnsProfileOf('home', dhcp), 'unfiltered');   // the anonymous original, whatever its id
	assert.equal(dnsProfileOf('iot', dhcp), 'aggressive');
	assert.equal(dnsProfileOf('bare', dhcp), 'unresolved');   // no instance named
	assert.equal(dnsProfileOf('none', dhcp), 'unresolved');   // no such segment
	assert.equal(dnsProfileOf('ghost', dhcp), 'unresolved');  // instance does not exist
	// the anonymous id changes after a rebuild: nothing else to keep in step
	const rebuilt = [ { ...sec('dnsmasq', 'cfgBBBBBB', {}), '.anonymous': true }, sec('dhcp', 'home', { interface: 'home', instance: 'cfgBBBBBB' }) ];
	assert.equal(dnsProfileOf('home', rebuilt), 'unfiltered');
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
			sec('dnsmasq', 'moderate', {}),
			sec('dhcp', 'home', { interface: 'home', instance: 'moderate' }),
			sec('host', 't', { mac: '0e:88:f7:4d:29:5f', tag: 'ios' })
		],
		firewall: [ sec('zone', 'z1', { name: 'home', network: [ 'home' ] }) ]
	});
	assert.equal(rows.length, 1);
	assert.deepEqual(rows[0], {
		hostname: 'tablet', ip: '10.38.127.108', mac: '0e:88:f7:4d:29:5f', macType: 'local',
		segment: 'home', vlan: '127', zone: 'home', dnsProfile: 'moderate',
		reservation: 'none', tags: [ 'ios' ], expires: 60
	});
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
