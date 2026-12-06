@echo off
title AURUM NEWS - Servidor Local
color 0E
echo ============================================================
echo   AURUM NEWS - The Gold Standard in Global Journalism
echo   Iniciando servidor local en http://localhost:3000
echo ============================================================
echo.

if not exist node_modules (
    echo [INFO] Instalando dependencias por primera vez...
    call npm install
    echo.
)

echo [OK] Abriendo navegador en http://localhost:3000 ...
start "" http://localhost:3000
node server.js
pause