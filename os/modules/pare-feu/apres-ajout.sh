#!/bin/sh
# firewalld a démarré avec ses réglages d'usine, avant que les nôtres arrivent.
set -e
if systemctl is-active --quiet firewalld; then firewall-cmd --reload; fi
