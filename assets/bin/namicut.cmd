@echo off
rem Runs the NamiCut agent command with the app's own Node runtime; no separate Node install needed.
setlocal
set ELECTRON_RUN_AS_NODE=1
"%~dp0..\..\NamiCut.exe" "%~dp0..\cli.cjs" %*
