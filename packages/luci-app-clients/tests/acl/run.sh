#!/bin/sh
# Permission test for the Clients page, on a real OpenWrt 25.12 LuCI in a throwaway
# Docker container. It logs in as an account that has ONLY the read group
# luci-app-clients and checks, through the web server's /ubus endpoint (where LuCI
# really calls), what that account may and may not do.
#
#   sh tests/acl/run.sh [dir with luci-app-clients-*.apk and luci-lib-tabulator-*.apk]
#
# Exit code 0 = every expectation held. The container and its image are removed at
# the end, also on failure. Needs Docker and the internet (to fetch LuCI once).
#
# Known gap: the container has no Wi-Fi, so the objects network.wireless and hostapd.*
# do not exist; a call to them answers "not found" whatever the permissions are. They
# are checked as "not allowed" by their absence from the permission file below.

set -u
export MSYS_NO_PATHCONV=1
HERE=$(cd "$(dirname "$0")" && pwd)
PKG_DIR=${1:-"$HERE/../../../../dist/packages/25.12/x86_64"}
BASE_IMAGE=openwrt/rootfs:x86-64-25.12.6
IMAGE=luci-acl-test:tmp
NAME=luci-acl-test
PORT=${ACL_TEST_PORT:-8081}
CIDR=172.17.0.3/16
GW=172.17.0.1
FAILS=0

cleanup() {
	docker rm -f "$NAME" "$NAME-prep" >/dev/null 2>&1
	docker rmi "$IMAGE" >/dev/null 2>&1
}
trap cleanup EXIT

APP=$(ls "$PKG_DIR"/luci-app-clients-*.apk 2>/dev/null | head -1)
LIB=$(ls "$PKG_DIR"/luci-lib-tabulator-*.apk 2>/dev/null | head -1)
[ -n "$APP" ] && [ -n "$LIB" ] || { echo "no built packages in $PKG_DIR"; exit 2; }
# Docker on Windows wants drive-letter paths, not /d/...
if command -v cygpath >/dev/null 2>&1; then
	APP=$(cygpath -m "$APP"); LIB=$(cygpath -m "$LIB")
fi

echo "== building the test box from $(basename "$APP")"
docker run -d --name "$NAME-prep" "$BASE_IMAGE" sleep 900 >/dev/null || exit 2
docker exec "$NAME-prep" sh -c 'mkdir -p /var/lock /var/run; apk update >/dev/null 2>&1; apk add luci-light luci-theme-bootstrap uhttpd-mod-ubus uhttpd-mod-ucode rpcd-mod-iwinfo >/dev/null 2>&1' || exit 2
docker cp "$LIB" "$NAME-prep:/root/lib.apk"
docker cp "$APP" "$NAME-prep:/root/app.apk"
docker exec "$NAME-prep" apk add --allow-untrusted /root/lib.apk /root/app.apk >/dev/null 2>&1 || exit 2
docker commit "$NAME-prep" "$IMAGE" >/dev/null
docker rm -f "$NAME-prep" >/dev/null
docker run -d --name "$NAME" --privileged -p "$PORT:80" "$IMAGE" /sbin/init >/dev/null || exit 2
sleep 15
docker exec "$NAME" sh -c "
	ip addr add $CIDR dev br-lan; ip route replace default via $GW
	uci set uhttpd.main.rfc1918_filter=0; uci commit uhttpd
	uci set rpcd.viewer=login; uci set rpcd.viewer.username=viewer
	uci set rpcd.viewer.password=\"\$(uhttpd -m viewpw)\"
	uci add_list rpcd.viewer.read=luci-app-clients; uci commit rpcd
	/etc/init.d/rpcd restart; /etc/init.d/uhttpd restart; sleep 3" >/dev/null 2>&1

U=http://127.0.0.1:$PORT/ubus
A=00000000000000000000000000000000
call() { # session object method params-json
	curl -s -m 10 -X POST "$U" -H 'Content-Type: application/json' \
		-d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"call\",\"params\":[\"$1\",\"$2\",\"$3\",$4]}"
}
S=$(call $A session login '{"username":"viewer","password":"viewpw","timeout":300}' | sed -n 's/.*"ubus_rpc_session":"\([0-9a-f]*\)".*/\1/p')
[ -n "$S" ] || { echo "FAIL  could not log in as viewer"; exit 1; }

# expect <allowed|denied|refused> label session object method params
# allowed = the call went through the permission check (ubus result 0, 2 or 4)
# denied  = permission denied
# refused = went through, but the program itself exited with an error
expect() {
	want=$1; label=$2; shift 2
	out=$(call "$@")
	case "$out" in
		*'"result":[0,'*'"code":'[1-9]*) got=refused ;;
		*'"result":[0'*|*'"result":[2'*|*'"result":[4'*) got=allowed ;;
		*'"result":[6'*|*'"error"'*) got=denied ;;
		*) got="other($(echo "$out" | head -c 60))" ;;
	esac
	if [ "$got" = "$want" ]; then echo "ok    $want  $label"; else echo "FAIL  wanted $want, got $got  $label"; FAILS=$((FAILS+1)); fi
}

echo "== viewer: must be allowed"
expect allowed "luci-rpc getDHCPLeases"       $S luci-rpc getDHCPLeases '{}'
expect allowed "luci-rpc getHostHints"        $S luci-rpc getHostHints '{}'
expect allowed "iwinfo assoclist"             $S iwinfo assoclist '{"device":"phy0-ap0"}'
expect allowed "file exec the wifi helper"    $S file exec '{"command":"/usr/libexec/luci-app-clients-wifi"}'
expect allowed "uci get network"              $S uci get '{"config":"network"}'
expect allowed "uci get dhcp"                 $S uci get '{"config":"dhcp"}'
expect allowed "uci get firewall"             $S uci get '{"config":"firewall"}'

echo "== viewer: helper must refuse arguments"
expect refused "helper with an argument"      $S file exec '{"command":"/usr/libexec/luci-app-clients-wifi","params":["x"]}'

echo "== viewer: must be denied (these would expose Wi-Fi passwords or change the router)"
expect denied "luci-rpc getWirelessDevices"   $S luci-rpc getWirelessDevices '{}'
expect denied "uci get wireless"              $S uci get '{"config":"wireless"}'
expect denied "iwinfo scan"                   $S iwinfo scan '{"device":"phy0-ap0"}'
expect denied "file exec /bin/ls"             $S file exec '{"command":"/bin/ls"}'
expect denied "file exec /bin/cat wireless"   $S file exec '{"command":"/bin/cat","params":["/etc/config/wireless"]}'
expect denied "file read /etc/config/wireless" $S file read '{"path":"/etc/config/wireless"}'
expect denied "file read /etc/passwd"         $S file read '{"path":"/etc/passwd"}'
expect denied "uci get system"                $S uci get '{"config":"system"}'
expect denied "uci get rpcd"                  $S uci get '{"config":"rpcd"}'
expect denied "uci set network"               $S uci set '{"config":"network","section":"lan","values":{"ipaddr":"10.9.9.9"}}'
expect denied "uci commit network"            $S uci commit '{"config":"network"}'
expect denied "luci-rpc getBoardJSON"         $S luci-rpc getBoardJSON '{}'
expect denied "network.interface dump"        $S network.interface dump '{}'
expect denied "rc list"                       $S rc list '{}'

echo "== not logged in: must be denied"
expect denied "luci-rpc getDHCPLeases"        $A luci-rpc getDHCPLeases '{}'
expect denied "file exec the wifi helper"     $A file exec '{"command":"/usr/libexec/luci-app-clients-wifi"}'

echo "== the permission file names no object that carries Wi-Fi passwords"
if docker exec "$NAME" grep -q -E 'network\.wireless|getWirelessDevices|hostapd|"wireless"' /usr/share/rpcd/acl.d/luci-app-clients.json; then
	echo "FAIL  permission file mentions a Wi-Fi source with passwords"; FAILS=$((FAILS+1))
else
	echo "ok    permission file is free of network.wireless, getWirelessDevices, hostapd, uci wireless"
fi

echo
[ "$FAILS" -eq 0 ] && echo "ALL EXPECTATIONS HELD" || echo "$FAILS EXPECTATION(S) FAILED"
[ "$FAILS" -eq 0 ]
