# ioBroker.mumble-server

[English](README.md) · [Deutsch](README.de.md)

Mumble-Server in ioBroker überwachen. Der Adapter zeigt Kanäle, aktive Sitzungen und Nutzerereignisse und bietet optionale Moderationsaktionen.

Der Adapter liest die offizielle Ice-Schnittstelle von Mumble und zeigt die Daten in einem eigenen Reiter in der Admin-Seitenleiste. Die optionale UDP-Abfrage ergänzt Antwortzeit, maximale Nutzerzahl und Bandbreitenlimit. Jede Adapterinstanz überwacht einen virtuellen Mumble-Server.

## Funktionen

- Serverstatus, Mumble-Version und Laufzeit des virtuellen Servers.
- Kanalbaum mit direkter Belegung und Filter für belegte Kanäle samt ihren übergeordneten Kanälen.
- Durchsuchbare Sitzungsliste mit Kanal, Verbindungsdauer, Clientversion und TCP- oder UDP-Ping.
- Beitritte, Abgänge und Kanalwechsel. Die letzten 100 Ereignisse bleiben in ioBroker gespeichert.
- Optionale Moderation zum Verschieben, serverseitigen Stummschalten, Aufheben der Stummschaltung und Trennen einer Sitzung.
- Englische und deutsche Admin-Oberfläche mit hellem und dunklem Design. Die Oberfläche folgt der Sprache von ioBroker Admin und verwendet standardmäßig Englisch.

Der Adapter erkennt Änderungen durch regelmäßige Abfragen. Sitzungen, die zwischen zwei Abfragen beginnen und enden, können dabei entgehen. Nach dem Start, einem erkannten Serverneustart oder einer fehlgeschlagenen Abfrage dient der erste erfolgreiche Abruf als neuer Ausgangspunkt. Die entsprechenden States enthalten Mumble-Nutzernamen und Kanalnamen. Client-IP-Adressen, Kommentare, Zertifikate und Chatinhalte werden dort nicht gespeichert.

## Installation

Voraussetzungen sind **Node.js ab 22.16**, js-controller ab 6.0.11 und Admin ab 8.3.11. Die Ice-Anbindung verwendet das Slice-Schema von Mumble 1.5 und 1.6.

1. Aktiviere in ioBroker Admin den Expertenmodus und installiere den Adapter über die benutzerdefinierte URL `https://github.com/EvilEls/ioBroker.mumble-server`.
2. Lege eine Instanz an und konfiguriere sie vor dem Aktivieren.

## Konfiguration

Aktiviere die Ice-Schnittstelle in Mumble und stelle sicher, dass sie vom ioBroker-Host erreichbar ist. Richte für die Überwachung einen Ice-Leseschlüssel ein. [Offizielle Mumble-Ice-Anleitung](https://www.mumble.info/documentation/mumble-server/scripting/ice/server-setup/)

| Einstellung | Standard | Beschreibung |
|---|---|---|
| Ice-Host | `127.0.0.1` | Vom ioBroker-Host erreichbarer Ice-Endpunkt. |
| Ice-Port | `6502` | Port auf dem konfigurierten Ice-Host. |
| Virtuelle Server-ID | `1` | Ice-ID des überwachten Servers. |
| Ice-Leseschlüssel | Leer | Wert von `icesecretread` auf dem Server. ioBroker speichert ihn verschlüsselt. |
| Moderationsaktionen aktivieren | Aus | Blendet die Sitzungsaktionen in der Übersicht ein. |
| Separater Ice-Schreibschlüssel | Leer | Eigener `icesecretwrite`-Wert für die Moderation. ioBroker speichert ihn verschlüsselt. |
| Abfrageintervall | 15 Sekunden | Einstellbar von 5 bis 300 Sekunden. |
| Mumble-Host | Leer | Aktiviert die optionale UDP-Abfrage, sobald ein Host eingetragen ist. |
| Mumble-UDP-Port | `64738` | UDP-Port von Mumble. Der Server muss auf UDP-Statusabfragen antworten. |

Nach dem Aktivieren der Instanz findest du **Mumble-Server** in der Admin-Seitenleiste. Die Verbindungsanzeige zeigt, ob Ice antwortet. Wenn Ice vorübergehend ausfällt, kann eine erfolgreiche UDP-Abfrage weiterhin Serverstatus und Nutzerzahl liefern.

### Sitzungen moderieren

1. Konfiguriere auf dem Mumble-Server unterschiedliche Werte für `icesecretread` und `icesecretwrite`.
2. Aktiviere in den Instanzeinstellungen **Moderationsaktionen aktivieren**, trage den **separaten Ice-Schreibschlüssel** ein und speichere.
3. Öffne **Mumble-Server → Aktive Sitzungen** und wähle neben dem Nutzer **Sitzung verwalten**. Wähle die Aktion und führe sie aus. Eine serverseitige Stummschaltung kannst du im selben Dialog wieder aufheben. Das Trennen beendet die aktuelle Sitzung.

Vor der Aktion prüft der Adapter die Sitzung und gegebenenfalls den Zielkanal erneut. Die Überwachung verwendet weiterhin den Leseschlüssel. ioBroker Admin prüft für Moderationsanfragen die Berechtigung `other.sendto`. Vergib sie bei aktivierter Moderation nur an vertrauenswürdige Konten und beschränke den Zugriff auf den Ice-Endpunkt auf vertrauenswürdige Hosts.

## ioBroker-States

| Unter `mumble-server.0` | Inhalt |
|---|---|
| `info.connection`, `info.lastPoll`, `info.lastError` | Ice-Verbindungsstatus, Zeitpunkt der letzten Abfrage und letzter Ice-Fehler. |
| `server.running`, `server.version`, `server.uptimeSeconds` | Serverstatus, Mumble-Version und Laufzeit des virtuellen Servers in Sekunden. |
| `server.udpReachable`, `server.pingMs`, `server.bandwidthLimit` | Optionale UDP-Erreichbarkeit, Antwortzeit in Millisekunden und Bandbreitenlimit je Nutzer in Bit/s. |
| `users.online`, `users.max`, `users.sessions` | Anzahl verbundener Sitzungen, per UDP gemeldete Kapazität und Sitzungen als JSON. Bots können mitzählen. |
| `channels.list` | Kanäle als JSON mit übergeordnetem Kanal, verknüpften Kanälen, Kennzeichen für temporäre Kanäle und direkter Belegung. |
| `events.lastEvent`, `events.recent` | Letztes Ereignis und bis zu 100 aktuelle Ereignisse. Die Typen sind `user.joined`, `user.left` und `user.moved`. |
| `info.dashboard` | Zusammengefasste Daten als JSON für Admin oder eigene Visualisierungen. |

Fehlende Messwerte erhalten den Wert `null`. Bei aktiver Ice-Verbindung basiert die Nutzerzahl auf den aktuellen Sitzungen. Bei einem Verbindungsfehler werden die Listen aktiver Sitzungen und Kanäle geleert. Die Ereignisliste bleibt erhalten.

## Entwicklung

`npm test` prüft die Datenaufbereitung und verwendet lokale UDP- und Ice-TCP-Testserver. Nach Änderungen an der Slice-Definition erzeugt `npm run generate:ice` die Anbindung neu. Sie liegt bereits generiert im Repository, damit die Installation in ioBroker keinen Slice-Compiler benötigt.

Der Adapter steht unter der MIT-Lizenz. Für den Slice-Auszug gilt die [Mumble-Lizenz](lib/slice/MUMBLE-LICENSE). Die ZeroC-Ice-Laufzeit ist eine separate npm-Abhängigkeit.
