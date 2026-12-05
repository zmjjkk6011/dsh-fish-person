@echo off
setlocal
chcp 65001 >nul
echo ============================================
echo  push dsh-fish-person to GitHub (from file)
echo ============================================
echo.
if not exist "%~dp0pat.txt" (
  echo  pat.txt not found.
  echo.
  echo  1. open Notepad
  echo  2. paste your GitHub token ^(ghp_...^) as ONE line
  echo  3. save as: %~dp0pat.txt
  echo  4. run this file again
  echo.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0publish.ps1" -PatFile "%~dp0pat.txt"
echo.
echo --------------------------------------------
echo  log: publish.log   (pat.txt is deleted after success)
echo --------------------------------------------
pause
