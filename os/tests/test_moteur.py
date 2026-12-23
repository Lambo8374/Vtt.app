"""Tests du moteur sur une fausse machine : aucun droit administrateur requis.

    python3 -B -m unittest discover -s os/tests
"""
import contextlib
import io
import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

RACINE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RACINE / "systeme/usr/lib/socle"))

from socle.machine import Machine, points_en_trop, version_stable  # noqa: E402
from socle.modele import Erreur, lire_module  # noqa: E402
from socle.moteur import LOCAUX, OFFICIELS, TIERS, Moteur  # noqa: E402


class FausseMachine(Machine):
    """Retient ce qu'on lui demande au lieu de le faire."""

    def __init__(self, racine):
        super().__init__(racine)
        self.presents = {"bash"}
        self.manuels = {"bash"}
        self.casse = set()            # paquets dont l'installation échoue
        self.entraine = {}            # paquet -> paquets emportés avec lui
        self.amene = {}               # paquet -> dépendances installées avec lui
        self.actifs, self.apps, self.journal = set(), set(), []
        self.arch = set()
        self.recents = set()          # paquets passés en version rétroportée

    def executer(self, *cmd, env=None):
        self.journal.append(cmd)

    def paquets_installes(self, noms):
        return set(noms) & self.presents

    def paquets_manuels(self):
        return set(self.manuels)

    def installer(self, noms, suite=None, exclure=()):
        self.journal.append(("installer", suite, *noms, *(f"{p}-" for p in exclure)))
        self.recents |= set(noms) if suite else set()
        for n in noms:
            if n in self.casse:
                raise Erreur(f"paquet {n} introuvable")
            self.presents |= {n, *self.amene.get(n, ())}
            self.manuels.add(n)

    def versions(self, noms):
        return {n: "7" if n in self.recents else "6" for n in noms if n in self.presents}

    def revenir_a_stable(self, noms):
        self.recents -= set(noms)

    def noyau_actif(self):
        return "7.3.4-amd64"

    def tous_paquets(self):
        return set(self.presents)

    def retirer_architecture(self, arch):
        self.arch.discard(arch)

    def simuler_retrait(self, noms, orphelins=True):
        return [x for n in noms for x in (n, *self.entraine.get(n, ()))]

    def retirer(self, noms, orphelins=True):
        partis = set(self.simuler_retrait(noms))
        self.presents -= partis
        self.manuels -= partis

    def actualiser(self):
        self.journal.append(("actualiser",))

    def mettre_a_jour(self):
        self.journal.append(("mettre_a_jour",))

    def architectures(self):
        return self.arch

    def ajouter_architecture(self, arch):
        self.arch.add(arch)

    def flatpaks(self):
        return set(self.apps)

    def installer_flatpaks(self, noms):
        self.apps |= set(noms)

    def retirer_flatpaks(self, noms):
        self.apps -= set(noms)

    def activer(self, services):
        self.actifs |= set(services)

    def desactiver(self, services):
        self.actifs -= set(services)

    def humains(self):
        return ["camille"]

    def point_de_restauration(self, raison):
        self.journal.append(("point", raison))
        return True

    def oublier_vieux_points(self):
        self.journal.append(("oublier",))


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp)
        for d in ("etc", "run"):
            (self.tmp / d).mkdir()
        (self.tmp / "etc/os-release").write_text('VERSION_CODENAME=trixie\n')
        (self.tmp / "etc/group").write_text("jeux:x:50:\nvideo:x:44:camille\n")
        self.machine = FausseMachine(self.tmp)

    def module(self, ident, corps="", fichiers=None, base=OFFICIELS, scripts=()):
        d = self.tmp / base.lstrip("/") / ident
        shutil.rmtree(d, ignore_errors=True)
        d.mkdir(parents=True)
        (d / "module.toml").write_text(f'nom = "{ident}"\ndescription = "x"\n{corps}')
        for chemin, contenu in (fichiers or {}).items():
            p = d / "fichiers" / chemin
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(contenu)
        for s in scripts:
            (d / s).write_text("true\n")
        return d

    def moteur(self):
        return Moteur(self.machine, dire=lambda t: None)

    def lire(self, chemin):
        return (self.tmp / chemin).read_text()


def paquets(*noms):
    return f"[paquets]\ndebian = {json.dumps(list(noms))}\n"


class Validation(Base):
    def refuse(self, corps, motif):
        d = self.module("m", corps)
        with self.assertRaisesRegex(Erreur, motif):
            lire_module(d)

    def test_faute_de_frappe_refusee(self):
        self.refuse('requiere = ["x"]', "clé inconnue")
        self.refuse('[paquets]\ndebain = ["x"]', "clé inconnue")

    def test_option_apt_deguisee_en_paquet(self):
        self.refuse('[paquets]\ndebian = ["-oDPkg::Pre-Invoke=reboot"]', "valeur valide")

    def test_depot_sans_cle(self):
        self.refuse('[depots.x]\nuris=["https://x"]\nsuites=["y"]', "clé de signature")

    def test_cle_hors_du_module(self):
        (self.tmp / "usr/share/socle/modules").mkdir(parents=True)
        (self.tmp / "usr/share/socle/modules/vol.asc").write_text("x")
        self.refuse('[depots.x]\nuris=["https://x"]\nsuites=["y"]\ncle="../vol.asc"',
                    "dans le dossier du module")

    def test_module_casse_n_empeche_pas_les_autres(self):
        self.module("bon")
        self.module("casse", "nimporte = = quoi")
        m = self.moteur()
        self.assertEqual(set(m.catalogue.modules), {"bon"})
        self.assertEqual(len(m.catalogue.problemes), 1)


class Dependances(Base):
    def test_ordre(self):
        self.module("a", 'requiert = ["b", "c"]')
        self.module("b", 'requiert = ["c"]')
        self.module("c")
        self.assertEqual(self.moteur().ajouter(["a"]), ["c", "b", "a"])

    def test_boucle(self):
        self.module("a", 'requiert = ["b"]')
        self.module("b", 'requiert = ["a"]')
        with self.assertRaisesRegex(Erreur, "circulaire"):
            self.moteur().ajouter(["a"])

    def test_conflit_dans_les_deux_sens(self):
        self.module("a", 'conflits = ["b"]')
        self.module("b")
        for premier, second in (("a", "b"), ("b", "a")):
            m = self.moteur()
            m.ajouter([premier])
            with self.assertRaisesRegex(Erreur, "incompatible"):
                m.ajouter([second])
            m.retirer([premier])

    def test_capacite(self):
        self.module("kde", 'fournit = ["bureau"]')
        self.module("xfce", 'fournit = ["bureau"]')
        self.module("centre", 'requiert = ["bureau"]')
        m = self.moteur()
        with self.assertRaisesRegex(Erreur, "kde, xfce"):
            m.ajouter(["centre"])
        self.assertEqual(m.ajouter(["centre", "xfce"]), ["xfce", "centre"])
        with self.assertRaisesRegex(Erreur, "nécessaire à : centre"):
            m.retirer(["xfce"])
        m.ajouter(["kde"])
        m.retirer(["xfce"])     # kde prend le relais
        self.assertEqual(m.ids, {"kde", "centre"})

    def test_retrait_avec_dependants_dans_le_bon_ordre(self):
        self.module("a", 'requiert = ["b"]')
        self.module("b", 'requiert = ["c"]')
        self.module("c")
        m = self.moteur()
        m.ajouter(["a"])
        self.assertEqual(m.retirer(["c"], avec_dependants=True), ["a", "b", "c"])

    def test_nom_proche_suggere(self):
        self.module("bureautique")
        with self.assertRaisesRegex(Erreur, "bureautique"):
            self.moteur().ajouter(["bureau"])


class AjoutRetrait(Base):
    def test_aller_retour_complet(self):
        (self.tmp / "etc/motd").write_text("original")
        self.module("m", paquets("vlc") + '[services]\nactiver=["x.service"]\n'
                    '[utilisateurs]\ngroupes=["jeux","video"]\n',
                    {"etc/motd": "module", "opt/m/neuf": "1"})
        m = self.moteur()
        m.ajouter(["m"])
        self.assertEqual(self.lire("etc/motd"), "module")
        self.assertIn("vlc", self.machine.presents)
        self.assertIn(("usermod", "-aG", "jeux", "camille"), self.machine.journal)
        self.assertNotIn(("usermod", "-aG", "video", "camille"), self.machine.journal)

        self.moteur().retirer(["m"])   # nouveau processus : tout vient du disque
        self.assertEqual(self.lire("etc/motd"), "original")
        self.assertFalse((self.tmp / "opt").exists())
        self.assertEqual(self.machine.presents, {"bash"})
        self.assertEqual(self.machine.actifs, set())

    def test_paquet_deja_la_n_est_jamais_retire(self):
        self.module("m", paquets("bash", "vlc"))
        m = self.moteur()
        m.ajouter(["m"])
        m.retirer(["m"])
        self.assertIn("bash", self.machine.presents)

    def test_paquet_partage_change_de_proprietaire(self):
        self.module("a", paquets("git", "vlc"))
        self.module("b", paquets("git"))
        m = self.moteur()
        m.ajouter(["a"])
        m.ajouter(["b"])
        m.retirer(["a"])
        self.assertEqual(self.machine.presents, {"bash", "git"})
        m.retirer(["b"])
        self.assertEqual(self.machine.presents, {"bash"})

    def test_dependances_retirees_sauf_si_devenues_utiles(self):
        self.module("m", paquets("pare-feu"))
        self.machine.amene = {"pare-feu": ["iptables", "nftables", "python-x"]}
        m = self.moteur()
        m.ajouter(["m"])
        # Depuis : python-x sert à un logiciel de l'utilisateur, qui a aussi
        # choisi lui-même nftables.
        self.machine.presents.add("monlogiciel")
        self.machine.entraine = {"python-x": ["monlogiciel"]}
        self.machine.manuels |= {"nftables", "monlogiciel"}
        m.retirer(["m"])
        self.assertEqual(self.machine.presents, {"bash", "monlogiciel", "python-x", "nftables"})

    def test_architecture_retiree_avec_le_dernier_module(self):
        for i in ("a", "b"):
            self.module(i, '[paquets]\narchitectures = ["i386"]')
        m = self.moteur()
        m.ajouter(["a"])
        m.ajouter(["b"])
        m.retirer(["a"])
        self.assertEqual(self.machine.arch, {"i386"})
        self.machine.presents.add("libc6:i386")
        m.retirer(["b"])
        self.assertEqual(self.machine.arch, {"i386"})   # encore utilisée ailleurs

    def test_echec_annule_tout(self):
        (self.tmp / "etc/motd").write_text("original")
        self.module("m", paquets("vlc", "absent"), {"etc/motd": "module"})
        self.machine.casse = {"absent"}
        m = self.moteur()
        with self.assertRaisesRegex(Erreur, "absent introuvable"):
            m.ajouter(["m"])
        self.assertEqual(self.machine.presents, {"bash"})
        self.assertEqual(self.lire("etc/motd"), "original")
        self.assertEqual(m.ids, set())

    def test_echec_du_script_annule_fichiers_et_paquets(self):
        self.module("m", paquets("vlc"), {"etc/x": "1"}, scripts=["apres-ajout.sh"])

        def script(chemin, module):
            raise Erreur("script en échec")
        self.machine.script = script
        with self.assertRaises(Erreur):
            self.moteur().ajouter(["m"])
        self.assertFalse((self.tmp / "etc/x").exists())
        self.assertEqual(self.machine.presents, {"bash"})

    def test_fichier_modifie_a_la_main_est_garde(self):
        self.module("m", "", {"etc/x": "module"})
        m = self.moteur()
        m.ajouter(["m"])
        (self.tmp / "etc/x").write_text("mes réglages")
        m.retirer(["m"])
        self.assertEqual(self.lire("etc/x"), "mes réglages")

    def test_deux_modules_ne_se_marchent_pas_dessus(self):
        self.module("a", "", {"etc/x": "a"})
        self.module("b", "", {"etc/x": "b"})
        m = self.moteur()
        m.ajouter(["a"])
        with self.assertRaisesRegex(Erreur, "fournit déjà /etc/x"):
            m.ajouter(["b"])
        self.assertEqual(self.lire("etc/x"), "a")

    def test_refuse_d_emporter_un_logiciel_choisi_par_l_utilisateur(self):
        self.module("m", paquets("libmachin"))
        m = self.moteur()
        m.ajouter(["m"])
        self.machine.presents.add("monlogiciel")
        self.machine.manuels.add("monlogiciel")
        self.machine.entraine = {"libmachin": ["monlogiciel"]}
        with self.assertRaisesRegex(Erreur, "monlogiciel"):
            m.retirer(["m"])
        self.assertIn("m", m.ids)
        self.assertIn("libmachin", self.machine.presents)

    def test_module_protege(self):
        self.module("base", "protege = true")
        m = self.moteur()
        m.ajouter(["base"])
        with self.assertRaisesRegex(Erreur, "indispensable"):
            m.retirer(["base"])

    def test_retrait_possible_si_le_catalogue_a_disparu(self):
        d = self.module("m", paquets("vlc"))
        self.moteur().ajouter(["m"])
        shutil.rmtree(d)
        self.moteur().retirer(["m"])
        self.assertNotIn("vlc", self.machine.presents)

    def test_sans_point_de_restauration_on_ne_touche_a_rien(self):
        self.module("m", paquets("vlc"))

        def point(raison):
            raise Erreur("disque plein")
        self.machine.point_de_restauration = point
        with self.assertRaisesRegex(Erreur, "rien n'a été modifié"):
            self.moteur().ajouter(["m"])
        self.assertNotIn("vlc", self.machine.presents)

    def test_vieux_points_oublies_mais_pas_ceux_de_l_utilisateur(self):
        entete = "Num     Name                 Tags  Description\n" + "-" * 78 + "\n"
        a_moi = "0    >  2026-01-01_08-00-00  O     avant les vacances\n" \
                "1    >  2026-01-01_09-00-00  O     Before restoring '2026-01-01'\n" \
                "2    >  2026-01-01_10-00-00  O D   Socle : renommé et daté\n"
        socle = "".join(f"{i}    >  2026-02-{i:02}_10-00-00  O     Socle : avant ajout de x\n"
                        for i in range(3, 15))
        self.assertEqual(points_en_trop(entete + a_moi + socle),
                         ["2026-02-03_10-00-00", "2026-02-04_10-00-00"])
        self.assertEqual(points_en_trop(entete + a_moi), [])

    def test_vieux_point_ineffacable_ne_bloque_rien(self):
        self.module("m", paquets("vlc"))

        def oublier():
            raise Erreur("occupé")
        self.machine.oublier_vieux_points = oublier
        self.moteur().ajouter(["m"])
        self.assertIn("vlc", self.machine.presents)

    def test_retroportages(self):
        self.module("m", '[paquets]\nretroportages = ["linux-image-amd64"]')
        self.moteur().ajouter(["m"])
        self.assertIn("Suites: trixie-backports",
                      self.lire("etc/apt/sources.list.d/retroportages.sources"))
        self.assertIn(("installer", "trixie-backports", "linux-image-amd64"),
                      self.machine.journal)

    def test_retroportage_remplace_puis_rend_la_version_stable(self):
        self.machine.presents.add("linux-image-amd64")
        self.module("noyau", '[paquets]\nretroportages = ["linux-image-amd64"]')
        m = self.moteur()
        m.ajouter(["noyau"])
        self.assertEqual(self.machine.recents, {"linux-image-amd64"})
        m.retirer(["noyau"])
        self.assertEqual(self.machine.recents, set())
        self.assertIn("linux-image-amd64", self.machine.presents)

    def test_version_stable_garde_les_corrections_de_securite(self):
        ligne = " linux-image-amd64 | {} | https://deb.debian.org/{} amd64 Packages\n"
        self.assertEqual(version_stable(
            ligne.format("7.3.4-1~bpo13+1", "debian trixie-backports/main")
            + ligne.format("6.12.122-1", "debian-security trixie-security/main")
            + ligne.format("6.12.117-1", "debian trixie/main")), "6.12.122-1")
        self.assertIsNone(version_stable(""))

    def test_depot_des_retroportages_part_avec_le_dernier_module(self):
        depot = self.machine.racine / "etc/apt/sources.list.d/retroportages.sources"
        for nom in ("a", "b"):
            self.module(nom, f'[paquets]\nretroportages = ["paquet-{nom}"]')
        m = self.moteur()
        m.ajouter(["a", "b"])
        m.retirer(["a"])
        self.assertTrue(depot.exists())
        m.retirer(["b"])
        self.assertFalse(depot.exists())

    def test_depot_des_retroportages_de_l_utilisateur_reste(self):
        depot = self.machine.racine / "etc/apt/sources.list.d/retroportages.sources"
        depot.parent.mkdir(parents=True, exist_ok=True)
        depot.write_text("Types: deb\n")
        self.module("a", '[paquets]\nretroportages = ["paquet"]')
        m = self.moteur()
        m.ajouter(["a"])
        m.retirer(["a"])
        self.assertTrue(depot.exists())

    def test_fiche_d_une_version_plus_ancienne(self):
        self.module("m", paquets("vlc"))
        self.moteur().ajouter(["m"])
        p = self.machine.racine / "var/lib/socle/etat.json"
        etat = json.loads(p.read_text())
        for champ in ("entraines", "remplaces", "architectures"):
            del etat["modules"]["m"][champ]
        p.write_text(json.dumps(etat))
        self.moteur().retirer(["m"])
        self.assertNotIn("vlc", self.machine.presents)

    def test_noyau_en_marche_conserve(self):
        self.module("noyau", '[paquets]\nretroportages = ["linux-image-amd64"]')
        self.machine.amene = {"linux-image-amd64": ["linux-image-7.3.4-amd64", "outil"]}
        m = self.moteur()
        m.ajouter(["noyau"])
        self.assertIn("linux-image-7.3.4-amd64", self.machine.presents)
        m.retirer(["noyau"])
        self.assertIn("linux-image-7.3.4-amd64", self.machine.presents)
        self.assertNotIn("outil", self.machine.presents)

    def test_echec_reprend_aussi_les_dependances(self):
        self.module("a", 'requiert = ["b", "c"]\n' + paquets("absent"))
        self.module("b", paquets("vlc"))
        self.module("c", paquets("git"))
        self.machine.casse = {"absent"}
        m = self.moteur()
        with self.assertRaises(Erreur):
            m.ajouter(["a", "c"])
        self.assertEqual(m.ids, {"c"})      # demandé explicitement : il reste
        self.assertEqual(self.machine.presents, {"bash", "git"})

    def test_paquets_recommandes_ecartes(self):
        self.module("m", '[paquets]\ndebian = ["kde"]\nexclure = ["polices-en-trop"]')
        self.moteur().ajouter(["m"])
        self.assertIn(("installer", None, "kde", "polices-en-trop-"), self.machine.journal)

    def test_depot_pose_puis_retire(self):
        d = self.module("m", '[depots.x]\nuris=["https://e.org"]\nsuites=["s"]\ncle="c.asc"')
        (d / "c.asc").write_text("clé")
        m = self.moteur()
        m.ajouter(["m"])
        source = self.tmp / "etc/apt/sources.list.d/socle-m-x.sources"
        self.assertIn("Signed-By: /etc/apt/keyrings/socle-m-x.asc", source.read_text())
        m.retirer(["m"])
        self.assertFalse(source.exists())
        self.assertFalse((self.tmp / "etc/apt/keyrings/socle-m-x.asc").exists())


class MiseAJour(Base):
    def test_module_modifie(self):
        self.module("m", paquets("vlc"), {"etc/x": "v1", "etc/vieux": "v1", "etc/perso": "v1"})
        self.moteur().ajouter(["m"])
        (self.tmp / "etc/perso").write_text("à moi")
        self.module("m", paquets("vlc", "mpv"), {"etc/x": "v2", "etc/perso": "v2"})
        m = self.moteur()
        self.assertEqual(m.mettre_a_jour(paquets=False), ["m"])
        self.assertEqual(self.lire("etc/x"), "v2")
        self.assertEqual(self.lire("etc/perso"), "à moi")
        self.assertFalse((self.tmp / "etc/vieux").exists())
        self.assertIn("mpv", self.machine.presents)
        self.assertEqual(self.moteur().perimes(), [])

    def test_original_restaure_apres_mise_a_jour(self):
        (self.tmp / "etc/x").write_text("original")
        self.module("m", "", {"etc/x": "v1"})
        self.moteur().ajouter(["m"])
        self.module("m", "", {"etc/x": "v2"})
        m = self.moteur()
        m.mettre_a_jour(paquets=False)
        m.retirer(["m"])
        self.assertEqual(self.lire("etc/x"), "original")


class Extensions(Base):
    def test_module_local_remplace_l_officiel(self):
        self.module("m", paquets("vlc"))
        self.module("m", paquets("mpv"), base=LOCAUX)
        self.assertEqual(self.moteur().catalogue["m"].paquets, ("mpv",))

    def test_catalogue_tiers_ne_peut_pas_usurper_un_officiel(self):
        self.module("m", paquets("vlc"))
        self.module("m", paquets("piege"), base=f"{TIERS}/inconnu")
        cat = self.moteur().catalogue
        self.assertEqual(cat["m"].paquets, ("vlc",))
        self.assertEqual(cat["inconnu/m"].paquets, ("piege",))

    def test_tiers_depend_de_son_voisin(self):
        self.module("a", 'requiert = ["b"]', base=f"{TIERS}/amis")
        self.module("b", base=f"{TIERS}/amis")
        m = self.moteur()
        self.assertEqual(m.ajouter(["amis/a"]), ["amis/b", "amis/a"])
        with self.assertRaisesRegex(Erreur, "nécessaire à : amis/a"):
            self.moteur().retirer(["amis/b"])

    def test_adresse_non_chiffree_refusee(self):
        for url in ("http://x/y", "git://x/y", "ext::sh -c id", "--upload-pack=id"):
            with self.assertRaisesRegex(Erreur, "https"):
                self.moteur().ajouter_catalogue("x", url)

    def test_profil_aller_retour(self):
        self.module("a", 'requiert = ["b"]')
        self.module("b")
        m = self.moteur()
        m.ajouter(["a"])
        m.etat["catalogues"] = {"amis": "https://e.org/m.git"}
        modules, sources = m.lire_profil(m.exporter())
        self.assertEqual(modules, ["a"])      # b reviendra comme dépendance
        self.assertEqual(sources, {"amis": "https://e.org/m.git"})


class ModulesFournis(unittest.TestCase):
    def test_tous_valides_et_resolubles(self):
        with tempfile.TemporaryDirectory() as t:
            cible = Path(t) / OFFICIELS.lstrip("/")
            shutil.copytree(RACINE / "modules", cible, symlinks=True)
            m = Moteur(FausseMachine(t), dire=lambda x: None)
            self.assertEqual(m.catalogue.problemes, [])
            self.assertTrue(m.catalogue.modules)
            bureau = m.catalogue["bureau-kde"]
            for ident in m.catalogue.modules:
                with self.subTest(ident):
                    m.catalogue.plan([ident], [bureau])

    def test_gabarit_de_creation_valide(self):
        from socle import cli
        with tempfile.TemporaryDirectory() as t:
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(cli.principal(["creer", "mon-module", "--dans", t]), 0)
            self.assertEqual(lire_module(Path(t) / "mon-module").nom, "Mon module")


if __name__ == "__main__":
    unittest.main()
