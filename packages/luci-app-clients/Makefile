include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-clients
PKG_VERSION:=0.0.3
PKG_RELEASE:=1

PKG_LICENSE:=Apache-2.0

include $(INCLUDE_DIR)/package.mk

define Package/luci-app-clients
  SECTION:=luci
  CATEGORY:=LuCI
  SUBMENU:=3. Applications
  TITLE:=LuCI page listing DHCP clients with segment, MAC type and tags
  EXTRA_DEPENDS:=luci-base (>=0), luci-lib-tabulator (>=6.7)
  PKGARCH:=all
endef

define Package/luci-app-clients/description
  Status > Clients: devices seen by DHCP, Wi-Fi association and the neighbour list,
  joined with network segment, VLAN, firewall zone, DNS profile, MAC type (locally
  administered or not), reservation state and tags. Sort, filter, group, export. Read only.
endef

define Build/Compile
endef

define Package/luci-app-clients/install
	$(INSTALL_DIR) $(1)/usr/libexec
	$(INSTALL_BIN) ./files/usr/libexec/luci-app-clients-wifi $(1)/usr/libexec/luci-app-clients-wifi
	$(INSTALL_DIR) $(1)/usr/share/luci/menu.d
	$(INSTALL_DATA) ./files/usr/share/luci/menu.d/luci-app-clients.json \
		$(1)/usr/share/luci/menu.d/luci-app-clients.json

	$(INSTALL_DIR) $(1)/usr/share/rpcd/acl.d
	$(INSTALL_DATA) ./files/usr/share/rpcd/acl.d/luci-app-clients.json \
		$(1)/usr/share/rpcd/acl.d/luci-app-clients.json

	$(INSTALL_DIR) $(1)/www/luci-static/resources/view
	$(INSTALL_DATA) ./files/www/luci-static/resources/view/clients.js \
		$(1)/www/luci-static/resources/view/clients.js

	$(INSTALL_DIR) $(1)/www/luci-static/resources/clients
	$(INSTALL_DATA) ./files/www/luci-static/resources/clients/core.js \
		$(1)/www/luci-static/resources/clients/core.js
	$(INSTALL_DATA) ./files/www/luci-static/resources/clients/clients.css \
		$(1)/www/luci-static/resources/clients/clients.css

endef

define Package/luci-app-clients/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] && exit 0
# rpcd re-reads its permission files, so the menu entry appears right away.
# Already open logins get the new permission at their next login.
rm -f /tmp/luci-indexcache*
killall -HUP rpcd 2>/dev/null
exit 0
endef

$(eval $(call BuildPackage,luci-app-clients))
