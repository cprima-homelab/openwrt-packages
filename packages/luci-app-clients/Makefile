include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-clients
PKG_VERSION:=0.0.1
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
  Status > Clients: active DHCP leases from all name service instances, joined with
  network segment, VLAN, firewall zone, DNS profile, MAC type (locally administered
  or not), reservation state and tags. Sort, filter, group, export. Read only.
endef

# Tags live in /etc/config/clients (written by Salt); keep it on upgrade.
define Package/luci-app-clients/conffiles
/etc/config/clients
endef

define Build/Compile
endef

define Package/luci-app-clients/install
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

	$(INSTALL_DIR) $(1)/etc/config
	$(INSTALL_CONF) ./files/etc/config/clients $(1)/etc/config/clients
endef

define Package/luci-app-clients/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] && exit 0
# No rpcd reload here: Salt installs through rpcd and would lose the answer.
# New permissions apply at the next login.
rm -f /tmp/luci-indexcache*
exit 0
endef

$(eval $(call BuildPackage,luci-app-clients))
