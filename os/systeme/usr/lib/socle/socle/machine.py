"""Tout ce qui touche réellement au système passe par ici.

Le moteur ne lance jamais une commande lui-même : les tests peuvent ainsi le
faire tourner sur une fausse machine, sans droits administrateur.
"""
from __future__ import annotations

import os
import pwd
import re
import subprocess
from pathlib import Path

from .modele import Erreur

ENV = {"DEBIAN_FRONTEND": "noninteractive", "APT_LISTCHANGES_FRONTEND": "none",
       "NEEDRESTART_MODE": "a"}
POINTS_GARDES = 10
# Une mise à jour automatique peut tenir le verrou d'apt : on patiente.
APT = ["apt-get", "-q", "-y", "-o", "DPkg::Lock::Timeout=300",
       "-o", "Dpkg::Options::=--force-confdef", "-o", "Dpkg::Options::=--force-confold"]


def version_stable(madison: str) -> str | None:
    """Première version hors rétroportages ; apt-cache les liste de la plus haute
    à la plus basse : « nom | version | dépôt suite/composant arch Packages »."""
    for ligne in madison.splitlines():
        champs = [c.strip() for c in ligne.split("|")]
        if len(champs) == 3 and "-backports" not in champs[2] \
                and champs[2].endswith("Packages"):
            return champs[1]
    return None


def points_en_trop(liste: str) -> list[str]:
    """Points créés par Socle au-delà des plus récents. Ceux de l'utilisateur n'en
    sont jamais : « 0  >  2026-12-23_22-19-31  O  Socle : avant ajout de jeux »."""
    noms = re.findall(r"^\s*\d+\s+>?\s*(\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d)\s+O\s+Socle : ", liste, re.M)
    return sorted(noms)[:-POINTS_GARDES]


class Machine:
    def __init__(self, racine: str | Path = "/", construction: bool = False):
        self.racine = Path(racine)
        # Vrai pendant la fabrication de l'image ou l'installation : pas de
        # services qui tournent, pas de réseau garanti, pas d'utilisateurs.
        self.construction = construction

    def chemin(self, absolu: str) -> Path:
        return self.racine / absolu.lstrip("/")

    # --- commandes -------------------------------------------------------
    def executer(self, *cmd: str, env: dict | None = None) -> None:
        try:
            r = subprocess.run(cmd, env={**os.environ, **ENV, **(env or {})},
                               stdin=subprocess.DEVNULL)
        except FileNotFoundError:
            raise Erreur(f"Commande absente : {cmd[0]}") from None
        if r.returncode:
            raise Erreur(f"Échec (code {r.returncode}) : {' '.join(cmd)}")

    def lire(self, *cmd: str) -> str:
        r = subprocess.run(cmd, env={**os.environ, "LC_ALL": "C.UTF-8"}, text=True,
                           capture_output=True, stdin=subprocess.DEVNULL)
        if r.returncode:
            raise Erreur((r.stderr or r.stdout).strip() or f"Échec : {' '.join(cmd)}")
        return r.stdout

    # --- paquets Debian --------------------------------------------------
    def paquets_installes(self, noms) -> set[str]:
        presents = set()
        for nom in noms:
            r = subprocess.run(["dpkg-query", "-W", "-f", "${db:Status-Status}\n", nom],
                               text=True, capture_output=True)
            if "installed" in r.stdout.split():
                presents.add(nom)
        return presents

    def tous_paquets(self) -> set[str]:
        """Tout ce qui est installé, nommé comme le fait apt (« nom » ou « nom:i386 »)."""
        native = self.lire("dpkg", "--print-architecture").strip()
        lignes = self.lire("dpkg-query", "-W", "-f",
                           "${db:Status-Status} ${Package} ${Architecture}\n").splitlines()
        return {nom if arch in (native, "all") else f"{nom}:{arch}"
                for etat, nom, arch in (l.split() for l in lignes) if etat == "installed"}

    def paquets_manuels(self) -> set[str]:
        return set(self.lire("apt-mark", "showmanual").split())

    def installer(self, noms, suite: str | None = None, exclure=()) -> None:
        cible = ["-t", suite] if suite else []
        # « paquet- » dit à apt de se passer de ce paquet recommandé. S'il est
        # déjà là, on le laisse : le tiret le désinstallerait.
        absents = [f"{p}-" for p in exclure if p not in self.paquets_installes([p])]
        self.executer(*APT, *cible, "install", *noms, *absents)

    def versions(self, noms) -> dict[str, str]:
        r = subprocess.run(["dpkg-query", "-W", "-f", "${Package} ${Version}\n", *noms],
                           text=True, capture_output=True)
        return dict(l.split(" ", 1) for l in r.stdout.splitlines() if not l.endswith(" "))

    def revenir_a_stable(self, noms) -> None:
        """Remet la version qu'apt aurait choisie sans les rétroportages : la plus
        haute, corrections de sécurité comprises (« paquet/trixie » les oublierait)."""
        voulus = []
        for n in noms:
            stable = version_stable(self.lire("apt-cache", "madison", n))
            if not stable:
                raise Erreur(f"Aucune version stable de {n} n'est disponible.")
            voulus.append(f"{n}={stable}")
        self.executer(*APT, "install", "--allow-downgrades", *voulus)

    def simuler_retrait(self, noms, orphelins=True) -> list[str]:
        """Paquets qui partiraient. `orphelins` : y compris ceux devenus inutiles."""
        option = ["--autoremove"] if orphelins else []
        sortie = self.lire("apt-get", "-s", "remove", *option, *noms)
        return [l.split()[1] for l in sortie.splitlines() if l.startswith("Remv ")]

    def retirer(self, noms, orphelins=True) -> None:
        options = ["--autoremove"] if orphelins else []
        # apt croit « essentielles » les bibliothèques de base 32 bits. Elles ne
        # le sont jamais pour le système lui-même, qui est en 64 bits.
        if all(":" in n for n in noms):
            options.append("--allow-remove-essential")
        self.executer(*APT, "purge", *options, *noms)

    def actualiser(self) -> None:
        self.executer(*APT, "update")

    def mettre_a_jour(self) -> None:
        self.executer(*APT, "full-upgrade")

    def noyau_actif(self) -> str:
        return os.uname().release

    def architectures(self) -> set[str]:
        return set(self.lire("dpkg", "--print-foreign-architectures").split())

    def ajouter_architecture(self, arch: str) -> None:
        self.executer("dpkg", "--add-architecture", arch)

    def retirer_architecture(self, arch: str) -> None:
        self.executer("dpkg", "--remove-architecture", arch)

    def nom_de_code(self) -> str:
        for ligne in self.chemin("/etc/os-release").read_text().splitlines():
            if ligne.startswith("VERSION_CODENAME="):
                return ligne.split("=", 1)[1].strip('"')
        raise Erreur("Version de Debian introuvable dans /etc/os-release")

    # --- Flatpak ---------------------------------------------------------
    def flatpaks(self) -> set[str]:
        return set(self.lire("flatpak", "list", "--system", "--app",
                             "--columns=application").split())

    def installer_flatpaks(self, noms) -> None:
        self.executer("flatpak", "remote-add", "--system", "--if-not-exists", "flathub",
                      "https://dl.flathub.org/repo/flathub.flatpakrepo")
        self.executer("flatpak", "install", "--system", "--noninteractive", "-y",
                      "flathub", *noms)

    def retirer_flatpaks(self, noms) -> None:
        self.executer("flatpak", "uninstall", "--system", "--noninteractive", "-y", *noms)

    # --- services, utilisateurs, scripts ---------------------------------
    def activer(self, services) -> None:
        self.executer("systemctl", "enable", *([] if self.construction else ["--now"]), *services)

    def desactiver(self, services) -> None:
        self.executer("systemctl", "disable", *([] if self.construction else ["--now"]), *services)

    def humains(self) -> list[str]:
        return [u.pw_name for u in pwd.getpwall() if 1000 <= u.pw_uid < 60000]

    def membres(self, groupe: str) -> set[str]:
        for ligne in self.chemin("/etc/group").read_text().splitlines():
            champs = ligne.split(":")
            if champs[0] == groupe:
                return set(filter(None, champs[3].split(",")))
        return set()

    def ajouter_au_groupe(self, utilisateur: str, groupe: str) -> None:
        self.executer("usermod", "-aG", groupe, utilisateur)

    def retirer_du_groupe(self, utilisateur: str, groupe: str) -> None:
        self.executer("gpasswd", "-d", utilisateur, groupe)

    def script(self, chemin: Path, module: str) -> None:
        self.executer("/bin/sh", "-e", str(chemin), env={
            "SOCLE_MODULE": module,
            "SOCLE_DOSSIER": str(chemin.parent),
            "SOCLE_CONSTRUCTION": "1" if self.construction else "",
        })

    # --- points de restauration -------------------------------------------
    def point_de_restauration(self, raison: str) -> bool:
        """Instantané Btrfs avant modification. Quasi gratuit, donc systématique.

        Sur un autre système de fichiers, une copie complète prendrait des
        minutes à chaque ajout : on s'abstient.
        """
        if self.construction or not Path("/usr/bin/timeshift").exists():
            return False
        source, _, genre = self.lire("findmnt", "-no", "SOURCE,FSTYPE", "/").strip().rpartition(" ")
        if genre != "btrfs":
            return False
        volume = source.strip().split("[")[0]
        self.executer("timeshift", "--create", "--btrfs", "--snapshot-device", volume,
                      "--comments", raison, "--scripted")
        return True

    def oublier_vieux_points(self) -> None:
        """Chaque point retient les anciens fichiers : sans limite, le disque se remplit."""
        for nom in points_en_trop(self.lire("timeshift", "--list")):
            self.executer("timeshift", "--delete", "--snapshot", nom, "--scripted")
