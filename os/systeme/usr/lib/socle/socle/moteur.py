"""Ajout, retrait et mise à jour des modules, avec retour en arrière."""
from __future__ import annotations

import fcntl
import hashlib
import json
import os
import shutil
import tomllib
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path

from .machine import Machine
from .modele import IDENTIFIANT, Catalogue, Erreur, Module, couvre, lire_module, orphelins

OFFICIELS = "/usr/share/socle/modules"
LOCAUX = "/etc/socle/modules"
TIERS = "/var/lib/socle/catalogues"
ETAT = "/var/lib/socle/etat.json"
SAUVEGARDES = "/var/lib/socle/sauvegardes"
# Copie du module tel qu'il a été installé : on doit pouvoir le retirer
# proprement même si son catalogue a changé ou disparu entre-temps.
COPIES = "/var/lib/socle/installes"
VERROU = "/run/socle.lock"
RETROPORTAGES = "/etc/apt/sources.list.d/retroportages.sources"
MARQUE = "# Posé par Socle, retiré avec le dernier module qui en a besoin."


def _somme(p: Path) -> str:
    contenu = str(p.readlink()).encode() if p.is_symlink() else p.read_bytes()
    return hashlib.sha256(contenu).hexdigest()


def _existe(p: Path) -> bool:
    return p.is_symlink() or p.exists()


def _traces() -> dict:
    """Ce qu'un module a changé sur le système, pour pouvoir le défaire."""
    return {"paquets": [], "entraines": [], "remplaces": [], "architectures": [],
            "flatpaks": [], "fichiers": {}, "dossiers": [], "depots": [], "services": [],
            "groupes": []}


def _fiche(m: Module, explicite: bool) -> dict:
    return {"origine": m.origine, "explicite": explicite, "empreinte": m.empreinte(),
            "date": datetime.now().isoformat(timespec="seconds"), **_traces()}


class Moteur:
    def __init__(self, machine: Machine | None = None, dire=print):
        self.m = machine or Machine()
        self.dire = dire
        self.catalogue = Catalogue()
        self.catalogue.charger(self.m.chemin(OFFICIELS), "officiel")
        # Un module local de même nom remplace l'officiel : c'est voulu, c'est
        # ainsi qu'on personnalise un module fourni.
        self.catalogue.charger(self.m.chemin(LOCAUX), "local")
        tiers = self.m.chemin(TIERS)
        for d in sorted(tiers.iterdir()) if tiers.is_dir() else []:
            self.catalogue.charger(d, d.name)
        self.etat = self._lire_etat()

    # --- état ------------------------------------------------------------
    def _lire_etat(self) -> dict:
        p = self.m.chemin(ETAT)
        if not p.exists():
            return {"modules": {}}
        try:
            etat = json.loads(p.read_text("utf-8"))
        except json.JSONDecodeError as e:
            raise Erreur(f"{p} est abîmé ({e}). Rien n'a été modifié.") from None
        # Une fiche écrite par un Socle plus ancien n'a pas les champs récents.
        etat["modules"] = {i: {**_traces(), **f} for i, f in etat["modules"].items()}
        return etat

    def _ecrire_etat(self) -> None:
        p = self.m.chemin(ETAT)
        p.parent.mkdir(parents=True, exist_ok=True)
        tmp = p.with_suffix(".tmp")
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(self.etat, f, ensure_ascii=False, indent=1)
            f.flush()
            os.fsync(f.fileno())
        tmp.replace(p)

    @contextmanager
    def verrou(self):
        p = self.m.chemin(VERROU)
        p.parent.mkdir(parents=True, exist_ok=True)
        with open(p, "w") as f:
            try:
                fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise Erreur("Une autre opération Socle est déjà en cours") from None
            self.etat = self._lire_etat()
            yield

    @property
    def ids(self) -> set[str]:
        return set(self.etat["modules"])

    def _copie(self, ident: str) -> Path:
        # Même nom de dossier que l'original : c'est lui qui porte l'identifiant.
        origine, _, nom = ident.rpartition("/")
        return self.m.chemin(COPIES) / (origine or "_") / nom

    def installe(self, ident: str) -> Module:
        return lire_module(self._copie(ident), self.etat["modules"][ident]["origine"])

    def installes(self) -> list[Module]:
        return [self.installe(i) for i in self.etat["modules"]]

    # --- ajout -----------------------------------------------------------
    def planifier(self, demandes: list[str]) -> list[Module]:
        return self.catalogue.plan(demandes, self.installes())

    def ajouter(self, demandes: list[str]) -> list[str]:
        with self.verrou():
            plan = self.planifier(demandes)
            for ident in demandes:
                if ident in self.ids:
                    self.etat["modules"][ident]["explicite"] = True
            self._ecrire_etat()
            if not plan:
                return []
            self._point("avant ajout de " + ", ".join(m.id for m in plan))
            dependances = []     # amenées par cette opération, à reprendre si elle échoue
            for i, m in enumerate(plan, 1):
                self.dire(f"[{i}/{len(plan)}] Ajout de « {m.nom} »")
                fiche = _fiche(m, m.id in demandes)
                try:
                    self._poser(m, fiche)
                except (Erreur, OSError) as e:
                    self.dire(f"Problème : {e}")
                    self.dire(f"Annulation de « {m.nom} »")
                    self._defaire(m, fiche, tolerant=True)
                    self._oublier(m.id)
                    for d in reversed(dependances):
                        if not any(couvre(d, b, x) for x in self.installes() for b in x.requiert):
                            self._defaire(d, self.etat["modules"][d.id], tolerant=True)
                            self._oublier(d.id)
                    raise Erreur(f"« {m.nom} » n'a pas été ajouté : {e}") from None
                if m.id not in demandes:
                    dependances.append(m)
            return [m.id for m in plan]

    def _enregistrer(self, m: Module, fiche: dict) -> None:
        copie = self._copie(m.id)
        if copie.exists():
            shutil.rmtree(copie)
        copie.parent.mkdir(parents=True, exist_ok=True)
        shutil.copytree(m.dossier, copie, symlinks=True)
        self.etat["modules"][m.id] = fiche
        self._ecrire_etat()

    def _oublier(self, ident: str) -> None:
        self.etat["modules"].pop(ident, None)
        self._ecrire_etat()
        shutil.rmtree(self._copie(ident), ignore_errors=True)

    def _poser(self, m: Module, fiche: dict) -> None:
        """Applique un module. `fiche` se remplit au fur et à mesure, pour que
        l'annulation sache exactement ce qui a été fait avant un échec."""
        if m.flatpak and self.m.construction:
            raise Erreur("les applications Flatpak ne s'ajoutent que sur un système installé")
        self._verifier_fichiers(m)

        actualiser = False
        for arch in m.architectures:
            if arch not in self.m.architectures():
                self.m.ajouter_architecture(arch)
                fiche["architectures"].append(arch)
                actualiser = True
        for d in m.depots:
            fiche["depots"].append(self._poser_depot(m, d))
            actualiser = True
        if m.retroportages:
            actualiser |= self._activer_retroportages()
        if m.tous_paquets and (actualiser or not self.m.construction):
            self.m.actualiser()

        presents = self.m.paquets_installes(m.tous_paquets)
        self._installer(fiche, [p for p in m.paquets if p not in presents], None, m)
        if m.retroportages:
            # Même déjà présents : c'est leur version récente qu'on veut.
            avant = self.m.versions(m.retroportages)
            self._installer(fiche, list(m.retroportages),
                            f"{self.m.nom_de_code()}-backports", m)
            apres = self.m.versions(m.retroportages)
            fiche["remplaces"] += [p for p in avant if avant[p] != apres.get(p)
                                   and p not in fiche["paquets"] + fiche["remplaces"]]

        self._poser_fichiers(m, fiche)

        if m.flatpak:
            absents = [f for f in m.flatpak if f not in self.m.flatpaks()]
            if absents:
                fiche["flatpaks"] += absents
                self.m.installer_flatpaks(absents)
        if m.services:
            fiche["services"] = list(m.services)
            self.m.activer(m.services)
        for groupe in m.groupes if not self.m.construction else ():
            for u in self.m.humains():
                if u not in self.m.membres(groupe):
                    self.m.ajouter_au_groupe(u, groupe)
                    fiche["groupes"].append([u, groupe])
        if script := m.script("apres-ajout.sh"):
            self.m.script(script, m.id)
        self._enregistrer(m, fiche)

    def _installer(self, fiche: dict, noms: list[str], suite: str | None, m: Module) -> None:
        if not noms:
            return
        avant = self.m.tous_paquets()
        nouveaux = [p for p in noms if p not in self.m.paquets_installes(noms)]
        fiche["paquets"] += nouveaux
        try:
            self.m.installer(noms, suite, m.exclure)
        finally:
            fiche["entraines"] += sorted(self.m.tous_paquets() - avant - set(nouveaux))

    def _activer_retroportages(self) -> bool:
        p = self.m.chemin(RETROPORTAGES)
        if p.exists():
            return False
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(f"{MARQUE}\nTypes: deb\nURIs: https://deb.debian.org/debian\n"
                     f"Suites: {self.m.nom_de_code()}-backports\n"
                     "Components: main contrib non-free non-free-firmware\n"
                     "Signed-By: /usr/share/keyrings/debian-archive-keyring.gpg\n")
        return True

    def _poser_depot(self, m: Module, d) -> str:
        nom = f"socle-{m.id.replace('/', '-')}-{d.nom}"
        cle = f"/etc/apt/keyrings/{nom}{Path(d.cle).suffix}"
        source = f"/etc/apt/sources.list.d/{nom}.sources"
        self.m.chemin(cle).parent.mkdir(parents=True, exist_ok=True)
        self.m.chemin(source).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(m.dossier / d.cle, self.m.chemin(cle))
        self.m.chemin(cle).chmod(0o644)
        self.m.chemin(source).write_text(
            f"Types: deb\nURIs: {' '.join(d.uris)}\nSuites: {' '.join(d.suites)}\n"
            + (f"Components: {' '.join(d.composants)}\n" if d.composants else "")
            + f"Signed-By: {cle}\n")
        return nom

    # --- fichiers --------------------------------------------------------
    def _verifier_fichiers(self, m: Module) -> None:
        voulus = {dest for _, dest in m.fichiers()}
        for ident, fiche in self.etat["modules"].items():
            communs = voulus & set(fiche["fichiers"]) if ident != m.id else set()
            if communs:
                raise Erreur(f"le module « {ident} » fournit déjà {sorted(communs)[0]}")

    def _sauvegarde(self, ident: str, dest: str) -> Path:
        return self.m.chemin(SAUVEGARDES) / ident / dest.lstrip("/")

    def _poser_fichiers(self, m: Module, fiche: dict) -> None:
        for source, dest in m.fichiers():
            cible = self.m.chemin(dest)
            deja_suivi = dest in fiche["fichiers"]
            if deja_suivi and _existe(cible) and _somme(cible) != fiche["fichiers"][dest]["somme"]:
                self.dire(f"  {dest} modifié à la main : conservé tel quel")
                continue
            for parent in reversed(cible.parents):
                if not parent.exists():
                    parent.mkdir()
                    fiche["dossiers"].append("/" + parent.relative_to(self.m.racine).as_posix())
            sauve = fiche["fichiers"].get(dest, {}).get("sauvegarde", False)
            if _existe(cible) and not deja_suivi:
                copie = self._sauvegarde(m.id, dest)
                copie.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(cible, copie, follow_symlinks=False)
                sauve = True
            fiche["fichiers"][dest] = {"somme": _somme(source), "sauvegarde": sauve}
            # Écrire à côté puis renommer : une coupure de courant ne doit pas
            # laisser un fichier de configuration à moitié écrit.
            provisoire = cible.with_name(cible.name + ".socle-tmp")
            provisoire.unlink(missing_ok=True)
            shutil.copy2(source, provisoire, follow_symlinks=False)
            if not provisoire.is_symlink():
                provisoire.chmod(0o755 if os.access(source, os.X_OK) else 0o644)
            provisoire.replace(cible)

    def _reprendre_fichiers(self, ident: str, fiche: dict, chemins: list[str]) -> None:
        for dest in chemins:
            info = fiche["fichiers"].pop(dest)
            cible = self.m.chemin(dest)
            if _existe(cible) and _somme(cible) != info["somme"]:
                self.dire(f"  {dest} modifié à la main : conservé")
                continue
            cible.unlink(missing_ok=True)
            copie = self._sauvegarde(ident, dest)
            if info["sauvegarde"] and _existe(copie):
                cible.parent.mkdir(parents=True, exist_ok=True)
                shutil.move(copie, cible)
        for d in sorted(fiche["dossiers"], key=len, reverse=True):
            try:
                self.m.chemin(d).rmdir()
                fiche["dossiers"].remove(d)
            except OSError:
                pass  # pas vide : quelqu'un d'autre s'en sert

    # --- retrait ---------------------------------------------------------
    def planifier_retrait(self, demandes: list[str], avec_dependants=False,
                          forcer=False) -> tuple[list[Module], list[str]]:
        """Modules à retirer dans l'ordre, et paquets Debian qui partiront."""
        for ident in demandes:
            if ident not in self.ids:
                raise Erreur(f"« {ident} » n'est pas installé")
        tous = self.installes()
        partants: list[Module] = [m for m in tous if m.id in demandes]
        while True:
            perdus = orphelins([m for m in tous if m not in partants])
            if not perdus:
                break
            if not avec_dependants:
                raise Erreur("Encore nécessaire à : " + ", ".join(m.id for m in perdus)
                             + " (ajoute --avec-dependants pour tout retirer)")
            partants += perdus
        for m in partants:
            if m.protege and not forcer:
                raise Erreur(f"« {m.nom} » est indispensable au système "
                             "(--forcer pour passer outre, à tes risques)")

        # Les dépendants d'abord, puis ce dont ils dépendaient.
        ordre: list[Module] = []
        while partants:
            libre = next((m for m in partants if not any(
                couvre(m, b, x) for x in partants if x is not m for b in x.requiert)), partants[0])
            partants.remove(libre)
            ordre.append(libre)

        paquets = self._paquets_a_retirer(ordre)
        emportes = self.m.simuler_retrait(paquets) if paquets else []
        # apt retire sans sourciller tout ce qui dépend d'un paquet supprimé, y
        # compris le bureau ou un logiciel installé à la main.
        victimes = sorted((set(emportes) & self.m.paquets_manuels()) - set(paquets))
        if victimes and not forcer:
            raise Erreur("Ce retrait supprimerait aussi : " + ", ".join(victimes)
                         + ". Rien n'a été fait (--forcer pour passer outre).")
        return ordre, emportes

    def _paquets_a_retirer(self, partants: list[Module]) -> list[str]:
        ids = {m.id for m in partants}
        gardes = {p for m in self.installes() if m.id not in ids for p in m.tous_paquets}
        poses = [p for m in partants for p in self.etat["modules"][m.id]["paquets"]]
        voulus = [p for p in dict.fromkeys(poses) if p not in gardes]
        presents = self.m.paquets_installes(voulus)
        return [p for p in voulus if p in presents]

    def retirer(self, demandes: list[str], avec_dependants=False, forcer=False) -> list[str]:
        with self.verrou():
            ordre, _ = self.planifier_retrait(demandes, avec_dependants, forcer)
            self._point("avant retrait de " + ", ".join(m.id for m in ordre))
            for m in ordre:
                self.dire(f"Retrait de « {m.nom} »")
                self._defaire(m, self.etat["modules"][m.id])
                self._oublier(m.id)
            return [m.id for m in ordre]

    def _defaire(self, m: Module, fiche: dict, tolerant: bool = False) -> None:
        """Annule ce que `fiche` dit avoir été fait, dans l'ordre inverse."""
        def tenter(action, *args):
            try:
                action(*args)
            except (Erreur, OSError) as e:
                if not tolerant:
                    raise
                self.dire(f"  (annulation incomplète : {e})")

        if m.id in self.ids and (script := m.script("avant-retrait.sh")):
            tenter(self.m.script, script, m.id)
        for u, groupe in fiche["groupes"]:
            if u in self.m.membres(groupe):
                tenter(self.m.retirer_du_groupe, u, groupe)
        if fiche["services"]:
            tenter(self.m.desactiver, fiche["services"])
        if fiche["flatpaks"]:
            presents = [f for f in fiche["flatpaks"] if f in self.m.flatpaks()]
            if presents:
                tenter(self.m.retirer_flatpaks, presents)
        tenter(self._reprendre_fichiers, m.id, fiche, list(fiche["fichiers"]))

        # Un paquet partagé reste, et change de propriétaire : sinon plus
        # personne ne le retirerait avec le dernier module qui l'utilise.
        autres = {i: self.installe(i) for i in self.ids if i != m.id}
        partent = []
        for p in fiche["paquets"]:
            heritier = next((i for i, a in autres.items() if p in a.tous_paquets), None)
            if heritier:
                self.etat["modules"][heritier]["paquets"].append(p)
            else:
                partent.append(p)
        partent = [p for p in partent if p in self.m.paquets_installes(partent)]
        remplaces = [p for p in fiche["remplaces"]
                     if not any(p in a.retroportages for a in autres.values())]
        if remplaces:
            tenter(self.m.revenir_a_stable, remplaces)
        if partent:
            tenter(self.m.retirer, partent)
        try:
            self._retirer_restes(fiche, {p for a in autres.values() for p in a.tous_paquets})
        except Erreur as e:
            # Le module est bien parti ; des dépendances en trop ne gênent rien.
            self.dire(f"  Des dépendances sont restées en place : {e}")
        for arch in fiche["architectures"]:
            if not any(arch in a.architectures for a in autres.values()) and \
                    not any(p.endswith(f":{arch}") for p in self.m.tous_paquets()):
                tenter(self.m.retirer_architecture, arch)
        self._retirer_depots(fiche)
        if not any(a.retroportages for a in autres.values()):
            p = self.m.chemin(RETROPORTAGES)
            # Sans la marque, le dépôt vient de l'utilisateur : on n'y touche pas.
            if p.exists() and p.read_text().startswith(MARQUE):
                p.unlink()

    def _retirer_restes(self, fiche: dict, voulus: set[str]) -> None:
        """apt garde un paquet dès qu'un autre le « suggère ». On retire ceux que
        le module avait amenés, sauf s'ils sont devenus nécessaires ailleurs."""
        restes = set(fiche["entraines"]) & self.m.tous_paquets()
        # Le noyau en marche reste jusqu'au redémarrage : sans lui, une clé USB
        # branchée d'ici là ne serait plus reconnue. apt le retirera ensuite.
        actif = f"-{self.m.noyau_actif()}"
        restes = {p for p in restes if not p.endswith(actif)}
        if restes:
            restes -= self.m.paquets_manuels() | voulus
        while restes:
            if set(self.m.simuler_retrait(sorted(restes), orphelins=False)) <= restes:
                etrangers = sorted(p for p in restes if ":" in p)
                for groupe in (etrangers, sorted(restes - set(etrangers))):
                    if groupe:
                        self.m.retirer(groupe, orphelins=False)
                return
            utiles = {p for p in restes
                      if set(self.m.simuler_retrait([p], orphelins=False)) - restes}
            if not utiles:
                return
            restes -= utiles

    def _retirer_depots(self, fiche: dict) -> None:
        for nom in fiche["depots"]:
            self.m.chemin(f"/etc/apt/sources.list.d/{nom}.sources").unlink(missing_ok=True)
            for cle in self.m.chemin("/etc/apt/keyrings").glob(f"{nom}.*"):
                cle.unlink()
        fiche["depots"] = []

    # --- mise à jour -----------------------------------------------------
    def perimes(self) -> list[Module]:
        """Modules installés dont la définition a changé dans leur catalogue."""
        return [self.catalogue.modules[i] for i, f in self.etat["modules"].items()
                if i in self.catalogue.modules
                and self.catalogue.modules[i].empreinte() != f["empreinte"]]

    def mettre_a_jour(self, paquets: bool = True) -> list[str]:
        with self.verrou():
            anciens = self.perimes()
            self._point("avant mise à jour")
            if paquets:
                self.m.actualiser()
                self.m.mettre_a_jour()
            for m in anciens:
                self.dire(f"Mise à jour du module « {m.nom} »")
                manquants = self.catalogue.plan([m.id], [x for x in self.installes()
                                                        if x.id != m.id])
                for dep in manquants:
                    if dep.id != m.id:
                        self._poser(dep, _fiche(dep, False))
                self._actualiser_module(m)
            return [m.id for m in anciens]

    def _actualiser_module(self, m: Module) -> None:
        fiche = self.etat["modules"][m.id]
        disparus = set(fiche["fichiers"]) - {dest for _, dest in m.fichiers()}
        self._reprendre_fichiers(m.id, fiche, sorted(disparus))
        arretes = [s for s in fiche["services"] if s not in m.services]
        if arretes:
            self.m.desactiver(arretes)
        self._retirer_depots(fiche)  # ceux encore voulus sont reposés juste après
        nouvelle = {**fiche, "empreinte": m.empreinte(),
                    "date": datetime.now().isoformat(timespec="seconds")}
        self._poser(m, nouvelle)

    def _point(self, raison: str) -> None:
        try:
            if not self.m.point_de_restauration(f"Socle : {raison}"):
                return
            self.dire("Point de restauration créé")
        except Erreur as e:
            # Continuer sans filet serait trahir ce qu'on promet.
            raise Erreur(f"Point de restauration impossible, rien n'a été modifié : {e}") from None
        try:
            self.m.oublier_vieux_points()
        except Erreur as e:
            self.dire(f"  D'anciens points de restauration restent en place : {e}")

    # --- profils ----------------------------------------------------------
    def exporter(self) -> str:
        def texte(v: str) -> str:
            return json.dumps(v, ensure_ascii=False)
        voulus = [i for i, f in self.etat["modules"].items() if f["explicite"]]
        lignes = ["# Profil Socle : à rejouer sur un autre PC avec « socle importer »",
                  "modules = [", *(f"  {texte(i)}," for i in sorted(voulus)), "]"]
        for nom, url in sorted(self.sources().items()):
            lignes += ["", "[[catalogues]]", f"nom = {texte(nom)}", f"url = {texte(url)}"]
        return "\n".join(lignes) + "\n"

    @staticmethod
    def lire_profil(texte: str) -> tuple[list[str], dict[str, str]]:
        try:
            brut = tomllib.loads(texte)
            modules = brut["modules"]
            sources = {c["nom"]: c["url"] for c in brut.get("catalogues", [])}
            if not all(isinstance(m, str) for m in modules):
                raise TypeError
        except (tomllib.TOMLDecodeError, KeyError, TypeError):
            raise Erreur("Ce fichier n'est pas un profil Socle") from None
        return modules, sources

    # --- catalogues tiers --------------------------------------------------
    def sources(self) -> dict[str, str]:
        return self.etat.get("catalogues", {})

    def ajouter_catalogue(self, nom: str, url: str) -> None:
        if not IDENTIFIANT.match(nom) or nom in ("officiel", "local"):
            raise Erreur(f"« {nom} » n'est pas un nom de catalogue valide")
        # http:// et git:// se modifient en route : inacceptable pour du code
        # exécuté en administrateur.
        if not (url.startswith(("https://", "ssh://")) or Path(url).is_absolute()):
            raise Erreur("L'adresse doit commencer par https://, ssh:// ou être un dossier local")
        cible = self.m.chemin(TIERS) / nom
        with self.verrou():
            if cible.exists():
                raise Erreur(f"Le catalogue « {nom} » existe déjà")
            cible.parent.mkdir(parents=True, exist_ok=True)
            self.m.executer("git", "clone", "--depth", "1", "--", url, str(cible))
            self.catalogue.charger(cible, nom)
            self.etat.setdefault("catalogues", {})[nom] = url
            self._ecrire_etat()

    def retirer_catalogue(self, nom: str) -> None:
        with self.verrou():
            if nom not in self.sources():
                raise Erreur(f"Catalogue inconnu : « {nom} »")
            utilises = [i for i in self.ids if i.startswith(nom + "/")]
            if utilises:
                raise Erreur("Retire d'abord : " + ", ".join(sorted(utilises)))
            shutil.rmtree(self.m.chemin(TIERS) / nom, ignore_errors=True)
            del self.etat["catalogues"][nom]
            self._ecrire_etat()

    def actualiser_catalogues(self) -> None:
        for nom in self.sources():
            dossier = str(self.m.chemin(TIERS) / nom)
            self.m.executer("git", "-C", dossier, "fetch", "--depth", "1", "origin", "HEAD")
            self.m.executer("git", "-C", dossier, "reset", "--hard", "FETCH_HEAD")
            self.catalogue.charger(Path(dossier), nom)
