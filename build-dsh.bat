@echo off
call "%~dp0build.bat" dsh %*
exit /b %errorlevel%
