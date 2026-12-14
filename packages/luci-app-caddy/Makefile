include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-caddy
PKG_VERSION:=0.1.0
PKG_RELEASE:=3

PKG_LICENSE:=Apache-2.0

include $(INCLUDE_DIR)/package.mk

define Package/luci-app-caddy
  SECTION:=luci
  CATEGORY:=LuCI
  SUBMENU:=3. Applications
  TITLE:=LuCI page showing the Caddy web server
  # Needed on the device, not to build: caddy is a download-only package.
  EXTRA_DEPENDS:=luci-base (>=0), caddy (>=2.10)
  PKGARCH:=all
endef

define Package/luci-app-caddy/description
  State, settings check, reload, restart, settings file (read-only) and latest
  log lines of the Caddy web server.
endef

define Build/Compile
endef

define Package/luci-app-caddy/install
	$(INSTALL_DIR) $(1)/usr/share/luci/menu.d
	$(INSTALL_DATA) ./files/usr/share/luci/menu.d/luci-app-caddy.json \
		$(1)/usr/share/luci/menu.d/luci-app-caddy.json

	$(INSTALL_DIR) $(1)/usr/share/rpcd/acl.d
	$(INSTALL_DATA) ./files/usr/share/rpcd/acl.d/luci-app-caddy.json \
		$(1)/usr/share/rpcd/acl.d/luci-app-caddy.json

	$(INSTALL_DIR) $(1)/usr/libexec
	$(INSTALL_BIN) ./files/usr/libexec/luci-app-caddy $(1)/usr/libexec/luci-app-caddy

	$(INSTALL_DIR) $(1)/www/luci-static/resources/view
	$(INSTALL_DATA) ./files/www/luci-static/resources/view/caddy.js \
		$(1)/www/luci-static/resources/view/caddy.js
endef

define Package/luci-app-caddy/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] && exit 0
# No rpcd reload here: Salt installs through rpcd and would lose the answer.
# New permissions apply at the next login.
rm -f /tmp/luci-indexcache*
exit 0
endef

$(eval $(call BuildPackage,luci-app-caddy))
