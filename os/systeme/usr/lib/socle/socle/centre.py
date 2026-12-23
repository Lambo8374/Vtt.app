"""Centre Socle : la fenêtre de gestion des modules.

Elle n'a aucun droit particulier. Tout passe par la commande `socle`, lancée via
pkexec, donc avec demande de mot de passe.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

from PyQt6.QtCore import QProcess, Qt
from PyQt6.QtGui import QFont, QIcon
from PyQt6.QtWidgets import (QApplication, QFrame, QHBoxLayout, QLabel, QLineEdit, QListWidget,
                             QMainWindow, QMessageBox, QPlainTextEdit, QProgressBar, QPushButton,
                             QScrollArea, QVBoxLayout, QWidget)

SOCLE = os.environ.get("SOCLE_COMMANDE", "/usr/bin/socle")
EN_DIRECT = Path("/run/live/medium").exists()
VU = Path.home() / ".config/socle/accueil-vu"
TOUS = "Tous les modules"
INSTALLES = "Installés"


def modules() -> list[dict]:
    r = subprocess.run([SOCLE, "liste", "--json"], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr.strip())
    return [m for m in json.loads(r.stdout) if not m["cache"]]


class Carte(QFrame):
    def __init__(self, module: dict, clic):
        super().__init__()
        self.setFrameShape(QFrame.Shape.StyledPanel)
        nom = QLabel(module["nom"])
        gras = QFont(nom.font())
        gras.setBold(True)
        nom.setFont(gras)
        detail = QLabel(module["description"])
        detail.setWordWrap(True)
        textes = QVBoxLayout()
        textes.addWidget(nom)
        textes.addWidget(detail)
        if module["origine"] not in ("officiel", "local"):
            textes.addWidget(QLabel(f"Catalogue tiers : {module['origine']}"))
        self.bouton = QPushButton("Retirer" if module["installe"] else "Ajouter")
        self.bouton.setMinimumWidth(110)
        self.bouton.setAccessibleName(f"{self.bouton.text()} {module['nom']}")
        self.bouton.clicked.connect(lambda: clic(module))
        if module["installe"] and module["protege"]:
            self.bouton.setText("Indispensable")
            self.bouton.setEnabled(False)
        ligne = QHBoxLayout(self)
        ligne.addLayout(textes, 1)
        ligne.addWidget(self.bouton, 0, Qt.AlignmentFlag.AlignVCenter)


class Centre(QMainWindow):
    def __init__(self):
        super().__init__()
        self.setWindowTitle("Centre Socle")
        self.setWindowIcon(QIcon.fromTheme("socle"))
        self.resize(940, 660)
        self.modules: list[dict] = []
        self.processus: QProcess | None = None

        self.categories = QListWidget()
        self.categories.setFixedWidth(200)
        self.categories.setAccessibleName("Catégories")
        self.categories.currentTextChanged.connect(self.afficher)
        self.recherche = QLineEdit(placeholderText="Rechercher un module")
        self.recherche.setClearButtonEnabled(True)
        self.recherche.textChanged.connect(self.afficher)
        self.liste = QScrollArea(widgetResizable=True)
        self.liste.setFrameShape(QFrame.Shape.NoFrame)

        self.etat = QLabel()
        self.etat.setWordWrap(True)
        self.barre = QProgressBar()
        self.barre.setRange(0, 0)
        self.barre.hide()
        self.journal = QPlainTextEdit(readOnly=True)
        self.journal.setMaximumBlockCount(5000)
        self.journal.setFixedHeight(150)
        self.journal.hide()
        self.detail = QPushButton("Détails", checkable=True)
        self.detail.toggled.connect(self.journal.setVisible)
        self.maj = QPushButton("Mettre à jour le système")
        self.maj.clicked.connect(lambda: self.lancer(["maj", "--oui"], "Mise à jour du système"))

        gauche = QVBoxLayout()
        gauche.addWidget(self.categories)
        gauche.addWidget(self.maj)
        droite = QVBoxLayout()
        droite.addWidget(self.recherche)
        droite.addWidget(self.liste, 1)
        haut = QHBoxLayout()
        haut.addLayout(gauche)
        haut.addLayout(droite, 1)
        bas = QHBoxLayout()
        bas.addWidget(self.etat, 1)
        bas.addWidget(self.barre)
        bas.addWidget(self.detail)
        tout = QWidget()
        page = QVBoxLayout(tout)
        page.addLayout(haut, 1)
        page.addLayout(bas)
        page.addWidget(self.journal)
        self.setCentralWidget(tout)
        if EN_DIRECT:
            self.etat.setText("Mode essai : ce que tu ajoutes ici disparaîtra au redémarrage.")
        self.recharger()

    def recharger(self) -> None:
        try:
            self.modules = modules()
        except (RuntimeError, OSError, ValueError) as e:
            QMessageBox.critical(self, "Centre Socle", f"Impossible de lire les modules.\n\n{e}")
            return
        courante = self.categories.currentItem().text() if self.categories.currentItem() else TOUS
        noms = [TOUS, INSTALLES, *sorted({m["categorie"] for m in self.modules})]
        self.categories.blockSignals(True)
        self.categories.clear()
        self.categories.addItems(noms)
        self.categories.setCurrentRow(noms.index(courante) if courante in noms else 0)
        self.categories.blockSignals(False)
        self.afficher()

    def afficher(self) -> None:
        categorie = self.categories.currentItem().text() if self.categories.currentItem() else TOUS
        mots = self.recherche.text().casefold().split()
        contenu = QWidget()
        pile = QVBoxLayout(contenu)
        self.cartes = []
        for m in self.modules:
            if categorie == INSTALLES and not m["installe"]:
                continue
            if categorie not in (TOUS, INSTALLES) and m["categorie"] != categorie:
                continue
            texte = f"{m['nom']} {m['description']} {m['id']}".casefold()
            if all(mot in texte for mot in mots):
                carte = Carte(m, self.basculer)
                self.cartes.append(carte)
                pile.addWidget(carte)
        if not self.cartes:
            pile.addWidget(QLabel("Aucun module ne correspond."))
        pile.addStretch(1)
        self.liste.setWidget(contenu)
        contenu.setEnabled(self.processus is None)

    def basculer(self, module: dict) -> None:
        verbe = "retirer" if module["installe"] else "ajouter"
        r = subprocess.run([SOCLE, verbe, "--simuler", module["id"]], capture_output=True, text=True)
        if r.returncode:
            message = (r.stderr or r.stdout).strip().removeprefix("Erreur : ")
            QMessageBox.warning(self, module["nom"], message)
            return
        question = QMessageBox(self)
        question.setWindowTitle(module["nom"])
        question.setText(f"{verbe.capitalize()} « {module['nom']} » ?")
        question.setInformativeText(r.stdout.strip())
        oui = question.addButton(verbe.capitalize(), QMessageBox.ButtonRole.AcceptRole)
        question.addButton("Annuler", QMessageBox.ButtonRole.RejectRole)
        question.exec()
        if question.clickedButton() is oui:
            nom = "Ajout" if verbe == "ajouter" else "Retrait"
            self.lancer([verbe, "--oui", module["id"]], f"{nom} de « {module['nom']} »")

    def lancer(self, args: list[str], titre: str) -> None:
        self.titre = titre
        self.journal.clear()
        self.etat.setText(f"{titre} en cours...")
        self.barre.show()
        p = QProcess(self)
        p.setProcessChannelMode(QProcess.ProcessChannelMode.MergedChannels)
        p.readyReadStandardOutput.connect(self.lire)
        p.finished.connect(self.fini)
        p.errorOccurred.connect(self.rate)
        self.processus = p
        self.liste.widget().setEnabled(False)
        self.maj.setEnabled(False)
        self.reste = b""
        p.start("pkexec", [SOCLE, *args])

    def lire(self) -> None:
        # Un paquet de données peut couper une ligne, ou une lettre accentuée.
        self.reste += bytes(self.processus.readAllStandardOutput())
        *lignes, self.reste = self.reste.replace(b"\r", b"\n").split(b"\n")
        self.ecrire(lignes)

    def ecrire(self, lignes: list[bytes]) -> None:
        for ligne in lignes:
            if ligne.strip():
                self.journal.appendPlainText(ligne.decode("utf-8", "replace"))

    def rate(self, erreur) -> None:
        if erreur == QProcess.ProcessError.FailedToStart:
            self.journal.appendPlainText("Erreur : pkexec ne se lance pas")
            self.fini(1)

    def fini(self, code: int, *_) -> None:
        self.ecrire([self.reste])
        self.processus = None
        self.barre.hide()
        self.maj.setEnabled(True)
        if code == 0:
            self.etat.setText(f"{self.titre} : terminé.")
        elif code == 126:   # l'utilisateur a fermé la demande de mot de passe
            self.etat.setText(f"{self.titre} : annulé.")
        else:
            erreurs = [l for l in self.journal.toPlainText().splitlines() if l.startswith("Erreur : ")]
            self.etat.setText(erreurs[-1] if erreurs else f"{self.titre} : échec, voir les détails.")
            self.detail.setChecked(True)
        self.recharger()

    def closeEvent(self, e) -> None:
        # Fermer la fenêtre couperait apt en plein travail.
        if self.processus:
            QMessageBox.information(self, "Centre Socle", "Une opération est en cours, patiente un peu.")
            e.ignore()


def accueil_essai() -> None:
    """Première fenêtre vue en démarrant sur la clé USB."""
    b = QMessageBox()
    b.setWindowTitle("Bienvenue")
    b.setWindowIcon(QIcon.fromTheme("socle"))
    b.setText("Tu essaies Socle depuis la clé USB.")
    b.setInformativeText("Rien n'est encore écrit sur ce PC. Vérifie que le Wi-Fi, le son et "
                         "l'écran fonctionnent, puis installe quand tu veux depuis le menu.")
    installer = b.addButton("Installer sur ce PC", QMessageBox.ButtonRole.AcceptRole)
    b.addButton("Essayer d'abord", QMessageBox.ButtonRole.RejectRole)
    b.exec()
    if b.clickedButton() is installer:
        subprocess.Popen(["/usr/bin/socle-installer"], start_new_session=True)


def principal() -> int:
    app = QApplication(sys.argv)
    app.setApplicationName("Centre Socle")
    app.setDesktopFileName("socle-centre")
    if "--accueil" in sys.argv:
        if EN_DIRECT:
            accueil_essai()
            return 0
        if VU.exists():
            return 0
        VU.parent.mkdir(parents=True, exist_ok=True)
        VU.touch()
    fenetre = Centre()
    fenetre.show()
    return app.exec()
