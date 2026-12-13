@echo off
setlocal enabledelayedexpansion

echo ==================================================
echo Antigravity Plugin Manager Multi-Target Build
echo ==================================================

set TARGET=%1
if "%TARGET%"=="" set TARGET=vsix

if not exist dist mkdir dist

if "%TARGET%"=="all" goto BUILD_EXT
if "%TARGET%"=="vsix" goto BUILD_EXT
if "%TARGET%"=="ide" goto BUILD_EXT
if "%TARGET%"=="ext" goto BUILD_EXT
if "%TARGET%"=="desktop" goto BUILD_DESKTOP
if "%TARGET%"=="electron" goto BUILD_DESKTOP
if "%TARGET%"=="dsh" goto BUILD_DSH

echo [ERROR] Unknown build target: %TARGET%
echo Usage:
echo   build.bat           - Build IDE extension (.vsix)
echo   build.bat ide       - Build IDE extension (.vsix) [or run build-ide.bat]
echo   build.bat desktop   - Build Electron Desktop (.exe / portable) [or run build-desktop.bat]
echo   build.bat dsh       - Build DeepSeek Harness standalone npm plugin (.tgz) [or run build-dsh.bat]
echo   build.bat vsix      - Build IDE extension (vsix alias)
echo   build.bat all       - Build all 3 targets (IDE Extension + Desktop + DSH Plugin)
echo.
echo Shortcuts:
echo   build-all.bat       - Direct shortcut to build all 3 targets (.vsix + Desktop + DSH .tgz)
echo   build-ide.bat       - Direct shortcut for IDE extension build (.vsix)
echo   build-desktop.bat   - Direct shortcut for Desktop build (.exe / dist-win-unpacked)
echo   build-dsh.bat       - Direct shortcut for DeepSeek Harness plugin build (client.js + vendor/ + .tgz)
exit /b 1

:BUILD_EXT
echo.
echo [1/3] Packaging IDE extension via vsce...
if exist *.vsix del /q /f *.vsix
call npx @vscode/vsce package --allow-star-activation --allow-missing-repository --skip-license

if not exist dist mkdir dist
move /y *.vsix dist\

if %errorlevel% neq 0 (
    echo [ERROR] Extension build failed!
    exit /b 1
)

if "%TARGET%"=="ext" goto BUILD_FINISH
if "%TARGET%"=="vsix" goto BUILD_FINISH
if "%TARGET%"=="ide" goto BUILD_FINISH

:BUILD_DESKTOP
echo.
echo [2/3] Building Electron Desktop Application...
echo Pre-syncing DSH standalone plugin assets for Desktop 1-click installer...
node "%~dp0dsh\build.mjs"
cd /d "%~dp0desktop"

:: Synchronize version from root package.json to desktop/package.json
node -e "const fs = require('fs'); const rootPkg = JSON.parse(fs.readFileSync('../package.json')); const deskPkg = JSON.parse(fs.readFileSync('package.json')); deskPkg.version = rootPkg.version; fs.writeFileSync('package.json', JSON.stringify(deskPkg, null, 2) + '\n'); console.log('Synchronized Desktop version to v' + deskPkg.version);"

if not exist node_modules (
    echo Installing Desktop dependencies...
    call npm install
)

:: Close running desktop instance to release file locks
taskkill /f /im "AI Skill & Plugin Manager Desktop.exe" >nul 2>&1

call npm run build
if %errorlevel% neq 0 (
    echo [ERROR] Desktop build failed!
    cd /d "%~dp0"
    exit /b 1
)
cd /d "%~dp0"

:: Sync unpacked desktop application directly to root dist-win-unpacked/ for instant 1-click execution
echo.
echo Syncing unpacked application to dist-win-unpacked\...
node -e "const fs = require('fs'); const path = require('path'); const src = path.resolve('dist/win-unpacked'); const dest = path.resolve('dist-win-unpacked'); if (fs.existsSync(src)) { try { if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true }); } catch(_) {} fs.cpSync(src, dest, { recursive: true }); console.log('[SUCCESS] Ready-to-run Desktop app synced to dist-win-unpacked/'); }"

if "%TARGET%"=="desktop" goto BUILD_FINISH
if "%TARGET%"=="electron" goto BUILD_FINISH

:BUILD_DSH
echo.
echo [3/3] Building DeepSeek Harness Standalone Plugin (@maximxr/dsh-project-sets)...
cd /d "%~dp0dsh"

:: Synchronize version from root package.json to dsh/package.json
node -e "const fs = require('fs'); const rootPkg = JSON.parse(fs.readFileSync('../package.json', 'utf8')); const dshPkg = JSON.parse(fs.readFileSync('package.json', 'utf8')); dshPkg.version = rootPkg.version; fs.writeFileSync('package.json', JSON.stringify(dshPkg, null, 2) + '\n', 'utf8'); console.log('Synchronized DSH plugin version to v' + dshPkg.version);"

node build.mjs
if %errorlevel% neq 0 (
    echo [ERROR] DSH client/vendor build failed!
    cd /d "%~dp0"
    exit /b 1
)

if exist "..\dist\maximxr-dsh-project-sets-*.tgz" del /q /f "..\dist\maximxr-dsh-project-sets-*.tgz"
call npm pack --pack-destination ..\dist
if %errorlevel% neq 0 (
    echo [ERROR] DSH npm pack failed!
    cd /d "%~dp0"
    exit /b 1
)
cd /d "%~dp0"

:BUILD_FINISH
echo.
echo ==================================================
echo Build completed successfully!
echo Artifacts ready in dist/:
dir /b /o-d dist\*.vsix dist\*.exe dist\*.zip dist\*.tgz 2>nul
echo.
echo Ready-to-run targets:
echo   - Desktop unpacked : dist-win-unpacked\AI Skill ^& Plugin Manager Desktop.exe
echo   - DSH live package : dsh\ (@maximxr/dsh-project-sets)
echo ==================================================
