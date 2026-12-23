#!/bin/bash
# Lance l'image dans une machine virtuelle, sans toucher au PC.
#
#   ./essayer.sh                démarrage UEFI avec Secure Boot
#   ./essayer.sh --bios         démarrage comme sur un PC ancien
#   ./essayer.sh --disque       démarre sur le disque virtuel, après installation
#
# Outils : apt install qemu-system-x86 qemu-system-gui ovmf
set -euo pipefail
ICI=$(cd "$(dirname "$0")" && pwd)
DISQUE=${DISQUE:-$ICI/sortie/disque-essai.qcow2}
MODE=uefi SUPPORT=iso
for a in "$@"; do
  case $a in
    --bios) MODE=bios ;;
    --disque) SUPPORT=disque ;;
    *) echo "Option inconnue : $a" >&2; exit 1 ;;
  esac
done
ISO=$(find "$ICI/sortie" -maxdepth 1 -name '*.iso' 2>/dev/null | head -1)
[ -n "$ISO" ] || { echo "Aucune image dans sortie/ : lance d'abord construire.sh" >&2; exit 1; }
[ -e "$DISQUE" ] || qemu-img create -q -f qcow2 "$DISQUE" 40G

# shellcheck disable=SC2054  # les virgules sont la syntaxe de QEMU
args=(-machine q35,smm=on -m 4096 -smp 4 -vga virtio -usb -device usb-tablet
      -drive "file=$DISQUE,if=virtio" -nic user,model=virtio-net-pci)
if [ -w /dev/kvm ]; then
  args+=(-enable-kvm -cpu host)
else
  echo "Pas d'accélération matérielle : ce sera très lent." >&2
fi
if [ "$MODE" = uefi ]; then
  variables=$ICI/sortie/uefi-variables.fd
  [ -e "$variables" ] || cp /usr/share/OVMF/OVMF_VARS_4M.ms.fd "$variables"
  # shellcheck disable=SC2054
  args+=(-global driver=cfi.pflash01,property=secure,value=on
         -drive "if=pflash,format=raw,unit=0,readonly=on,file=/usr/share/OVMF/OVMF_CODE_4M.ms.fd"
         -drive "if=pflash,format=raw,unit=1,file=$variables")
fi
[ "$SUPPORT" = iso ] && args+=(-cdrom "$ISO" -boot d)
exec qemu-system-x86_64 "${args[@]}"
