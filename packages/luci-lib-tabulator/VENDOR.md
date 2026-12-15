# Vendored: Tabulator

Unmodified copy of a third-party library. No code of ours in this package.

| | |
| --- | --- |
| Library | Tabulator (`tabulator-tables` on npm) |
| Version | 6.7.1 |
| Licence | MIT, text in `LICENSE` (copied from the npm package) |
| Source | `npm pack tabulator-tables@6.7.1` |
| Tarball SHA-256 | `e962fb9df2d3e77fe515e583081088b3d1e8e16b89cd1d23e2301052e4df96d8` |
| Files taken | `package/dist/js/tabulator.min.js`, `package/dist/css/tabulator.min.css`, `package/LICENSE` |

SHA-256 of each file we ship is in `SHA256SUMS`. Check with:

    cd packages/luci-lib-tabulator && sha256sum -c SHA256SUMS

Updating: pack the new version, compare the tarball hash with what the npm registry
reports, copy the same three files, rewrite `SHA256SUMS`, change the version here and in
`Makefile`. Nothing is downloaded at build time or on the router.

Notes for users of this library (found in the 6.7.1 trial):
- The `list` header filter and list editors insert their values as HTML. Never feed them
  device-supplied text without an `itemFormatter` that escapes it.
- CSV export writes cell text as it is. Spreadsheet formula protection has to be done by the
  user of the library (see `luci-app-clients`, `accessorDownload`).
