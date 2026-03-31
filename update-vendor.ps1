#Requires -Version 5.1
<#
.SYNOPSIS
    Downloads / updates all vendor dependencies so the app runs fully offline.

.DESCRIPTION
    Fetches Ace Editor, Pyodide, and Google Fonts into ./vendor/ so no CDN
    requests are made at runtime.  Re-run this script when you want to upgrade
    a dependency -- just bump the version variables at the top.

.EXAMPLE
    .\update-vendor.ps1
#>

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# ---------------------------------------------------------------------------
# Version pins -- bump these to upgrade a dependency
# ---------------------------------------------------------------------------
$ACE_VERSION     = "1.34.2"
$PYODIDE_VERSION = "0.27.5"

$ACE_BASE     = "https://cdnjs.cloudflare.com/ajax/libs/ace/$ACE_VERSION"
$PYODIDE_BASE = "https://cdn.jsdelivr.net/pyodide/v$PYODIDE_VERSION/full"
$ROOT         = $PSScriptRoot

# ---------------------------------------------------------------------------
# Helper
# ---------------------------------------------------------------------------
function Save-File {
    param(
        [string]$Url,
        [string]$Dest,
        [switch]$Optional
    )
    $dir = Split-Path $Dest
    if (-not (Test-Path $dir)) {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    try {
        Write-Host "  GET $Url"
        Invoke-WebRequest -Uri $Url -OutFile $Dest -UseBasicParsing
    }
    catch {
        if ($Optional) {
            Write-Warning "  Skipped (optional): $($_.Exception.Message)"
        }
        else {
            throw
        }
    }
}

# ---------------------------------------------------------------------------
# 1. Ace Editor
# ---------------------------------------------------------------------------
Write-Host "`n[1/3] Ace Editor $ACE_VERSION"
$aceDir = Join-Path $ROOT "vendor\ace"

# ace.js auto-detects its own base URL from the <script> tag, so any
# companion file it loads lazily (mode, theme) must sit in the same folder
# with the un-minified name Ace expects (e.g. mode-python.js, not .min.js).
Save-File "$ACE_BASE/ace.js"                    (Join-Path $aceDir "ace.js")
Save-File "$ACE_BASE/mode-python.js"            (Join-Path $aceDir "mode-python.js")
Save-File "$ACE_BASE/theme-tomorrow.js"         (Join-Path $aceDir "theme-tomorrow.js")
# ext is loaded via an explicit <script> tag so the filename on disk is arbitrary.
Save-File "$ACE_BASE/ext-language_tools.min.js" (Join-Path $aceDir "ext-language_tools.min.js")

# ---------------------------------------------------------------------------
# 2. Pyodide
# ---------------------------------------------------------------------------
Write-Host "`n[2/3] Pyodide $PYODIDE_VERSION  (large download -- may take several minutes)"
$pyDir = Join-Path $ROOT "vendor\pyodide"

# Core: always required
foreach ($f in @("pyodide.js", "pyodide.asm.js", "pyodide.asm.wasm")) {
    Save-File "$PYODIDE_BASE/$f" (Join-Path $pyDir $f)
}

# Lock / stdlib files -- filename changed in different Pyodide releases.
# The script tries both names; only the one that exists on the CDN will download.
Save-File "$PYODIDE_BASE/pyodide-lock.json" (Join-Path $pyDir "pyodide-lock.json") -Optional
Save-File "$PYODIDE_BASE/repodata.json"     (Join-Path $pyDir "repodata.json")     -Optional
Save-File "$PYODIDE_BASE/python_stdlib.zip" (Join-Path $pyDir "python_stdlib.zip") -Optional

# ---------------------------------------------------------------------------
# 3. Google Fonts
# ---------------------------------------------------------------------------
Write-Host "`n[3/3] Google Fonts (Space Grotesk + IBM Plex Mono)"
$fontsDir = Join-Path $ROOT "vendor\fonts"
if (-not (Test-Path $fontsDir)) {
    New-Item -ItemType Directory -Path $fontsDir -Force | Out-Null
}

# Request woff2 format by spoofing a modern Chrome UA (the Fonts API serves
# different formats depending on the User-Agent).
$ua      = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
$fontUrl = "https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;700&family=IBM+Plex+Mono:wght@400;500&display=swap"
$css     = (Invoke-WebRequest -Uri $fontUrl -UserAgent $ua -UseBasicParsing).Content

# Download each referenced woff2 and rewrite the URL in the CSS to a local path.
$seen     = @{}
$localCss = $css

[regex]::Matches($css, 'url\((https://fonts\.gstatic\.com[^)]+)\)') | ForEach-Object {
    $remote = $_.Groups[1].Value
    if ($seen.ContainsKey($remote)) { return }
    $seen[$remote] = $true

    # Stable filename: last path segment, strip any query string, ensure .woff2
    $leaf = ($remote -split '/' | Select-Object -Last 1) -replace '\?.*', ''
    if ($leaf -notmatch '\.woff2$') { $leaf += ".woff2" }

    Write-Host "  GET $remote"
    Invoke-WebRequest -Uri $remote -OutFile (Join-Path $fontsDir $leaf) -UseBasicParsing

    $localCss = $localCss.Replace("url($remote)", "url(./$leaf)")
}

[IO.File]::WriteAllText((Join-Path $fontsDir "fonts.css"), $localCss, [Text.Encoding]::UTF8)

# ---------------------------------------------------------------------------
Write-Host "`nAll vendor assets saved to ./vendor/"
Write-Host "Serve locally with:  python -m http.server 3000"
Write-Host "Then open:           http://localhost:3000/index.html"
