'use strict';
'require view';
'require poll';
'require rpc';
'require uci';
'require clients.core as core';

// The page itself. All logic (joining leases with the router's settings, filters,
// table) is in clients/core.js, built from src/ and tested. This file only fetches
// the data and connects it.

var CONFIGS = [ 'network', 'dhcp', 'firewall', 'clients' ];
var ASSETS = L.resource('vendor/tabulator/tabulator.min.js').replace(/tabulator\.min\.js$/, '');
var OWN = L.resource('clients/clients.css');

var getLeases = rpc.declare({
	object: 'luci-rpc',
	method: 'getDHCPLeases',
	expect: { dhcp_leases: [] }
});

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
		// A settings file that does not exist yet (e.g. "clients") is an empty one.
		return [];
	}
}

function collect() {
	CONFIGS.forEach(function(c) { uci.unload(c); });
	return Promise.all([ getLeases() ].concat(CONFIGS.map(function(c) {
		return uci.load(c).catch(function() { return null; });
	}))).then(function(result) {
		return core.buildRows({
			leases: result[0],
			network: sections('network'),
			dhcp: sections('dhcp'),
			firewall: sections('firewall'),
			clients: sections('clients')
		});
	});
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

	render: function(rows) {
		var mount = E('div', { 'class': 'cl-mount' });
		var grid = new core.ClientsGrid(mount);
		var lastGood = clock();

		grid.update(rows);

		poll.add(function() {
			return collect().then(function(fresh) {
				lastGood = clock();
				return grid.update(fresh);
			}).catch(function() {
				// Keep the rows on the screen and say that they are old.
				grid.setStale(_('The router did not answer. Showing the data from %s.').format(lastGood));
			});
		}, 5);

		return E([
			E('h2', {}, [ _('Clients') ]),
			E('div', { 'class': 'cbi-map-descr' }, [
				_('Active DHCP leases together with network segment, MAC type and tags. Tags are set in /etc/config/clients.')
			]),
			mount
		]);
	},

	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
