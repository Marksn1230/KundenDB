@echo off
setlocal
title Kundenraum - Serverassistent
echo.
echo    Kundenraum    /    Serverassistent
echo.
echo    1   Bisheriger Server - Backup erstellen
echo    2   Neuer Server - Backup importieren oder neu installieren
echo.
echo    Halte das Fenster offen und oeffne den persoenlichen Link im Browser.
echo    SSH und sudo koennen nach deinem Passwort fragen.
echo.
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -Command ^
  "$ErrorActionPreference='Stop'; $ssh=Join-Path $env:SystemRoot 'System32\OpenSSH\ssh.exe'; if (!(Test-Path -LiteralPath $ssh)) {throw 'Bitte den Windows OpenSSH-Client installieren.'};" ^
  "$mode=Read-Host 'Auswahl (1/2)'; if ($mode -notin '1','2') {throw 'Bitte 1 oder 2 eingeben.'};" ^
  "$target=Read-Host 'SSH-Zugang (Benutzer@Server-IP)'; if ($target -cnotmatch '^[a-zA-Z0-9_][a-zA-Z0-9_.-]*@[a-zA-Z0-9][a-zA-Z0-9.:-]*$') {throw 'Bitte Benutzer@Server-IP eingeben.'};" ^
  "$port=Read-Host 'SSH-Port (Enter fuer 22)'; if (!$port) {$port='22'}; if ($port -notmatch '^[0-9]{1,5}$' -or [int]$port -lt 1 -or [int]$port -gt 65535) {throw 'Ungueltiger Port.'};" ^
  "$cmd='cd /opt/kundenraum/kundenverwaltung/kundenverwaltung && sudo python3 -IB scripts/first-start/server.py'; if ($mode -eq '1') {$cmd+=' --export'};" ^
  "& $ssh -tt -o ExitOnForwardFailure=yes -o ForwardAgent=no -L 127.0.0.1:17653:127.0.0.1:17653 -p $port $target $cmd; exit $LASTEXITCODE"
echo.
pause
