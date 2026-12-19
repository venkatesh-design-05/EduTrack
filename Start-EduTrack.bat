@echo off
cd /d "%~dp0"
title EduTrack Server (http://localhost:3000)
echo Starting EduTrack at http://localhost:3000 ...
echo Keep this window open while using EduTrack. Press Ctrl+C to stop.
start "" http://localhost:3000
node server.js
pause
