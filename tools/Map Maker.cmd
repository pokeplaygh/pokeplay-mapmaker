@echo off
rem PokePlay Map Maker: double-click to open. Keep this window open while you work;
rem press a key here when you are done to switch it off again.
title PokePlay Map Maker
echo.
echo   PokePlay Map Maker
echo   ------------------
wsl -d Ubuntu bash -lc "bash ~/projects/pokenexus/tools/mapmaker.sh start"
if errorlevel 1 (
  echo.
  echo   Something went wrong starting it. Press a key to close.
  pause >nul
  exit /b 1
)
start "" "http://localhost:5173/mapmaker.html"
echo.
echo   The editor is open in your browser. Your maps save straight into the game files
echo   (with a backup of every earlier version).
echo.
echo   Press any key here when you are done to switch the Map Maker off.
pause >nul
wsl -d Ubuntu bash -lc "bash ~/projects/pokenexus/tools/mapmaker.sh stop"
