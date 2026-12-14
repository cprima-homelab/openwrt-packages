include $(TOPDIR)/rules.mk

PKG_NAME:=lxc-auto-procd
PKG_VERSION:=7.0.0
PKG_RELEASE:=1

# The files are lxc-auto from openwrt/packages (utils/lxc), changed to
# supervise containers. upstream.patch holds the difference.
PKG_LICENSE:=LGPL-2.1-or-later

include $(INCLUDE_DIR)/package.mk

define Package/lxc-auto-procd
  SECTION:=utils
  CATEGORY:=Utilities
  TITLE:=Start and supervise LXC containers (replaces lxc-auto)
  # Needed on the device, not to build.
  # "!lxc-auto": apk refuses both at once (CONFLICTS does not reach apk).
  EXTRA_DEPENDS:=lxc-start (>=7), lxc-stop (>=7), lxc-info (>=7), !lxc-auto (>=0)
  PKGARCH:=all
endef

define Package/lxc-auto-procd/description
  lxc-auto with the same settings file, plus "option respawn" per container to
  keep it running.
endef

define Package/lxc-auto-procd/conffiles
/etc/config/lxc-auto
endef

define Build/Compile
endef

define Package/lxc-auto-procd/install
	$(INSTALL_DIR) $(1)/etc/init.d
	$(INSTALL_BIN) ./files/lxc-auto.init $(1)/etc/init.d/lxc-auto
	$(INSTALL_DIR) $(1)/etc/config
	$(INSTALL_CONF) ./files/lxc-auto.config $(1)/etc/config/lxc-auto
	$(INSTALL_DIR) $(1)/usr/libexec
	$(INSTALL_BIN) ./files/lxc-auto-supervise $(1)/usr/libexec/lxc-auto-supervise
endef

$(eval $(call BuildPackage,lxc-auto-procd))
