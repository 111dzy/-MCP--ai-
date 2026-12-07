@echo off
title LH_15808 公寓 · 交互漫游
rem ============================================================
rem  本启动器：1) 起本地静态服务  2) 等服务真的通了  3) 再开浏览器
rem  依次尝试：py（最可靠）→ python → 系统自带静态服务
rem  注意：本文件必须 CRLF 换行，LF 会让 cmd 的 goto 标签失效
rem ============================================================

set "PORT=8000"
cd /d "%~dp0..\web"
if not exist "index.html" (
    echo [错误] 找不到 web\index.html
    echo        请确认 launchers 与 web 在同一层目录下。
    pause
    exit /b 1
)

echo 正在启动本地服务，端口 %PORT% ...

rem ---- 1) 优先用 py 启动器（只有装了真 Python 才有，不会碰到商店存根）----
where py >nul 2>nul
if not errorlevel 1 (
    start "LH_15808 本地服务（关闭本窗口即停止服务）" /min cmd /c "py -m http.server %PORT% --bind 127.0.0.1"
    goto waitready
)

rem ---- 2) 退到 python，但排除 Windows 商店的假 python ----
set "REALPY="
for /f "delims=" %%P in ('where python 2^>nul') do (
    echo %%P | find /i "WindowsApps" >nul
    if errorlevel 1 if not defined REALPY set "REALPY=%%P"
)
if defined REALPY (
    start "LH_15808 本地服务（关闭本窗口即停止服务）" /min cmd /c ""%REALPY%" -m http.server %PORT% --bind 127.0.0.1"
    goto waitready
)

rem ---- 3) 没有 Python：用系统自带服务（免安装）----
echo 未检测到可用的 Python，改用系统自带服务（无需安装任何东西）。
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start_win.ps1"
goto :eof

:waitready
rem 轮询端口，最多等 8 秒；通了才开浏览器，避免"无法访问此网站"
set /a TRY=0
:waitloop
set /a TRY+=1
powershell -NoProfile -Command "try{$c=New-Object Net.Sockets.TcpClient;$c.Connect('127.0.0.1',%PORT%);$c.Close();exit 0}catch{exit 1}" >nul 2>nul
if not errorlevel 1 goto browse
if %TRY% GEQ 40 goto browsefail
ping -n 1 -w 200 127.0.0.1 >nul
goto waitloop

:browse
start "" "http://127.0.0.1:%PORT%/"
echo.
echo   已打开浏览器：http://127.0.0.1:%PORT%/
echo   进入后点画面锁定鼠标：WASD 移动 / 鼠标转头 / E 交互 / Esc 释放鼠标
echo   关闭那个最小化的「本地服务」窗口即停止服务。
echo.
exit /b 0

:browsefail
echo [警告] 等了 8 秒服务仍未就绪，可能是端口 %PORT% 被占用。
echo        仍尝试打开浏览器：http://127.0.0.1:%PORT%/
start "" "http://127.0.0.1:%PORT%/"
pause
exit /b 0
