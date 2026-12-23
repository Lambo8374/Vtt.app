"""Commande `socle`."""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

from .machine import Machine
from .modele import IDENTIFIANT, Erreur, lire_module
from .moteur import LOCAUX, Moteur

GABARIT = """\
nom = "{nom}"
description = "Décris en une phrase ce que ce module apporte"
categorie = "Personnel"

# Autres modules nécessaires, par leur identifiant.
requiert = []

[paquets]
# Paquets Debian. Pour chercher : apt search mot-clé
debian = []
# Applications Flathub. Pour chercher : https://flathub.org
flatpak = []

[services]
activer = []

# Pour aller plus loin, dans ce même dossier :
#   fichiers/         copié tel quel vers / (ex. fichiers/etc/motd)
#   apres-ajout.sh    lancé en administrateur après l'ajout
#   avant-retrait.sh  lancé en administrateur avant le retrait
"""


def _arguments() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="socle", description="Gère les modules du système")
    s = p.add_subparsers(dest="action", required=True, metavar="action")

    def action(nom, aide):
        a = s.add_parser(nom, help=aide, description=aide)
        a.add_argument("--construction", action="store_true", help=argparse.SUPPRESS)
        return a

    a = action("liste", "Affiche les modules")
    a.add_argument("--json", action="store_true")
    a.add_argument("--installes", action="store_true", help="seulement ceux en place")
    a = action("info", "Détaille un module")
    a.add_argument("module")
    a = action("ajouter", "Ajoute des modules et ce dont ils ont besoin")
    a.add_argument("modules", nargs="+")
    a.add_argument("--simuler", action="store_true", help="montre sans rien faire")
    a.add_argument("--oui", action="store_true", help="ne demande pas confirmation")
    a = action("retirer", "Retire des modules")
    a.add_argument("modules", nargs="+")
    a.add_argument("--simuler", action="store_true", help="montre sans rien faire")
    a.add_argument("--oui", action="store_true", help="ne demande pas confirmation")
    a.add_argument("--avec-dependants", action="store_true")
    a.add_argument("--forcer", action="store_true")
    a = action("maj", "Met à jour le système et les modules")
    a.add_argument("--oui", action="store_true", help="ne demande pas confirmation")
    a.add_argument("--modules-seulement", action="store_true")
    a = action("creer", "Crée le squelette d'un nouveau module")
    a.add_argument("identifiant")
    a.add_argument("--dans", type=Path, help=f"dossier de destination ({LOCAUX} par défaut)")
    a = action("verifier", "Contrôle un module ou un dossier de modules")
    a.add_argument("dossier", type=Path)
    a = action("exporter", "Affiche la liste des modules, pour un autre PC")
    a = action("importer", "Reproduit la configuration d'un autre PC")
    a.add_argument("profil", type=Path)
    a.add_argument("--oui", action="store_true", help="ne demande pas confirmation")
    a = action("catalogue", "Gère les catalogues de modules tiers")
    c = a.add_subparsers(dest="sous_action", required=True, metavar="action")
    c.add_parser("liste")
    x = c.add_parser("ajouter")
    x.add_argument("nom")
    x.add_argument("url")
    x.add_argument("--oui", action="store_true")
    x = c.add_parser("retirer")
    x.add_argument("nom")
    return p


def _confirmer(question: str, oui: bool) -> None:
    if oui:
        return
    if not sys.stdin.isatty():
        raise Erreur("Confirmation nécessaire : relance avec --oui")
    if input(f"{question} [o/N] ").strip().lower() not in ("o", "oui", "y"):
        raise Erreur("Abandon, rien n'a été modifié")


def _admin() -> None:
    if os.geteuid() != 0:
        raise Erreur("Droits administrateur nécessaires : relance avec sudo")


AVERTISSEMENT = ("Un module s'exécute avec tous les droits sur ta machine. "
                 "N'ajoute que des catalogues dont tu connais l'auteur.")


def _lancer(args) -> int:
    if args.action == "verifier":
        return _verifier(args.dossier)
    moteur = Moteur(Machine(construction=args.construction),
                    dire=lambda t: print(t, flush=True))
    cat = moteur.catalogue
    for p in cat.problemes:
        print(f"Attention, module ignoré : {p}", file=sys.stderr)

    match args.action:
        case "liste":
            _liste(moteur, args)
        case "info":
            m = moteur.installe(args.module) if args.module in moteur.ids else cat[args.module]
            etat = "installé" if m.id in moteur.ids else "non installé"
            print(f"{m.nom} ({m.id}), {etat}\n{m.description}")
            for titre, valeurs in (("Catégorie", [m.categorie]), ("Requiert", m.requiert),
                                   ("Incompatible avec", m.conflits),
                                   ("Paquets", m.tous_paquets), ("Flatpak", m.flatpak),
                                   ("Services", m.services),
                                   ("Fichiers", [d for _, d in m.fichiers()])):
                if valeurs:
                    print(f"{titre} : {', '.join(valeurs)}")
        case "ajouter":
            plan = moteur.planifier(args.modules)
            if not plan:
                print("Déjà en place.")
            for m in plan:
                tiers = "" if m.origine in ("officiel", "local") else f"  [catalogue {m.origine}]"
                print(f"  + {m.nom} ({m.id}){tiers}")
            if args.simuler:
                return 0
            _admin()
            if plan:
                _confirmer("Ajouter ?", args.oui)
            moteur.ajouter(args.modules)
            if plan:
                print("Terminé.")
        case "retirer":
            ordre, paquets = moteur.planifier_retrait(args.modules, args.avec_dependants, args.forcer)
            for m in ordre:
                print(f"  - {m.nom} ({m.id})")
            if paquets:
                print(f"  soit {len(paquets)} paquet(s) : {' '.join(paquets)}")
            if args.simuler:
                return 0
            _admin()
            _confirmer("Retirer ?", args.oui)
            moteur.retirer(args.modules, args.avec_dependants, args.forcer)
            print("Terminé.")
        case "maj":
            _admin()
            moteur.actualiser_catalogues()
            changes = moteur.perimes()
            for m in changes:
                print(f"  ~ {m.nom} ({m.id}) a changé")
            if any(m.origine not in ("officiel", "local") for m in changes):
                print(AVERTISSEMENT)
            _confirmer("Mettre à jour ?", args.oui)
            moteur.mettre_a_jour(paquets=not args.modules_seulement)
            print("Terminé.")
        case "creer":
            if not IDENTIFIANT.match(args.identifiant):
                raise Erreur("Un identifiant ne contient que a-z, 0-9 et des tirets")
            dossier = (args.dans or Path(LOCAUX)) / args.identifiant
            if args.dans is None:
                _admin()
            if dossier.exists():
                raise Erreur(f"{dossier} existe déjà")
            (dossier / "fichiers").mkdir(parents=True)
            nom = args.identifiant.replace("-", " ").capitalize()
            (dossier / "module.toml").write_text(GABARIT.format(nom=nom), "utf-8")
            print(f"Module créé : {dossier}/module.toml")
        case "exporter":
            print(moteur.exporter(), end="")
        case "importer":
            modules, sources = moteur.lire_profil(args.profil.read_text("utf-8"))
            nouveaux = {n: u for n, u in sources.items() if n not in moteur.sources()}
            for nom, url in nouveaux.items():
                print(f"  catalogue {nom} : {url}")
            print("  modules : " + ", ".join(modules))
            if nouveaux:
                print(AVERTISSEMENT)
            _admin()
            _confirmer("Appliquer ce profil ?", args.oui)
            for nom, url in nouveaux.items():
                moteur.ajouter_catalogue(nom, url)
            moteur.ajouter(modules)
            print("Terminé.")
        case "catalogue":
            match args.sous_action:
                case "liste":
                    for nom, url in moteur.sources().items():
                        print(f"{nom}  {url}")
                case "ajouter":
                    _admin()
                    print(AVERTISSEMENT)
                    _confirmer(f"Faire confiance à {args.url} ?", args.oui)
                    moteur.ajouter_catalogue(args.nom, args.url)
                    n = sum(m.origine == args.nom for m in cat.modules.values())
                    print(f"Catalogue « {args.nom} » ajouté : {n} module(s).")
                case "retirer":
                    _admin()
                    moteur.retirer_catalogue(args.nom)
                    print("Terminé.")
    return 0


def _liste(moteur: Moteur, args) -> None:
    visibles = dict(moteur.catalogue.modules)
    for i in moteur.ids:
        visibles.setdefault(i, moteur.installe(i))
    lignes = [{"id": m.id, "nom": m.nom, "description": m.description,
               "categorie": m.categorie, "origine": m.origine, "installe": m.id in moteur.ids,
               "protege": m.protege, "cache": m.cache, "requiert": list(m.requiert)}
              for m in sorted(visibles.values(), key=lambda m: (m.categorie, m.nom))
              if not args.installes or m.id in moteur.ids]
    if args.json:
        print(json.dumps(lignes, ensure_ascii=False))
        return
    categorie = None
    for l in lignes:
        if l["cache"]:
            continue
        if l["categorie"] != categorie:
            categorie = l["categorie"]
            print(f"\n{categorie}")
        print(f"  {'●' if l['installe'] else '○'} {l['id']:<18} {l['description']}")
    print("\n● installé   ○ disponible")


def _verifier(dossier: Path) -> int:
    dossiers = [dossier] if (dossier / "module.toml").exists() else \
        sorted(d for d in dossier.iterdir() if d.is_dir())
    erreurs = 0
    for d in dossiers:
        try:
            m = lire_module(d.resolve())
            print(f"  ok      {m.id}")
        except Erreur as e:
            erreurs += 1
            print(f"  erreur  {e}")
    return 1 if erreurs or not dossiers else 0


def principal(argv: list[str] | None = None) -> int:
    args = _arguments().parse_args(argv)
    try:
        return _lancer(args)
    except Erreur as e:
        print(f"Erreur : {e}", file=sys.stderr)
        return 1
    except FileNotFoundError as e:
        print(f"Erreur : fichier absent, {e.filename}", file=sys.stderr)
        return 1
    except BrokenPipeError:
        return 0
    except KeyboardInterrupt:
        print("\nInterrompu.", file=sys.stderr)
        return 130
