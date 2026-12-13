include $(TOPDIR)/rules.mk

PKG_NAME:=cprima-homelab-keyring
PKG_VERSION:=1
PKG_RELEASE:=1

# Public keys only. files/ holds copies of the two .pem files in the repository
# root: the key that signs the feed, and a spare that devices trust already.

include $(INCLUDE_DIR)/package.mk

define Package/cprima-homelab-keyring
  SECTION:=base
  CATEGORY:=Base system
  TITLE:=Public keys of the cprima-homelab package feed
  PKGARCH:=all
endef

define Package/cprima-homelab-keyring/description
  Installs the public keys (main and spare) that the cprima-homelab feed is
  signed with, so that a later key change reaches devices as an update.
endef

define Build/Compile
endef

define Package/cprima-homelab-keyring/install
	$(INSTALL_DIR) $(1)/etc/apk/keys
	$(INSTALL_DATA) ./files/cprima-homelab-openwrt-packages.pem $(1)/etc/apk/keys/
	$(INSTALL_DATA) ./files/cprima-homelab-openwrt-packages-spare.pem $(1)/etc/apk/keys/
endef

$(eval $(call BuildPackage,cprima-homelab-keyring))
