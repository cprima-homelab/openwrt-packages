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

test('dns profile: unmapped instance is unresolved', () => {
	const dhcp = [
		sec('dhcp', 'home', { interface: 'home', instance: 'cfgAAAAAA' }),
		sec('dhcp', 'iot', { interface: 'iot', instance: 'aggressive' }),
		sec('dhcp', 'bare', { interface: 'bare' })
	];
	const clients = [
		sec('dns_policy', 'unfiltered', { instance: 'cfgAAAAAA' }),
		sec('dns_policy', 'aggressive', { instance: 'aggressive' })
	];
	assert.equal(dnsProfileOf('home', dhcp, clients), 'unfiltered');
	assert.equal(dnsProfileOf('iot', dhcp, clients), 'aggressive');
	assert.equal(dnsProfileOf('bare', dhcp, clients), 'unresolved');
	assert.equal(dnsProfileOf('none', dhcp, clients), 'unresolved');
	// the anonymous id changed after a rebuild and Salt has not written the new one yet
	assert.equal(dnsProfileOf('home', [ sec('dhcp', 'home', { interface: 'home', instance: 'cfgBBBBBB' }) ], clients), 'unresolved');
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
});

test('tags: several tags, several macs, case-insensitive', () => {
	const clients = [
		sec('client', 'tablet', { mac: [ '0E:88:F7:4D:29:5F', '0e:88:f7:4d:29:60' ], tag: [ 'ios', 'tablet', 'mobile' ] })
	];
	assert.deepEqual(tagsOf('0e:88:f7:4d:29:5f', clients), [ 'ios', 'mobile', 'tablet' ]);
	assert.deepEqual(tagsOf('0e:88:f7:4d:29:60', clients), [ 'ios', 'mobile', 'tablet' ]);
	assert.deepEqual(tagsOf('00:00:00:00:00:00', clients), []);
});

test('rows: empty lease list is a valid empty table', () => {
	assert.deepEqual(buildRows({ leases: [], network, dhcp: [], firewall: [], clients: [] }), []);
});

test('rows: one lease end to end', () => {
	const rows = buildRows({
		leases: [ { hostname: 'tablet', macaddr: '0E:88:F7:4D:29:5F', ipaddr: '10.38.127.108', expires: 60 } ],
		network,
		dhcp: [ sec('dhcp', 'home', { interface: 'home', instance: 'moderate' }) ],
		firewall: [ sec('zone', 'z1', { name: 'home', network: [ 'home' ] }) ],
		clients: [ sec('dns_policy', 'moderate', { instance: 'moderate' }), sec('client', 't', { mac: '0e:88:f7:4d:29:5f', tag: 'ios' }) ]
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
