"""Lecture et validation des modules, résolution des dépendances.

Un module est un dossier contenant au minimum un fichier `module.toml`. Rien ici
ne modifie la machine : cette partie se contente de dire ce qu'il faudrait faire.
"""
from __future__ import annotations

import hashlib
import re
import tomllib
from dataclasses import dataclass, field
from pathlib import Path


class Erreur(Exception):
    """Erreur attendue, affichée telle quelle à l'utilisateur."""


IDENTIFIANT = re.compile(r"^[a-z0-9][a-z0-9-]*$")
PAQUET = re.compile(r"^[a-z0-9][a-z0-9+.-]+(:[a-z0-9]+)?$")
FLATPAK = re.compile(r"^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+){2,}$")
SERVICE = re.compile(r"^[A-Za-z0-9@_.\\-]+\.(service|timer|socket|path)$")
GROUPE = re.compile(r"^[a-z_][a-z0-9_-]*$")

# Clé inconnue = faute de frappe dans neuf cas sur dix. On la refuse, sinon un
# module mal orthographié s'installe « avec succès » sans rien faire.
CLES = {
    "": {"nom", "description", "categorie", "requiert", "conflits", "fournit",
         "protege", "cache", "paquets", "services", "utilisateurs", "depots"},
    "paquets": {"debian", "exclure", "retroportages", "flatpak", "architectures"},
    "services": {"activer"},
    "utilisateurs": {"groupes"},
    "depots": {"uris", "suites", "composants", "cle"},
}


@dataclass(frozen=True)
class Depot:
    nom: str
    uris: tuple[str, ...]
    suites: tuple[str, ...]
    composants: tuple[str, ...]
    cle: str


@dataclass(frozen=True)
class Module:
    id: str
    dossier: Path
    nom: str
    description: str
    categorie: str = "Divers"
    requiert: tuple[str, ...] = ()
    conflits: tuple[str, ...] = ()
    fournit: tuple[str, ...] = ()
    protege: bool = False
    cache: bool = False
    paquets: tuple[str, ...] = ()
    retroportages: tuple[str, ...] = ()
    exclure: tuple[str, ...] = ()
    flatpak: tuple[str, ...] = ()
    architectures: tuple[str, ...] = ()
    services: tuple[str, ...] = ()
    groupes: tuple[str, ...] = ()
    depots: tuple[Depot, ...] = ()
    origine: str = "officiel"

    @property
    def tous_paquets(self) -> tuple[str, ...]:
        return self.paquets + self.retroportages

    @property
    def capacites(self) -> set[str]:
        return {self.id, *self.fournit}

    def script(self, nom: str) -> Path | None:
        chemin = self.dossier / nom
        return chemin if chemin.is_file() else None

    def fichiers(self) -> list[tuple[Path, str]]:
        """Couples (source, chemin absolu de destination)."""
        base = self.dossier / "fichiers"
        if not base.is_dir():
            return []
        return [(p, "/" + p.relative_to(base).as_posix())
                for p in sorted(base.rglob("*")) if p.is_symlink() or p.is_file()]

    def empreinte(self) -> str:
        """Change dès qu'un octet du module change : sert à repérer les mises à jour."""
        h = hashlib.sha256()
        for p in sorted(self.dossier.rglob("*")):
            if p.is_symlink():
                contenu = str(p.readlink()).encode()
            elif p.is_file():
                contenu = p.read_bytes()
            else:
                continue
            h.update(p.relative_to(self.dossier).as_posix().encode() + b"\0")
            h.update(hashlib.sha256(contenu).digest())
        return h.hexdigest()


def _liste(source: dict, cle: str, ou: str, motif: re.Pattern | None = None) -> tuple[str, ...]:
    valeur = source.get(cle, [])
    if not isinstance(valeur, list) or not all(isinstance(v, str) for v in valeur):
        raise Erreur(f"{ou} : « {cle} » doit être une liste de textes")
    for v in valeur:
        if motif and not motif.match(v):
            raise Erreur(f"{ou} : « {v} » n'est pas une valeur valide pour « {cle} »")
        if "\n" in v:
            raise Erreur(f"{ou} : « {cle} » contient un retour à la ligne")
    return tuple(valeur)


def _table(source: dict, cle: str, ou: str) -> dict:
    valeur = source.get(cle, {})
    if not isinstance(valeur, dict):
        raise Erreur(f"{ou} : « [{cle}] » doit être une section")
    _refuser_inconnues(valeur, cle, ou)
    return valeur


def _refuser_inconnues(source: dict, section: str, ou: str) -> None:
    inconnues = set(source) - CLES[section]
    if inconnues:
        attendu = ", ".join(sorted(CLES[section]))
        raise Erreur(f"{ou} : clé inconnue « {sorted(inconnues)[0]} » (attendu : {attendu})")


def lire_module(dossier: Path, origine: str = "officiel") -> Module:
    dossier = Path(dossier)
    fichier = dossier / "module.toml"
    if not IDENTIFIANT.match(dossier.name):
        raise Erreur(f"{dossier.name} : un identifiant ne contient que a-z, 0-9 et des tirets")
    try:
        brut = tomllib.loads(fichier.read_text("utf-8"))
    except FileNotFoundError:
        raise Erreur(f"{dossier} : fichier module.toml absent") from None
    except (tomllib.TOMLDecodeError, UnicodeDecodeError) as e:
        raise Erreur(f"{fichier} : fichier illisible ({e})") from None

    ou = dossier.name
    _refuser_inconnues(brut, "", ou)
    for obligatoire in ("nom", "description"):
        if not isinstance(brut.get(obligatoire), str) or not brut[obligatoire].strip():
            raise Erreur(f"{ou} : « {obligatoire} » est obligatoire")
    if not isinstance(brut.get("categorie", ""), str):
        raise Erreur(f"{ou} : « categorie » doit être un texte")
    for drapeau in ("protege", "cache"):
        if not isinstance(brut.get(drapeau, False), bool):
            raise Erreur(f"{ou} : « {drapeau} » doit valoir true ou false")

    paquets = _table(brut, "paquets", ou)
    services = _table(brut, "services", ou)
    utilisateurs = _table(brut, "utilisateurs", ou)

    depots = []
    if not isinstance(brut.get("depots", {}), dict):
        raise Erreur(f"{ou} : « [depots] » doit être une section")
    for nom, d in brut.get("depots", {}).items():
        if not IDENTIFIANT.match(nom) or not isinstance(d, dict):
            raise Erreur(f"{ou} : dépôt « {nom} » mal déclaré, attendu [depots.nom]")
        _refuser_inconnues(d, "depots", ou)
        cle = d.get("cle", "")
        # Un dépôt sans clé laisserait n'importe qui, sur le réseau, installer
        # n'importe quoi en administrateur.
        if not isinstance(cle, str) or not cle or not (dossier / cle).is_file():
            raise Erreur(f"{ou} : le dépôt « {nom} » doit fournir sa clé de signature")
        if (dossier / cle).resolve().parent != dossier.resolve():
            raise Erreur(f"{ou} : la clé du dépôt « {nom} » doit être dans le dossier du module")
        uris = _liste(d, "uris", ou)
        suites = _liste(d, "suites", ou)
        if not uris or not suites:
            raise Erreur(f"{ou} : le dépôt « {nom} » doit préciser uris et suites")
        depots.append(Depot(nom, uris, suites, _liste(d, "composants", ou), cle))

    return Module(
        id=dossier.name if origine in ("officiel", "local") else f"{origine}/{dossier.name}",
        dossier=dossier,
        nom=brut["nom"].strip(),
        description=brut["description"].strip(),
        categorie=brut.get("categorie", "Divers"),
        requiert=_liste(brut, "requiert", ou),
        conflits=_liste(brut, "conflits", ou),
        fournit=_liste(brut, "fournit", ou, IDENTIFIANT),
        protege=brut.get("protege", False),
        cache=brut.get("cache", False),
        paquets=_liste(paquets, "debian", ou, PAQUET),
        retroportages=_liste(paquets, "retroportages", ou, PAQUET),
        exclure=_liste(paquets, "exclure", ou, PAQUET),
        flatpak=_liste(paquets, "flatpak", ou, FLATPAK),
        architectures=_liste(paquets, "architectures", ou, IDENTIFIANT),
        services=_liste(services, "activer", ou, SERVICE),
        groupes=_liste(utilisateurs, "groupes", ou, GROUPE),
        depots=tuple(depots),
        origine=origine,
    )


@dataclass
class Catalogue:
    """L'ensemble des modules connus de la machine."""

    modules: dict[str, Module] = field(default_factory=dict)
    # Un module cassé ne doit pas rendre les autres inutilisables : on le signale.
    problemes: list[str] = field(default_factory=list)

    def charger(self, dossier: Path, origine: str) -> None:
        if not Path(dossier).is_dir():
            return
        for d in sorted(Path(dossier).iterdir()):
            if not (d / "module.toml").is_file():
                continue
            try:
                m = lire_module(d, origine)
            except Erreur as e:
                self.problemes.append(str(e))
                continue
            self.modules[m.id] = m

    def __getitem__(self, ident: str) -> Module:
        if ident in self.modules:
            return self.modules[ident]
        proches = [i for i in self.modules if ident in i or i.split("/")[-1] == ident]
        indice = f" Tu cherchais peut-être : {', '.join(sorted(proches)[:4])}." if proches else ""
        raise Erreur(f"Module inconnu : « {ident} ».{indice}")

    def fournisseurs(self, capacite: str, depuis: Module | None = None) -> list[Module]:
        # Dans un catalogue tiers, « requiert = ["x"] » vise d'abord un voisin.
        if depuis and "/" in depuis.id:
            voisin = f"{depuis.origine}/{capacite}"
            if voisin in self.modules:
                return [self.modules[voisin]]
        if capacite in self.modules:
            return [self.modules[capacite]]
        return [m for m in self.modules.values() if capacite in m.fournit]

    def plan(self, demandes: list[str], installes: list[Module]) -> list[Module]:
        """Modules à installer, dans l'ordre, dépendances comprises."""
        ids_installes = {m.id for m in installes}
        ordre: list[Module] = []
        en_cours: list[str] = []

        def visiter(m: Module) -> None:
            if m.id in ids_installes or m in ordre:
                return
            if m.id in en_cours:
                boucle = " → ".join(en_cours[en_cours.index(m.id):] + [m.id])
                raise Erreur(f"Dépendance circulaire entre modules : {boucle}")
            en_cours.append(m.id)
            for besoin in m.requiert:
                if any(couvre(x, besoin, m) for x in installes + ordre):
                    continue
                # Un module demandé explicitement prime sur un choix automatique.
                choix = self.fournisseurs(besoin, m)
                demandes_ok = [c for c in choix if c.id in demandes]
                choix = demandes_ok or choix
                if not choix:
                    raise Erreur(f"« {m.id} » a besoin de « {besoin} », introuvable")
                if len(choix) > 1:
                    noms = ", ".join(sorted(c.id for c in choix))
                    raise Erreur(f"« {m.id} » a besoin de « {besoin} » : choisis d'abord entre {noms}")
                visiter(choix[0])
            en_cours.pop()
            ordre.append(m)

        for ident in demandes:
            visiter(self[ident])

        final = installes + ordre
        for m in final:
            for autre in final:
                if m is not autre and autre.capacites & set(m.conflits):
                    raise Erreur(f"« {m.id} » est incompatible avec « {autre.id} »")
        return ordre


def couvre(fournisseur: Module, besoin: str, demandeur: Module) -> bool:
    return (besoin in fournisseur.capacites
            or fournisseur.id == f"{demandeur.origine}/{besoin}")


def orphelins(restants: list[Module]) -> list[Module]:
    """Modules dont un besoin n'est plus satisfait par ceux qui restent."""
    return [m for m in restants
            if any(not any(couvre(x, b, m) for x in restants) for b in m.requiert)]
