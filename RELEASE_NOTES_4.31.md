# MeshCom App 4.31 – Release Notes

Changes since 4.30 (25.10.2026). Four versions: English short, English detailed, Deutsch kurz, Deutsch ausführlich.

---

# English – short

- **AppLink (LAN):** connect to the node over WiFi/Ethernet instead of Bluetooth. Bluetooth / LAN switch in the Connect tab, network search (mDNS), saved LAN nodes, "Use over LAN" for a Bluetooth node, auto reconnect.
- **Security:** LAN passwords and BLE PINs are kept in an encrypted database. The app asks for the PIN when the node rejects the connection.
- **Android:** Bluetooth works without location on Android 12 and newer; foreground service with a notification keeps the connection while the app is in the background.
- **Firmware 4.40 a / 4.41 a:** battery charge state, UV and wind sensors, sensor failures shown as such, Board LEDs, Display, Buzzer, position precision, unset altitude, WiFi TX power, INA226 improvements.
- **Settings:** new gateway server PA (Netherlands, HAMNET only); new cards Node Password, Position and GPS, KISS Interface; "User Buttons" renamed to "Node Functions"; reordered sections.
- **New boards:** FakeTec V4, EBYTE EoRa-S3, KFR-LR2012 V1.
- **Fixes:** long chat messages, lost messages in bursts, white screen on incomplete firmware data, Info tab refresh (1 s after opening, then every 3.5 s), several database and LAN search fixes.
- Updated Ionic 9.1 and Capacitor 8.7, security updates.

---

# English – detailed

## AppLink: connection over the LAN
- Connect to the node over WiFi or Ethernet (AppLink, firmware 4.41 a and newer). The node needs AppLink switched on and a node password.
- A switch at the top of the Connect tab shows either the **Bluetooth** or the **LAN** view and follows the link in use.
- **Search network:** finds nodes with AppLink on (mDNS, up to 15 s), with callsign, address and board. Nodes that are not ready show an orange badge (AppLink off, No password, Not ready) with a hint how to fix it. If nothing is found, the app explains why (AppLink off, no password, RAK4631 nodes are added by address).
- **Saved LAN nodes:** stored after the first login; tap connects, the pencil edits or deletes. "Add / connect manually" with address and password.
- **"Use over LAN"** for a node connected over Bluetooth: sets a node password if none is set, turns AppLink on and connects over the LAN (or only adds it to the LAN list).
- **Auto reconnect** for the LAN link, also after a network change; a banner shows the countdown to the next try with a Cancel button.
- The link pauses cleanly in the background and resumes in the foreground.
- **AppLink button** in Node Functions (switches `--applink on/off`); switching it off over the LAN asks first, because the link ends at once.
- RAK4631: Ext. UDP and AppLink cannot run at the same time; the app warns.

## Security and connection
- LAN passwords and BLE PINs are kept in a separate **encrypted database** (key in the iOS Keychain / Android Keystore). Existing values are moved over on the first start.
- When the node rejects the connection because of a missing or wrong **BLE PIN**, the app opens the PIN dialog with the reason instead of reconnecting again and again.
- Fix: the PIN could get lost after iOS ended the app in the background, which led to endless reconnects.

## Android
- **Bluetooth without location** on Android 12 and newer (only "Nearby devices" is needed). On Android 11 and older the location is still required for the scan, with a hint why.
- **Foreground service:** while a node is connected a notification keeps the app and the connection alive in the background; it offers Disconnect and Exit.
- First start: the app waits for the notification permission before the first scan, so the Bluetooth permission is no longer denied.
- Log window stays above the Android navigation bar.

## Info tab
- Battery: **charge state** and current (e.g. "Charging +419 mA") on boards that report it (T-Beam), "No Battery" without a battery (firmware 4.40 a).
- **Sensors:** failed sensors show a dash with "sensor not responding" (firmware with VOK/VBAD); a real 0 is shown. New rows UV index, wind and gusts. Sensor chips show enabled but missing sensors in red; new chips SHT21, UV and Wind.
- **INA226:** readings in the right units, switching to V/A/W above 1000.
- Altitude "not set" when the node has no altitude.
- Refresh: first request 1 s after opening the tab, then every 3.5 s.

## Settings
- **Gateway Server**: new server "Netherlands Hamnet-PA" (HAMNET only).
- **Node Functions** (formerly "User Buttons") with the new AppLink button.
- New card **KISS Interface** after Ext. UDP Interface (KISS, TX, RxMeta, Auth).
- New card **Position and GPS** below APRS Settings: GPS and TRACK switches, Set Location - Phone GPS, Manual Location, **Position Precision** (firmware 4.41 a), Send POS and POS-Info. An empty altitude field sends "not set".
- **Node Password** as its own section (used by netconsole, KISS auth and AppLink); shows whether a password is set.
- **WiFi TX Power** for ESP32 nodes, as a collapsible sub-section of WiFi Settings.
- New cards **Display** (on/off, message wakes display, battery display) and **Board LEDs** (board LED, flash/steady, charge LED).
- **Buzzer** card (`--beep on/off`), **No foreign DMs** for Ext. UDP.
- **UV / Wind sensor**: UV sensor, anemometer, pin and wind calibration. INA226: "Send in Position Beacon", input checks as in the firmware.
- Stricter input: an empty or decimal pin or an empty temperature offset is refused, a decimal comma is accepted.
- Set Location - Phone GPS shows a popup when the location is refused or switched off. A configured node without position gets a "Node has no position" popup.
- I2C scan result shown again, one device per line.
- Sections reordered: APRS Settings, Node Time Zone, Node Password and Web UI Password.

## Heard Nodes
- A reporting gateway shows as bold "Gateway".

## Chat
- Long messages: at most 160 bytes, byte counter under the input (red when over the limit); texts of 254 bytes and more were cut before.
- Message input size fixed on iOS.

## Boards
- New: FakeTec V4, EBYTE EoRa-S3, KFR-LR2012 V1 (HWID 62-64).

## Stability
- Messages and positions arriving in a burst are no longer lost.
- Missing fields in the node data no longer cause a white screen; an error in one tab no longer takes down the whole app.
- Database startup and LAN search on Android fixed (froze or missed nodes).

## Other
- Updated Ionic 9.1 and Capacitor 8.7, security updates (vite and others).

---

# Deutsch – kurz

- **AppLink (LAN):** Verbindung zum Node über WLAN/Ethernet statt Bluetooth. Umschalter Bluetooth / LAN im Connect-Tab, Netzwerksuche (mDNS), gespeicherte LAN-Nodes, "Use over LAN" für einen Bluetooth-Node, automatisches Wiederverbinden.
- **Sicherheit:** LAN-Passwörter und BLE-PINs liegen in einer verschlüsselten Datenbank. Die App fragt nach der PIN, wenn der Node die Verbindung ablehnt.
- **Android:** Bluetooth ohne Standort ab Android 12; ein Vordergrunddienst mit Benachrichtigung hält die Verbindung, während die App im Hintergrund ist.
- **Firmware 4.40 a / 4.41 a:** Ladezustand des Akkus, UV- und Windsensor, ausgefallene Sensoren werden als solche angezeigt, Board-LEDs, Display, Buzzer, Positionsgenauigkeit, nicht gesetzte Höhe, WLAN-Sendeleistung, Verbesserungen beim INA226.
- **Settings:** neuer Gateway-Server PA (Niederlande, nur HAMNET); neue Karten Node Password, Position and GPS, KISS Interface; "User Buttons" heißt jetzt "Node Functions"; Bereiche neu geordnet.
- **Neue Boards:** FakeTec V4, EBYTE EoRa-S3, KFR-LR2012 V1.
- **Fehlerbehebungen:** lange Chat-Nachrichten, verlorene Nachrichten bei vielen gleichzeitig, weißer Bildschirm bei unvollständigen Firmware-Daten, Aktualisierung im Info-Tab (1 s nach dem Öffnen, dann alle 3,5 s), mehrere Korrekturen an Datenbank und LAN-Suche.
- Ionic 9.1 und Capacitor 8.7, Sicherheitsupdates.

---

# Deutsch – ausführlich

## AppLink: Verbindung über das LAN
- Verbindung zum Node über WLAN oder Ethernet (AppLink, ab Firmware 4.41 a). Am Node muss AppLink eingeschaltet und ein Node-Passwort gesetzt sein.
- Ein Umschalter oben im Connect-Tab zeigt entweder die **Bluetooth**- oder die **LAN**-Ansicht und folgt der aktiven Verbindung.
- **Search network:** findet Nodes mit eingeschaltetem AppLink (mDNS, bis zu 15 s) mit Rufzeichen, Adresse und Board. Nicht bereite Nodes zeigen ein oranges Kennzeichen (AppLink off, No password, Not ready) mit einem Hinweis zur Behebung. Wird nichts gefunden, erklärt die App warum (AppLink aus, kein Passwort, RAK4631-Nodes werden per Adresse hinzugefügt).
- **Gespeicherte LAN-Nodes:** werden nach dem ersten Login gespeichert; Antippen verbindet, der Stift bearbeitet oder löscht. "Add / connect manually" mit Adresse und Passwort.
- **"Use over LAN"** für einen über Bluetooth verbundenen Node: setzt ein Node-Passwort, falls keines gesetzt ist, schaltet AppLink ein und verbindet über das LAN (oder nimmt den Node nur in die LAN-Liste auf).
- **Automatisches Wiederverbinden** der LAN-Verbindung, auch nach einem Netzwechsel; ein Banner zeigt den Countdown bis zum nächsten Versuch und hat einen Cancel-Button.
- Im Hintergrund pausiert die Verbindung sauber und wird im Vordergrund fortgesetzt.
- **AppLink-Button** in Node Functions (schaltet `--applink on/off`); das Ausschalten über das LAN fragt vorher nach, weil die Verbindung sofort endet.
- RAK4631: Ext. UDP und AppLink können nicht gleichzeitig laufen, die App warnt.

## Sicherheit und Verbindung
- LAN-Passwörter und BLE-PINs liegen in einer eigenen **verschlüsselten Datenbank** (Schlüssel im iOS-Schlüsselbund bzw. Android Keystore). Vorhandene Werte werden beim ersten Start übernommen.
- Lehnt der Node die Verbindung wegen einer fehlenden oder falschen **BLE-PIN** ab, öffnet die App den PIN-Dialog mit dem Grund, statt immer wieder neu zu verbinden.
- Fehlerbehebung: Die PIN konnte verloren gehen, nachdem iOS die App im Hintergrund beendet hatte, was zu endlosen Verbindungsversuchen führte.

## Android
- **Bluetooth ohne Standort** ab Android 12 (nur "Geräte in der Nähe" ist nötig). Bis Android 11 braucht der Scan weiterhin den Standort, mit einem Hinweis warum.
- **Vordergrunddienst:** Solange ein Node verbunden ist, hält eine Benachrichtigung die App und die Verbindung im Hintergrund aktiv; sie bietet Disconnect und Exit.
- Erster Start: Die App wartet vor dem ersten Scan auf die Benachrichtigungs-Berechtigung, dadurch wird die Bluetooth-Berechtigung nicht mehr abgelehnt.
- Das Log-Fenster bleibt über der Android-Navigationsleiste.

## Info-Tab
- Akku: **Ladezustand** und Strom (z. B. "Charging +419 mA") bei Boards, die ihn melden (T-Beam), "No Battery" ohne Akku (Firmware 4.40 a).
- **Sensoren:** Ausgefallene Sensoren zeigen einen Strich mit "sensor not responding" (Firmware mit VOK/VBAD); ein echter Wert 0 wird angezeigt. Neue Zeilen UV-Index, Wind und Böen. Die Sensor-Chips zeigen eingeschaltete, aber nicht gefundene Sensoren rot; neue Chips SHT21, UV und Wind.
- **INA226:** Werte in den richtigen Einheiten, ab 1000 Umschaltung auf V/A/W.
- Höhe "not set", wenn am Node keine Höhe gesetzt ist.
- Aktualisierung: erste Abfrage 1 s nach dem Öffnen des Tabs, dann alle 3,5 s.

## Settings
- **Gateway Server**: neuer Server "Netherlands Hamnet-PA" (nur HAMNET).
- **Node Functions** (bisher "User Buttons") mit dem neuen AppLink-Button.
- Neue Karte **KISS Interface** nach Ext. UDP Interface (KISS, TX, RxMeta, Auth).
- Neue Karte **Position and GPS** unter APRS Settings: Schalter GPS und TRACK, Set Location - Phone GPS, Manual Location, **Position Precision** (Firmware 4.41 a), Send POS und POS-Info. Ein leeres Höhenfeld sendet "nicht gesetzt".
- **Node Password** als eigener Bereich (für Netconsole, KISS-Auth und AppLink); zeigt, ob ein Passwort gesetzt ist.
- **WiFi TX Power** für ESP32-Nodes, als ausklappbarer Unterbereich der WiFi Settings.
- Neue Karten **Display** (ein/aus, Nachricht weckt Display, Akkuanzeige) und **Board LEDs** (Board-LED, blinkend/dauernd, Lade-LED).
- Karte **Buzzer** (`--beep on/off`), **No foreign DMs** für Ext. UDP.
- **UV / Wind Sensor**: UV-Sensor, Anemometer, Pin und Windkalibrierung. INA226: "Send in Position Beacon", Eingabeprüfung wie in der Firmware.
- Strengere Eingaben: Ein leerer oder dezimaler Pin und ein leerer Temperatur-Offset werden abgelehnt, ein Dezimalkomma wird akzeptiert.
- Set Location - Phone GPS zeigt ein Popup, wenn der Standort verweigert oder ausgeschaltet ist. Ein konfigurierter Node ohne Position bekommt das Popup "Node has no position".
- Das Ergebnis des I2C-Scans wird wieder angezeigt, ein Gerät pro Zeile.
- Bereiche neu geordnet: APRS Settings, Node Time Zone, Node Password und Web UI Password.

## Heard Nodes
- Ein meldendes Gateway erscheint als fettes "Gateway".

## Chat
- Lange Nachrichten: höchstens 160 Bytes, Byte-Zähler unter dem Eingabefeld (rot über dem Limit); Texte ab 254 Bytes wurden vorher abgeschnitten.
- Größe des Eingabefelds auf iOS korrigiert.

## Boards
- Neu: FakeTec V4, EBYTE EoRa-S3, KFR-LR2012 V1 (HWID 62-64).

## Stabilität
- Nachrichten und Positionen, die in schneller Folge ankommen, gehen nicht mehr verloren.
- Fehlende Felder in den Node-Daten führen nicht mehr zu einem weißen Bildschirm; ein Fehler in einem Tab legt nicht mehr die ganze App lahm.
- Datenbankstart und LAN-Suche unter Android korrigiert (hing bzw. fand Nodes nicht).

## Sonstiges
- Ionic 9.1 und Capacitor 8.7, Sicherheitsupdates (vite und andere).
