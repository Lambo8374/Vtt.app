import QtQuick 2.15
import calamares.slideshow 1.0

Presentation {
    id: presentation

    function onActivate() { minuteur.start() }
    function onLeave() { minuteur.stop() }

    Timer {
        id: minuteur
        interval: 12000
        repeat: true
        onTriggered: presentation.goToNextSlide()
    }

    Slide {
        anchors.fill: parent
        Rectangle { anchors.fill: parent; color: "#f7f1e1" }
        Text {
            anchors.centerIn: parent
            width: parent.width * 0.7
            wrapMode: Text.WordWrap
            horizontalAlignment: Text.AlignHCenter
            font.pointSize: 16
            color: "#16303f"
            text: "À la fin, retire la clé USB pendant le redémarrage : sinon le PC risque de repartir dessus. Le Centre Socle s'ouvrira ensuite pour choisir tes modules."
        }
    }
    Slide {
        anchors.fill: parent
        Rectangle { anchors.fill: parent; color: "#f7f1e1" }
        Text {
            anchors.centerIn: parent
            width: parent.width * 0.7
            wrapMode: Text.WordWrap
            horizontalAlignment: Text.AlignHCenter
            font.pointSize: 16
            color: "#16303f"
            text: "Un module ajouté se retire de la même façon : le système revient à son état d'avant."
        }
    }
}
