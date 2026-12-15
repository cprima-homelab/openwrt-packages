include $(TOPDIR)/rules.mk

PKG_NAME:=luci-lib-tabulator
# Version of the vendored Tabulator (see VENDOR.md).
PKG_VERSION:=6.7.1
PKG_RELEASE:=1

PKG_LICENSE:=MIT
PKG_LICENSE_FILES:=LICENSE

include $(INCLUDE_DIR)/package.mk

define Package/luci-lib-tabulator
  SECTION:=luci
  CATEGORY:=LuCI
  SUBMENU:=6. Libraries
  TITLE:=Tabulator data table library for LuCI pages
  EXTRA_DEPENDS:=luci-base (>=0)
  PKGARCH:=all
endef

define Package/luci-lib-tabulator/description
  Unmodified copy of the Tabulator JavaScript and CSS files (MIT licence), served
  from /luci-static/resources/vendor/tabulator/. For LuCI pages that need a
  sortable, filterable table. Contains no page of its own.
endef

define Build/Compile
endef

define Package/luci-lib-tabulator/install
	$(INSTALL_DIR) $(1)/www/luci-static/resources/vendor/tabulator
	$(INSTALL_DATA) ./files/www/luci-static/resources/vendor/tabulator/tabulator.min.js \
		$(1)/www/luci-static/resources/vendor/tabulator/tabulator.min.js
	$(INSTALL_DATA) ./files/www/luci-static/resources/vendor/tabulator/tabulator.min.css \
		$(1)/www/luci-static/resources/vendor/tabulator/tabulator.min.css

	$(INSTALL_DIR) $(1)/usr/share/licenses/luci-lib-tabulator
	$(INSTALL_DATA) ./LICENSE $(1)/usr/share/licenses/luci-lib-tabulator/LICENSE
endef

define Package/luci-lib-tabulator/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] && exit 0
rm -f /tmp/luci-indexcache*
exit 0
endef

$(eval $(call BuildPackage,luci-lib-tabulator))
