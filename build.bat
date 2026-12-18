@echo off
setlocal enabledelayedexpansion

echo ==================================================
echo Antigravity Plugin Manager Multi-Target Build
echo ==================================================

set TARGET=%~1
if "%TARGET%"=="" set TARGET=vsix

set RUN_EXT=0
set RUN_DESKTOP=0
set RUN_DSH=0

if /i "%TARGET%"=="all" (
    set RUN_EXT=1
    set RUN_DESKTOP=1
    set RUN_DSH=1
)
if /i "%TARGET%"=="vsix" set RUN_EXT=1
if /i "%TARGET%"=="ide" set RUN_EXT=1
if /i "%TARGET%"=="ext" set RUN_EXT=1
if /i "%TARGET%"=="desktop" set RUN_DESKTOP=1
if /i "%TARGET%"=="electron" set RUN_DESKTOP=1
if /i "%TARGET%"=="dsh" set RUN_DSH=1

if "!RUN_EXT!!RUN_DESKTOP!!RUN_DSH!"=="000" (
    echo [ERROR] Unknown build target: %TARGET%
    echo Usage:
    echo   build.bat           - Build IDE extension ^(.vsix^)
    echo   build.bat ide       - Build IDE extension ^(.vsix^) [or run build-ide.bat]
    echo   build.bat desktop   - Build Electron Desktop ^(.exe / portable^) [or run build-desktop.bat]
    echo   build.bat dsh       - Build DeepSeek Harness standalone npm plugin ^(.tgz^) [or run build-dsh.bat]
    echo   build.bat vsix      - Build IDE extension ^(vsix alias^)
    echo   build.bat all       - Build all 3 targets ^(IDE Extension + Desktop + DSH Plugin^)
    echo.
    echo Shortcuts:
    echo   build-all.bat       - Direct shortcut to build all 3 targets ^(.vsix + Desktop + DSH .tgz^)
    echo   build-ide.bat       - Direct shortcut for IDE extension build ^(.vsix^)
    echo   build-desktop.bat   - Direct shortcut for Desktop build ^(.exe / dist-win-unpacked^)
    echo   build-dsh.bat       - Direct shortcut for DeepSeek Harness plugin build ^(client.js + vendor/ + .tgz^)
    exit /b 1
)

if not exist dist mkdir dist

:: Synchronize version from root package.json into desktop/package.json and dsh/package.json upfront
node -e "const fs = require('fs'); const path = require('path'); const root = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')); for (const rel of ['desktop/package.json', 'dsh/package.json']) { const p = path.join(__dirname, rel); if (fs.existsSync(p)) { const pkg = JSON.parse(fs.readFileSync(p, 'utf8')); if (pkg.version !== root.version) { pkg.version = root.version; fs.writeFileSync(p, JSON.stringify(pkg, null, 2) + '\n', 'utf8'); } } } console.log('Synchronized monorepo version to v' + root.version);"
if !errorlevel! neq 0 (
    echo [ERROR] Failed to synchronize monorepo package versions!
    exit /b 1
)

if "!RUN_EXT!"=="1" (
    echo.
    echo [1/3] Packaging IDE extension via vsce...
    if exist *.vsix del /q /f *.vsix
    call npx @vscode/vsce package --allow-star-activation --allow-missing-repository --skip-license
    if !errorlevel! neq 0 (
        echo [ERROR] Extension vsce package failed!
        exit /b 1
    )

    if not exist dist mkdir dist
    move /y *.vsix dist\
    if !errorlevel! neq 0 (
        echo [ERROR] Moving packaged .vsix to dist\ failed!
        exit /b 1
    )
)

if "!RUN_DESKTOP!"=="1" (
    echo.
    echo [2/3] Building Electron Desktop Application...
    echo Pre-syncing DSH standalone plugin assets for Desktop 1-click installer...
    node "%~dp0dsh\build.mjs"
    if !errorlevel! neq 0 (
        echo [ERROR] DSH pre-sync build failed!
        exit /b 1
    )
    cd /d "%~dp0desktop"

    if not exist node_modules (
        echo Installing Desktop dependencies...
        call npm install
        if !errorlevel! neq 0 (
            echo [ERROR] Desktop npm install failed!
            cd /d "%~dp0"
            exit /b 1
        )
    )

    taskkill /f /im "AI Skill & Plugin Manager Desktop.exe" >nul 2>&1

    call npm run build
    if !errorlevel! neq 0 (
        echo [ERROR] Desktop build failed!
        cd /d "%~dp0"
        exit /b 1
    )
    cd /d "%~dp0"

    echo.
    echo Syncing unpacked application to dist-win-unpacked\...
    node -e "const fs = require('fs'); const path = require('path'); const src = path.resolve('dist/win-unpacked'); const dest = path.resolve('dist-win-unpacked'); if (fs.existsSync(src)) { try { if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true }); } catch(_) {} fs.cpSync(src, dest, { recursive: true }); console.log('[SUCCESS] Ready-to-run Desktop app synced to dist-win-unpacked/'); }"

    echo Running headless smoke-test on packaged Desktop executable ^(app.asar verification^)...
    "dist-win-unpacked\AI Skill & Plugin Manager Desktop.exe" --smoke-test
    if !errorlevel! neq 0 (
        echo [ERROR] Packaged Desktop executable failed --smoke-test!
        exit /b 1
    )
)

if "!RUN_DSH!"=="1" (
    echo.
    echo [3/3] Building DeepSeek Harness Standalone Plugin ^(@maximxr/dsh-project-sets^)...
    cd /d "%~dp0dsh"

    node build.mjs
    if !errorlevel! neq 0 (
        echo [ERROR] DSH client/vendor build failed!
        cd /d "%~dp0"
        exit /b 1
    )

    if exist "..\dist\maximxr-dsh-project-sets-*.tgz" del /q /f "..\dist\maximxr-dsh-project-sets-*.tgz"
    call npm pack --pack-destination ..\dist
    if !errorlevel! neq 0 (
        echo [ERROR] DSH npm pack failed!
        cd /d "%~dp0"
        exit /b 1
    )
    cd /d "%~dp0"
)

echo.
echo ==================================================
echo Build completed successfully!
echo Artifacts ready in dist/:
dir /b /o-d dist\*.vsix dist\*.exe dist\*.zip dist\*.tgz 2>nul
echo.
echo Ready-to-run targets:
echo   - Desktop unpacked : dist-win-unpacked\AI Skill ^& Plugin Manager Desktop.exe
echo   - DSH live package : dsh\ ^(@maximxr/dsh-project-sets^)
echo ==================================================
