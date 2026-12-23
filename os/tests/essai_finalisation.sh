#!/bin/bash
# Rejoue la dernière étape de l'installation sur une copie du système construit :
# le PC ne doit garder ni l'installateur, ni le mode « clé USB ». L'essai de
# démarrage ne voit pas cette étape, et si elle échoue, l'installation échoue.
#
#   sudo ./construire.sh && sudo ./tests/essai_finalisation.sh
set -euo pipefail

TRAVAIL=${TRAVAIL:-/var/tmp/socle-construction}
[ -n "${ISOLE:-}" ] || exec env ISOLE=1 TRAVAIL="$TRAVAIL" unshare --mount "$0"

copie=$(mktemp -d -p "$TRAVAIL")
vue=$copie/vue
trap 'umount -R "$vue" 2>/dev/null || true; rm -rf --one-file-system "${copie:?}"' EXIT
mkdir "$copie"/{haut,travail,vue}
# La copie ne retient que les différences : le système construit reste intact.
mount -t overlay overlay \
  -o "lowerdir=$TRAVAIL/racine,upperdir=$copie/haut,workdir=$copie/travail" "$vue"
mount --bind /dev "$vue/dev"
mount -t proc proc "$vue/proc"
mount -t sysfs sys "$vue/sys"
mount -t tmpfs tmpfs "$vue/run"

dans() { chroot "$vue" /usr/bin/env -i PATH=/usr/sbin:/usr/bin LC_ALL=C.UTF-8 "$@"; }
echec() { echo "Échec : $1" >&2; exit 1; }

dans socle retirer --construction --oui installateur > "$copie/journal" 2>&1 \
  || { tail -20 "$copie/journal"; echec "l'installateur ne se retire pas"; }

# shellcheck disable=SC2016  # ${...} est lu par dpkg-query
presents=$(dans dpkg-query -W -f '${db:Status-Status} ${Package}\n' | sed -n 's/^installed //p')
for p in calamares live-boot live-config; do
  ! grep -qx "$p" <<< "$presents" || echec "$p est resté"
done
for p in linux-image-amd64 grub-efi-amd64-signed shim-signed plasma-desktop sddm; do
  grep -qx "$p" <<< "$presents" || echec "$p est parti avec l'installateur"
done
for f in /usr/bin/socle-installer /etc/xdg/kscreenlockerrc /etc/live; do
  [ ! -e "$vue$f" ] || echec "$f est resté"
done
echo "L'installateur se retire proprement."
