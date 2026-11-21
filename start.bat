@echo off
chcp 65001 >nul
echo.
echo ========================================
echo    אישורטאבו - הפעלת שרת לטסט
echo ========================================
echo.
echo מתחיל את השרת...
echo פתח בדפדפן: http://localhost:3000
echo.
echo לעצירה: לחץ Ctrl+C
echo ========================================
echo.
cd /d "%~dp0"
rem Local test run on this computer (the live server sets its own values)
set NODE_ENV=development
node server.js
pause
