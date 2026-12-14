'use strict';
'require view';
'require fs';
'require ui';

// Text from the router is always passed as [ text ]: LuCI inserts a bare
// string as HTML, a list item as plain text.

var HELPER = '/usr/libexec/luci-app-caddy';

function run(command) {
	return fs.exec(HELPER, [ command ]);
}

function output(res) {
	return ((res.stdout || '') + (res.stderr || '')).trim();
}

function block(text) {
	return E('pre', { 'style': 'white-space:pre-wrap;word-break:break-all' }, [ text ]);
}

function showResult(title, res) {
	ui.showModal(title, [
		E('p', {}, [ res.code === 0 ? _('OK') : _('Failed') ]),
		block(output(res) || '-'),
		E('div', { 'class': 'right' }, [
			E('button', { 'class': 'btn', 'click': ui.hideModal }, [ _('Close') ])
		])
	]);
}

function duration(seconds) {
	var d = Math.floor(seconds / 86400),
	    h = Math.floor(seconds % 86400 / 3600),
	    m = Math.floor(seconds % 3600 / 60);
	return (d ? d + ' d ' : '') + h + ' h ' + m + ' min';
}

function row(name, value) {
	return E('tr', { 'class': 'tr' }, [
		E('td', { 'class': 'td left', 'width': '33%' }, [ name ]),
		E('td', { 'class': 'td left' }, [ value ])
	]);
}

return view.extend({
	handleSaveApply: null,
	handleSave: null,
	handleReset: null,

	load: function () {
		return Promise.all([
			run('status'),
			L.resolveDefault(fs.read('/etc/caddy/Caddyfile'), _('The file cannot be read.')),
			run('log')
		]);
	},

	handleCheck: function () {
		return run('check').then(function (res) {
			showResult(_('Check settings'), res);
		});
	},

	handleReload: function () {
		return run('reload').then(function (res) {
			showResult(_('Reload settings'), res);
		});
	},

	handleRestart: function () {
		ui.showModal(_('Restart Caddy?'), [
			E('p', {}, [ _('Web pages served by Caddy stop for a moment, this one too if it was opened through Caddy.') ]),
			E('div', { 'class': 'right' }, [
				E('button', { 'class': 'btn', 'click': ui.hideModal }, [ _('Cancel') ]),
				' ',
				E('button', {
					'class': 'btn cbi-button-negative',
					'click': function () {
						ui.showModal(_('Restarting'), [
							E('p', { 'class': 'spinning' }, [ _('The page reloads in a few seconds.') ])
						]);
						// The answer can get lost while Caddy restarts.
						run('restart').catch(function () {}).then(function () {
							window.setTimeout(function () { window.location.reload(); }, 5000);
						});
					}
				}, [ _('Restart') ])
			])
		]);
	},

	render: function (data) {
		var status = {};

		try { status = JSON.parse(data[0].stdout); } catch (e) {}

		var running = status.pid > 0;

		return E('div', { 'class': 'cbi-map' }, [
			E('h2', {}, [ 'Caddy' ]),
			E('div', { 'class': 'cbi-section' }, [
				E('table', { 'class': 'table' }, [
					row(_('State'), running ? _('Running') : _('Stopped')),
					row(_('Version'), status.version || '-'),
					row(_('Process ID'), running ? String(status.pid) : '-'),
					row(_('Running for'), running ? duration(status.uptime) : '-'),
					row(_('Memory'), running ? (status.memory_kb / 1024).toFixed(1) + ' MiB' : '-')
				]),
				E('button', { 'class': 'btn cbi-button', 'click': ui.createHandlerFn(this, 'handleCheck') }, [ _('Check settings') ]),
				' ',
				E('button', { 'class': 'btn cbi-button-apply', 'click': ui.createHandlerFn(this, 'handleReload') }, [ _('Reload settings') ]),
				' ',
				E('button', { 'class': 'btn cbi-button-negative', 'click': ui.createHandlerFn(this, 'handleRestart') }, [ _('Restart') ])
			]),
			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, [ _('Settings file') ]),
				E('p', {}, [ '/etc/caddy/Caddyfile' ]),
				block(data[1])
			]),
			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, [ _('Latest log lines') ]),
				E('button', { 'class': 'btn cbi-button', 'click': function () { window.location.reload(); } }, [ _('Refresh') ]),
				block(output(data[2]) || _('No lines left in the router\'s log.'))
			])
		]);
	}
});
