# LH_15808 Apartment - static file server fallback (no Python required)
# Serves the ../web folder on http://127.0.0.1:8000/ using a raw TCP listener,
# so it works for a normal user account (no URL ACL / admin needed).
#
# Usage:  powershell -NoProfile -ExecutionPolicy Bypass -File start_win.ps1

$ErrorActionPreference = 'Stop'

$WebRoot = Join-Path (Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)) 'web'
if (-not (Test-Path $WebRoot)) {
    Write-Host "[ERR] web folder not found: $WebRoot"
    exit 1
}
$WebRoot = (Resolve-Path $WebRoot).Path

$Port = 8000
while ($true) {
    try {
        $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
        $listener.Start()
        break
    } catch {
        $Port++
        if ($Port -gt 8010) { Write-Host "[ERR] no free port 8000-8010"; exit 1 }
    }
}

$Mime = @{
    '.html' = 'text/html; charset=utf-8'
    '.htm'  = 'text/html; charset=utf-8'
    '.js'   = 'text/javascript; charset=utf-8'
    '.mjs'  = 'text/javascript; charset=utf-8'
    '.json' = 'application/json; charset=utf-8'
    '.css'  = 'text/css; charset=utf-8'
    '.glb'  = 'model/gltf-binary'
    '.gltf' = 'model/gltf+json'
    '.png'  = 'image/png'
    '.jpg'  = 'image/jpeg'
    '.jpeg' = 'image/jpeg'
    '.webp' = 'image/webp'
    '.svg'  = 'image/svg+xml'
    '.ico'  = 'image/x-icon'
    '.bin'  = 'application/octet-stream'
    '.txt'  = 'text/plain; charset=utf-8'
    '.md'   = 'text/plain; charset=utf-8'
}

Write-Host ""
Write-Host "  LH_15808 apartment - interactive walkthrough"
Write-Host "  root : $WebRoot"
Write-Host "  url  : http://127.0.0.1:$Port/"
Write-Host "  stop : press Ctrl+C in this window"
Write-Host ""

if ($env:LH_NO_BROWSER -ne '1') { Start-Process ("http://127.0.0.1:{0}/" -f $Port) }

function Send-Bytes($stream, [string]$head, [byte[]]$body) {
    $hb = [System.Text.Encoding]::ASCII.GetBytes($head)
    $stream.Write($hb, 0, $hb.Length)
    if ($body -and $body.Length -gt 0) { $stream.Write($body, 0, $body.Length) }
    $stream.Flush()
}

while ($true) {
    $client = $null
    try {
        $client = $listener.AcceptTcpClient()
        $client.NoDelay = $true
        $stream = $client.GetStream()
        $stream.ReadTimeout = 15000

        # read request head (until blank line), cap at 8 KB
        $sb = New-Object System.Text.StringBuilder
        $buf = New-Object byte[] 4096
        while ($true) {
            $n = $stream.Read($buf, 0, $buf.Length)
            if ($n -le 0) { break }
            [void]$sb.Append([System.Text.Encoding]::ASCII.GetString($buf, 0, $n))
            if ($sb.ToString().Contains("`r`n`r`n")) { break }
            if ($sb.Length -gt 8192) { break }
        }
        $head = $sb.ToString()
        $first = ($head -split "`r`n")[0]
        $parts = $first -split ' '
        $method = if ($parts.Length -ge 1) { $parts[0] } else { '' }
        $rawPath = if ($parts.Length -ge 2) { $parts[1] } else { '/' }

        if ($method -ne 'GET' -and $method -ne 'HEAD') {
            Send-Bytes $stream "HTTP/1.1 405 Method Not Allowed`r`nContent-Length: 0`r`nConnection: close`r`n`r`n" $null
            $client.Close(); continue
        }

        $path = $rawPath.Split('?')[0]
        $path = [System.Uri]::UnescapeDataString($path)
        if ($path -eq '/' -or $path -eq '') { $path = '/index.html' }
        $path = $path.Replace('/', [System.IO.Path]::DirectorySeparatorChar).TrimStart('\')
        $full = Join-Path $WebRoot $path
        $full = [System.IO.Path]::GetFullPath($full)

        if (-not $full.StartsWith($WebRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
            Send-Bytes $stream "HTTP/1.1 403 Forbidden`r`nContent-Length: 0`r`nConnection: close`r`n`r`n" $null
            $client.Close(); continue
        }

        if (-not (Test-Path -LiteralPath $full -PathType Leaf)) {
            $msg = [System.Text.Encoding]::UTF8.GetBytes("404 not found: $path")
            Send-Bytes $stream ("HTTP/1.1 404 Not Found`r`nContent-Type: text/plain; charset=utf-8`r`nContent-Length: {0}`r`nConnection: close`r`n`r`n" -f $msg.Length) $msg
            $client.Close(); continue
        }

        $ext = [System.IO.Path]::GetExtension($full).ToLower()
        $ct = $Mime[$ext]
        if (-not $ct) { $ct = 'application/octet-stream' }
        $len = (Get-Item -LiteralPath $full).Length

        $header = ("HTTP/1.1 200 OK`r`nContent-Type: {0}`r`nContent-Length: {1}`r`nCache-Control: no-cache`r`nConnection: close`r`n`r`n" -f $ct, $len)
        if ($method -eq 'HEAD') {
            Send-Bytes $stream $header $null
        } else {
            $hb = [System.Text.Encoding]::ASCII.GetBytes($header)
            $stream.Write($hb, 0, $hb.Length)
            $fs = [System.IO.File]::OpenRead($full)
            try {
                $chunk = New-Object byte[] 262144
                while ($true) {
                    $read = $fs.Read($chunk, 0, $chunk.Length)
                    if ($read -le 0) { break }
                    $stream.Write($chunk, 0, $read)
                }
            } finally { $fs.Close() }
            $stream.Flush()
        }
    } catch {
        # a broken connection must not kill the server
    } finally {
        if ($client) { try { $client.Close() } catch { } }
    }
}
