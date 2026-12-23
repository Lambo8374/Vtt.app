#!/usr/bin/env python3
"""Démarre l'image dans une machine virtuelle et attend le bureau.

    python3 os/tests/essai_demarrage.py image.iso --uefi     (Secure Boot actif)
    python3 os/tests/essai_demarrage.py image.iso --bios

Le succès se lit à l'écran : c'est le fond d'écran de Socle qu'on cherche, donc
toute la chaîne est couverte, du chargeur de démarrage à la session graphique.
"""
import argparse
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

# Points du fond d'écran (2560x1440) à l'écart de la fenêtre d'accueil, au centre,
# des notifications, en bas à droite, et de la barre des tâches.
REPERES = {(300, 60): (18, 42, 55), (980, 1216): (247, 241, 225), (1650, 1207): (240, 163, 92)}


class Ecran:
    """Contrôle de QEMU : captures, clavier, souris."""

    def __init__(self, chemin):
        self.s = socket.socket(socket.AF_UNIX)
        for _ in range(100):
            try:
                self.s.connect(chemin)
                break
            except OSError:
                time.sleep(0.1)
        self.f = self.s.makefile("rw")
        self.f.readline()
        self.commande("qmp_capabilities")

    def commande(self, nom, **args):
        self.f.write(json.dumps({"execute": nom, "arguments": args}) + "\n")
        self.f.flush()
        while True:
            r = json.loads(self.f.readline())
            if "error" in r:
                raise RuntimeError(r["error"]["desc"])
            if "return" in r:
                return r["return"]

    def capture(self, fichier, genre="ppm"):
        self.commande("screendump", filename=str(fichier), format=genre)


def pixels(ppm):
    entete, reste = ppm.split(b"\n", 1)
    while reste.startswith(b"#"):
        reste = reste.split(b"\n", 1)[1]
    taille, _, donnees = reste.split(b"\n", 2)
    l, h = map(int, taille.split())
    return l, h, donnees


def est_le_bureau(ppm):
    l, h, d = pixels(ppm)
    echelle = max(l / 2560, h / 1440)      # l'image remplit l'écran, rognée au centre
    for (x, y), attendu in REPERES.items():
        px = round(x * echelle - (2560 * echelle - l) / 2)
        py = round(y * echelle - (1440 * echelle - h) / 2)
        if not (0 <= px < l and 0 <= py < h):
            continue
        i = 3 * (py * l + px)
        if any(abs(a - b) > 14 for a, b in zip(d[i:i + 3], attendu)):
            return False
    return True


def qemu(iso, uefi, dossier, disque=None):
    cmd = ["qemu-system-x86_64", "-machine", f"q35,smm={'on' if uefi else 'off'}", "-m", "4096", "-smp", "4",
           "-display", "none", "-device", "virtio-vga,xres=1280,yres=800",
           "-usb", "-device", "usb-tablet", "-nic", "user,model=virtio-net-pci",
           "-qmp", f"unix:{dossier}/qmp,server=on,wait=off", "-serial", f"file:{dossier}/serie.log"]
    cmd += ["-enable-kvm", "-cpu", "host"] if os.access("/dev/kvm", os.W_OK) else \
        ["-accel", "tcg,thread=multi", "-cpu", "Westmere"]   # « max » fait planter QEMU 8.2
    if iso:
        cmd += ["-drive", f"file={iso},format=raw,if=none,id=cle,readonly=on",
                "-device", "usb-ehci", "-device", "usb-storage,drive=cle,bootindex=1"]
    if disque:
        cmd += ["-drive", f"file={disque},if=virtio"]
    if uefi:
        variables = Path(dossier, "vars.fd")
        if not variables.exists():
            shutil.copy("/usr/share/OVMF/OVMF_VARS_4M.ms.fd", variables)
        cmd += ["-global", "driver=cfi.pflash01,property=secure,value=on",
                "-drive", "if=pflash,format=raw,unit=0,readonly=on,file=/usr/share/OVMF/OVMF_CODE_4M.ms.fd",
                "-drive", f"if=pflash,format=raw,unit=1,file={variables}"]
    return cmd


def principal():
    p = argparse.ArgumentParser()
    p.add_argument("iso")
    g = p.add_mutually_exclusive_group(required=True)
    g.add_argument("--uefi", action="store_true")
    g.add_argument("--bios", action="store_true")
    p.add_argument("--delai", type=int, default=600, help="secondes (600 par défaut)")
    p.add_argument("--capture", help="où garder la dernière image de l'écran (.png)")
    a = p.parse_args()
    with tempfile.TemporaryDirectory() as t:
        vm = subprocess.Popen(qemu(a.iso, a.uefi, t))
        try:
            ecran = Ecran(f"{t}/qmp")
            debut = time.time()
            while time.time() - debut < a.delai:
                time.sleep(5)
                ecran.capture(f"{t}/e.ppm")
                if est_le_bureau(Path(t, "e.ppm").read_bytes()):
                    print(f"Bureau atteint en {time.time() - debut:.0f} s")
                    time.sleep(20)       # le temps que la fenêtre d'accueil s'ouvre
                    return 0
            print("Le bureau n'est pas apparu à temps", file=sys.stderr)
            return 1
        finally:
            if a.capture:
                ecran.capture(a.capture, "png")
            vm.terminate()
            vm.wait()


if __name__ == "__main__":
    sys.exit(principal())
