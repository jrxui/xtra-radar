@echo off
setlocal
cd /d "%~dp0"
title XtraRadar - Radar 100 Produk Komisi XTRA
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo Node.js belum terpasang atau belum masuk PATH.
  echo Pasang Node.js 20 atau lebih baru dari https://nodejs.org lalu jalankan lagi file ini.
  echo.
  pause
  exit /b 1
)
echo.
echo  Menjalankan XtraRadar di http://localhost:8787 ...
echo  Browser akan terbuka otomatis. Biarkan jendela ini tetap terbuka.
echo  Tekan Ctrl+C untuk menghentikan server.
echo.
start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Milliseconds 1400; Start-Process 'http://localhost:8787/'"
node server.js
echo.
echo Server berhenti.
pause
