#!/bin/bash
# Fabrique l'image ISO de Socle.
#
#   sudo ./construire.sh                 image complète dans sortie/
#   sudo ./construire.sh --garder        ne repart pas de zéro (mise au point)
#
#   sudo COMPRESSION=3 ./construire.sh   rapide mais plus gros, pour les essais
#
# Derrière un proxy d'entreprise qui rechiffre le HTTPS, indiquer son certificat :
#   sudo CERTIFICAT_PROXY=/chemin/ca.crt ./construire.sh
#
# Fonctionne sur Debian et Ubuntu. Compter 12 Go libres et une bonne connexion.
set -euo pipefail

ICI=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=socle.conf
. "$ICI/socle.conf"
TRAVAIL=${TRAVAIL:-/var/tmp/socle-construction}
SORTIE=${SORTIE:-$ICI/sortie}
RACINE=$TRAVAIL/racine
DISQUE=$TRAVAIL/disque
GARDER=
[ "${1:-}" = "--garder" ] && GARDER=1

etape() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
mourir() { echo "Erreur : $*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || mourir "lance ce script avec sudo"
manquants=()
for outil in mmdebstrap:mmdebstrap xorriso:xorriso mksquashfs:squashfs-tools \
             mcopy:mtools mkfs.vfat:dosfstools dpkg-deb:dpkg; do
  command -v "${outil%%:*}" >/dev/null || manquants+=("${outil##*:}")
done
[ -e /usr/share/keyrings/debian-archive-keyring.gpg ] || manquants+=(debian-archive-keyring)
[ ${#manquants[@]} = 0 ] || mourir "il manque des outils : apt install ${manquants[*]}"

# Les montages vivent dans un espace à part : ils disparaissent avec le script,
# même s'il est interrompu. Sans ça, effacer plus tard le dossier de travail
# pourrait atteindre le vrai /dev de la machine.
if [ -z "${SOCLE_ISOLE:-}" ]; then
  SOCLE_ISOLE=1 exec unshare --mount --propagation private -- "$ICI/construire.sh" "$@"
fi

dans() { chroot "${RACINE:?}" /usr/bin/env -i HOME=/root PATH=/usr/sbin:/usr/bin:/sbin:/bin \
           LC_ALL=C.UTF-8 DEBIAN_FRONTEND=noninteractive \
           ${http_proxy:+http_proxy="$http_proxy"} ${https_proxy:+https_proxy="$https_proxy"} "$@"; }

# ---------------------------------------------------------------------------
fabriquer_paquet() {
  local p=$TRAVAIL/paquet
  rm -rf "${TRAVAIL:?}/paquet"
  mkdir -p "$p/DEBIAN" "$p/usr/share/socle"
  cp -a "$ICI/systeme/." "$p/"
  cp -a "$ICI/modules" "$p/usr/share/socle/modules"

  # VERSION_CODENAME reste celui de Debian : des outils tiers s'en servent pour
  # choisir le bon dépôt.
  cat > "$p/usr/lib/os-release" <<FIN
PRETTY_NAME="$NOM $VERSION"
NAME="$NOM"
VERSION_ID="$VERSION"
VERSION="$VERSION"
VERSION_CODENAME=$SUITE
ID=socle
ID_LIKE=debian
HOME_URL="$SITE"
LOGO=socle
FIN
  cat > "$p/DEBIAN/control" <<FIN
Package: socle-systeme
Version: $VERSION
Architecture: all
Maintainer: Projet Socle <socle@localhost>
Depends: python3 (>= 3.11), git
Recommends: python3-pyqt6
Section: admin
Priority: optional
Description: gestionnaire de modules et identité du système $NOM
FIN
  # base-files possède aussi ce fichier : sans détournement, sa prochaine mise à
  # jour rétablirait l'identité de Debian.
  cat > "$p/DEBIAN/preinst" <<'FIN'
#!/bin/sh
set -e
f=/usr/lib/os-release
[ -e $f.debian ] || cp -p $f $f.debian
dpkg-divert --package socle-systeme --add --no-rename --divert $f.debian $f
FIN
  cat > "$p/DEBIAN/postrm" <<'FIN'
#!/bin/sh
set -e
f=/usr/lib/os-release
if [ "$1" = remove ]; then
  dpkg-divert --package socle-systeme --remove --no-rename --divert $f.debian $f
  mv $f.debian $f
fi
FIN
  chmod 755 "$p/DEBIAN/preinst" "$p/DEBIAN/postrm"
  (cd "$p" && find etc -type f -printf '/%p\n') > "$p/DEBIAN/conffiles"
  dpkg-deb --root-owner-group --build "$p" "$TRAVAIL/socle-systeme.deb" >/dev/null
}

amorcer() {
  etape "Base Debian $SUITE"
  rm -rf "${TRAVAIL:?}/racine"
  cat > "$TRAVAIL/debian.sources" <<FIN
Types: deb
URIs: $MIROIR
Suites: $SUITE $SUITE-updates
Components: main contrib non-free non-free-firmware
Signed-By: /usr/share/keyrings/debian-archive-keyring.gpg

Types: deb
URIs: $MIROIR_SECURITE
Suites: $SUITE-security
Components: main contrib non-free non-free-firmware
Signed-By: /usr/share/keyrings/debian-archive-keyring.gpg
FIN
  mmdebstrap --mode=root --variant=minbase --architectures=amd64 \
    --include=ca-certificates,python3,git,locales,tzdata,debian-archive-keyring \
    "$SUITE" "$RACINE" "$TRAVAIL/debian.sources"
}

monter() {
  mount --bind /dev "$RACINE/dev"
  mount --bind /dev/pts "$RACINE/dev/pts"
  mount -t proc proc "$RACINE/proc"
  mount -t sysfs sys "$RACINE/sys"
  mount -t tmpfs tmpfs "$RACINE/run"
  # Aucun service ne doit démarrer pendant la fabrication.
  printf '#!/bin/sh\nexit 101\n' > "$RACINE/usr/sbin/policy-rc.d"
  chmod +x "$RACINE/usr/sbin/policy-rc.d"
  rm -f "${RACINE:?}/etc/resolv.conf"
  cp -L /etc/resolv.conf "$RACINE/etc/resolv.conf"
  # Paquets gardés d'une construction à l'autre, hors de l'image.
  mkdir -p "$TRAVAIL/cache/partial"
  mount --bind "$TRAVAIL/cache" "$RACINE/var/cache/apt/archives"
  # En cas de coupure on recommence : inutile d'attendre le disque à chaque fichier.
  echo force-unsafe-io > "$RACINE/etc/dpkg/dpkg.cfg.d/construction"
  if [ -n "${CERTIFICAT_PROXY:-}" ]; then
    cp "$CERTIFICAT_PROXY" "$RACINE/opt/proxy.crt"
    echo 'Acquire::https::CAInfo "/opt/proxy.crt";' > "$RACINE/etc/apt/apt.conf.d/00construction"
  fi
}

demonter() { umount "$RACINE/var/cache/apt/archives" "$RACINE/run" "$RACINE/sys" "$RACINE/proc" "$RACINE/dev/pts" "$RACINE/dev"; }

assembler() {
  etape "Système et modules : $MODULES"
  cp "$TRAVAIL/socle-systeme.deb" "$RACINE/opt/"
  dans dpkg -i /opt/socle-systeme.deb
  rm "${RACINE:?}/opt/socle-systeme.deb"

  printf 'fr_FR.UTF-8 UTF-8\nen_US.UTF-8 UTF-8\n%s UTF-8\n' "$LANGUE" | sort -u > "$RACINE/etc/locale.gen"
  dans locale-gen
  echo "LANG=$LANGUE" > "$RACINE/etc/default/locale"
  ln -sf "/usr/share/zoneinfo/$FUSEAU" "$RACINE/etc/localtime"
  echo socle > "$RACINE/etc/hostname"
  printf '127.0.0.1\tlocalhost\n127.0.1.1\tsocle\n::1\tlocalhost ip6-localhost ip6-loopback\n' > "$RACINE/etc/hosts"

  dans apt-get -q update
  # Avec --garder, les modules déjà en place suivent leurs modifications.
  [ -z "$GARDER" ] || dans socle maj --modules-seulement --construction --oui
  # shellcheck disable=SC2086  # la liste de modules doit être découpée
  dans socle ajouter --construction --oui $MODULES
}

nettoyer() {
  etape "Nettoyage"
  find "${RACINE:?}/var/lib/apt/lists" "${RACINE:?}/var/log" "${RACINE:?}/var/cache/man" -type f -delete
  rm -f "${RACINE:?}/usr/sbin/policy-rc.d" "${RACINE:?}/etc/resolv.conf" \
    "${RACINE:?}/etc/dpkg/dpkg.cfg.d/construction" "${RACINE:?}/var/cache/apt/pkgcache.bin" \
    "${RACINE:?}/var/cache/apt/srcpkgcache.bin" "${RACINE:?}/opt/proxy.crt" "${RACINE:?}/etc/apt/apt.conf.d/00construction"
  # Propres à chaque machine : recréés au premier démarrage. Les laisser
  # donnerait la même identité à tous les PC installés.
  : > "$RACINE/etc/machine-id"
  rm -f "${RACINE:?}/var/lib/dbus/machine-id" "${RACINE:?}/var/lib/systemd/random-seed"
}

preparer_demarrage() {
  etape "Démarrage BIOS, UEFI et Secure Boot"
  local grub=$RACINE/usr/lib/grub efi=$DISQUE/EFI/boot repere noyau
  rm -rf "${TRAVAIL:?}/disque"
  mkdir -p "$DISQUE"/{live,boot/grub/fonts,EFI/debian,.disk} "$efi"
  # Le plus récent, si « noyau-recent » a été ajouté à la liste des modules.
  noyau=$(find "$RACINE/boot" -name 'vmlinuz-*' -printf '%f\n' | sort -V | tail -1)
  cp "$RACINE/boot/$noyau" "$DISQUE/live/vmlinuz"
  cp "$RACINE/boot/initrd.img-${noyau#vmlinuz-}" "$DISQUE/live/initrd.img"
  sed -e "s|@NOM@|$NOM|g; s|@VERSION@|$VERSION|g; s|@LANGUE@|$LANGUE|g" \
      -e "s|@CLAVIER@|$CLAVIER|g; s|@FUSEAU@|$FUSEAU|g" \
      "$ICI/demarrage/grub.cfg" > "$DISQUE/boot/grub/grub.cfg"
  cp "$RACINE/usr/share/grub/unicode.pf2" "$DISQUE/boot/grub/fonts/"
  echo "$NOM $VERSION" > "$DISQUE/.disk/info"
  # Repère unique : GRUB doit retrouver cette clé-ci, pas une autre branchée.
  repere=socle-$(date +%Y%m%d%H%M%S)
  touch "$DISQUE/.disk/$repere"

  # BIOS (PC d'avant 2012 environ)
  cp -r "$grub/i386-pc" "$DISQUE/boot/grub/"
  dans grub-mkimage -O i386-pc-eltorito -p /boot/grub -o /opt/bios.img \
    biosdisk iso9660 part_msdos part_gpt search normal configfile linux all_video
  mv "$RACINE/opt/bios.img" "$DISQUE/boot/grub/bios.img"

  # UEFI : chaîne signée, donc rien à désactiver sur le PC.
  cp -r "$grub/x86_64-efi" "$DISQUE/boot/grub/"
  cp "$RACINE/usr/lib/shim/shimx64.efi.signed" "$efi/bootx64.efi"
  cp "$RACINE/usr/lib/shim/mmx64.efi.signed" "$efi/mmx64.efi"
  cp "$grub/x86_64-efi-signed/gcdx64.efi.signed" "$efi/grubx64.efi"
  cat > "$DISQUE/EFI/debian/grub.cfg" <<FIN
search --set=root --file /.disk/$repere
set prefix=(\$root)/boot/grub
source \$prefix/grub.cfg
FIN
  local image=$TRAVAIL/efi.img
  rm -f "${TRAVAIL:?}/efi.img"
  truncate -s 16M "$image"
  mkfs.vfat -n SOCLE_EFI "$image" >/dev/null
  mcopy -s -i "$image" "$DISQUE/EFI" ::/
}

graver() {
  etape "Compression du système (l'étape la plus longue)"
  mksquashfs "$RACINE" "$DISQUE/live/filesystem.squashfs" -comp zstd -Xcompression-level "${COMPRESSION:-19}" \
    -b 1M -noappend -no-progress -wildcards -e 'proc/*' 'sys/*' 'dev/*' 'run/*' 'tmp/*' 'var/tmp/*'
  du -sx --block-size=1 "$RACINE" | cut -f1 > "$DISQUE/live/filesystem.size"
  # bios.img est exclu : xorriso y inscrit sa position après coup.
  (cd "$DISQUE" && find . -type f ! -name md5sum.txt ! -name bios.img -print0 \
    | sort -z | xargs -0 md5sum > "$TRAVAIL/md5sum.txt" && mv "$TRAVAIL/md5sum.txt" md5sum.txt)

  etape "Image ISO"
  mkdir -p "$SORTIE"
  local nom
  nom=$(echo "$NOM-$VERSION-amd64.iso" | tr 'A-Z ' 'a-z-')
  # Une seule image pour tout : gravée sur DVD, copiée sur clé USB, en BIOS ou UEFI.
  xorriso -as mkisofs -quiet -iso-level 3 -R -J -joliet-long -V "SOCLE" \
    --grub2-mbr "$RACINE/usr/lib/grub/i386-pc/boot_hybrid.img" \
    -partition_offset 16 --mbr-force-bootable \
    -append_partition 2 0xef "$TRAVAIL/efi.img" -appended_part_as_gpt \
    -iso_mbr_part_type a2a0d0ebe5b9334487c068b6b72699c7 \
    -c boot/boot.cat \
    -b boot/grub/bios.img -no-emul-boot -boot-load-size 4 -boot-info-table --grub2-boot-info \
    -eltorito-alt-boot -e '--interval:appended_partition_2:all::' -no-emul-boot \
    -o "$SORTIE/$nom" "$DISQUE"
  (cd "$SORTIE" && sha256sum "$nom" > "$nom.sha256")
  echo "Prêt : $SORTIE/$nom ($(du -h "$SORTIE/$nom" | cut -f1))"
}

# ---------------------------------------------------------------------------
# Tout dans une fonction : bash lit ce fichier au fil de l'eau, le modifier pendant
# une construction ferait sinon exécuter n'importe quoi.
principal() {
  mkdir -p "$TRAVAIL"
  etape "Tests du moteur"
  python3 -B -m unittest discover -s "$ICI/tests"
  fabriquer_paquet
  if [ -z "$GARDER" ] || [ ! -d "$RACINE/usr" ]; then amorcer; fi
  monter
  assembler
  preparer_demarrage
  nettoyer
  demonter
  graver
}
principal
exit
