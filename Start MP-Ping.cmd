@echo off
cd /d "%~dp0"
set "HOST=127.0.0.1"
set "PORT=5502"
echo Open http://127.0.0.1:5502/ in your browser.
call npm.cmd start
if errorlevel 1 pause
