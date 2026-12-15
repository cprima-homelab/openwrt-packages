// Builds files/www/luci-static/resources/clients/core.js: all our logic as one
// LuCI module. The result is committed; CI rebuilds it and fails on any difference
// (npm run verify). Nothing here runs on the router.
import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';

const out = 'files/www/luci-static/resources/clients/core.js';
mkdirSync('files/www/luci-static/resources/clients', { recursive: true });

await build({
	entryPoints: [ 'src/index.ts' ],
	bundle: true,
	format: 'iife',
	globalName: '__clientsCore',
	target: 'es2020',
	outfile: out,
	legalComments: 'none',
	// LuCI reads the 'require' lines from the top of the file, then runs the rest as a function body.
	banner: { js: "'use strict';\n'require baseclass';\n// Generated from src/ by build.mjs. Do not edit." },
	footer: { js: 'return baseclass.extend(__clientsCore);' }
});
