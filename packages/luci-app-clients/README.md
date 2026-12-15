# luci-app-clients

LuCI page *Status > Clients*. Read only. Uses `luci-lib-tabulator` for the table.

On the router: `files/` only (menu entry, read permissions, `view/clients.js`,
`clients/core.js`, `clients/clients.css`). No Node.js there. No settings file of its own.

## Source and build (on the PC)

| Path | What |
| --- | --- |
| `src/normalize.ts` | leases + router settings -> one row per lease (segment, VLAN, zone, DNS profile, MAC type, reservation, tags) |
| `src/schema.ts` | the column list; table columns, labels and the CSV protection come from it |
| `src/grid.ts` | table, search, filter menus, counters, column menu, export |
| `src/csv.ts` | neutralises spreadsheet formulas in exported text |
| `tests/` | unit tests and jsdom tests against the real vendored Tabulator |
| `files/www/.../clients/core.js` | **generated** from `src/` by `node build.mjs`, committed |

    npm ci
    npm run typecheck
    npm test
    npm run build            # rewrites files/www/luci-static/resources/clients/core.js
    npm run verify           # all of the above, then fails if core.js differs from the committed one

## Data it reads (all read only)

`luci-rpc getDHCPLeases`, UCI `network`, `dhcp`, `firewall`.

Tags: the `tag` option of the `host` entries in `/etc/config/dhcp` (what Salt writes for
dnsmasq; several tags are one text separated by spaces). A host entry needs no fixed
address to carry tags. DNS profile: the dnsmasq instance a segment uses; the original
(unnamed) one is shown as `unfiltered`.
