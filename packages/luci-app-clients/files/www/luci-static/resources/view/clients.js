'use strict';
'require view';
'require poll';
'require rpc';
'require fs';
'require uci';
'require clients.core as core';

// The page itself. All logic (joining leases with the router's settings, filters,
// table) is in clients/core.js, built from src/ and tested. This file only fetches
// the data and connects it.

var CONFIGS = [ 'network', 'dhcp', 'firewall' ];
var ASSETS = L.resource('vendor/tabulator/tabulator.min.js').replace(/tabulator\.min\.js$/, '');
var OWN = L.resource('clients/clients.css');

var HELPER = '/usr/libexec/luci-app-clients-wifi';

var getLeases = rpc.declare({
	object: 'luci-rpc',
	method: 'getDHCPLeases',
	expect: { dhcp_leases: [] }
});

var getHints = rpc.declare({
	object: 'luci-rpc',
	method: 'getHostHints',
	expect: { '': {} }
});

var getAssoc = rpc.declare({
	object: 'iwinfo',
	method: 'assoclist',
	params: [ 'device' ],
	expect: { results: [] }
});

// Access point interfaces with SSID and logical network. Read through a small script
// because the router's own status call also contains the Wi-Fi passwords.
function getWireless() {
	return fs.exec_direct(HELPER, [], 'json');
}

function loadCss(href) {
	var link = document.createElement('link');
	link.rel = 'stylesheet';
	link.href = href;
	document.head.appendChild(link);
}

function loadScript(src) {
	return new Promise(function(resolve, reject) {
		var script = document.createElement('script');
		script.src = src;
		script.onload = resolve;
		script.onerror = function() { reject(new Error(_('Could not load %s').format(src))); };
		document.head.appendChild(script);
	});
}

function sections(config) {
	try {
		return uci.sections(config);
	} catch (e) {
		// A settings file that does not exist is an empty one.
		return [];
	}
}

// Every source is read on its own: one that fails is reported, and the others are
// still shown. Only when all fail the whole refresh counts as failed.
function collect() {
	var failed = [];
	var guard = function(name, promise, fallback) {
		return promise.then(null, function() {
			if (failed.indexOf(name) < 0)
				failed.push(name);
			return fallback;
		});
	};

	CONFIGS.forEach(function(c) { uci.unload(c); });

	var wireless = guard(_('Wi-Fi'), getWireless(), []).then(function(list) {
		var wifi = (Array.isArray(list) ? list : []).map(function(i) {
			return { ifname: i.ifname, ssid: i.ssid || '', networks: Array.isArray(i.network) ? i.network : [] };
		});
		return Promise.all(wifi.map(function(w) {
			return guard(_('Wi-Fi'), getAssoc(w.ifname), []);
		})).then(function(lists) {
			var assoc = {};
			wifi.forEach(function(w, n) { assoc[w.ifname] = lists[n]; });
			return { wifi: wifi, assoc: assoc };
		});
	});

	return Promise.all([
		guard(_('DHCP leases'), getLeases(), null),
		guard(_('neighbours'), getHints(), null),
		wireless
	].concat(CONFIGS.map(function(c) {
		return uci.load(c).catch(function() { return null; });
	}))).then(function(result) {
		if (result[0] === null && result[1] === null && failed.indexOf(_('Wi-Fi')) >= 0)
			throw new Error('no source answered');
		return {
			failed: failed,
			rows: core.buildRows({
				leases: result[0] || [],
				hints: result[1] || {},
				wifi: result[2].wifi,
				assoc: result[2].assoc,
				network: sections('network'),
				dhcp: sections('dhcp'),
				firewall: sections('firewall')
			})
		};
	});
}

function notice(failed) {
	return failed.length ? _('Could not read: %s. What the other sources saw is still shown.').format(failed.join(', ')) : null;
}

function clock() {
	return new Date().toLocaleTimeString();
}

return view.extend({
	load: function() {
		if (!window.Tabulator) {
			loadCss(ASSETS + 'tabulator.min.css');
			loadCss(OWN);
		}
		return Promise.all([
			window.Tabulator ? null : loadScript(ASSETS + 'tabulator.min.js'),
			collect()
		]).then(function(result) { return result[1]; });
	},

	render: function(data) {
		var mount = E('div', { 'class': 'cl-mount' });
		var grid = new core.ClientsGrid(mount);
		var lastGood = clock();

		grid.update(data.rows, notice(data.failed));

		poll.add(function() {
			return collect().then(function(fresh) {
				lastGood = clock();
				return grid.update(fresh.rows, notice(fresh.failed));
			}).catch(function() {
				// Keep the rows on the screen and say that they are old.
				grid.setStale(_('The router did not answer. Showing the data from %s.').format(lastGood));
			});
		}, 5);

		return E([
			E('h2', {}, [ _('Clients') ]),
			E('div', { 'class': 'cbi-map-descr' }, [
				_('Devices seen by DHCP, Wi-Fi and the neighbour list, with network segment, MAC type and tags. A neighbour entry only means the router has seen the device. Tags come from the host entries in /etc/config/dhcp.')
			]),
			mount
		]);
	},

	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
