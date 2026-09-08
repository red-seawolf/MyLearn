<#
.SYNOPSIS
    Inventory your real Power BI, VS Code and Android work from this PC.

.DESCRIPTION
    Runs entirely on your machine. Nothing is uploaded. Writes one file,
    my-work-inventory.json, which you import into the Work & Savings Dashboard.

    Use this version on Windows if you do not have Node.js installed.
    (The Node version, scan-my-work.mjs, is identical in output.)

.EXAMPLE
    .\Scan-MyWork.ps1

.EXAMPLE
    .\Scan-MyWork.ps1 -Roots "D:\Work","C:\Users\me\OneDrive - Contoso" -Email you@company.com

.NOTES
    If Windows blocks the script, run it for this session only with:
        Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
#>
[CmdletBinding()]
param(
    [string[]] $Roots,
    [string[]] $Email,
    [int]      $Depth = 6,
    [string]   $Out   = "my-work-inventory.json"
)

$ErrorActionPreference = 'SilentlyContinue'

$Skip = @(
    'node_modules','.git','.svn','.hg','vendor','bower_components','AppData','Library',
    'Windows','Program Files','Program Files (x86)','ProgramData','$Recycle.Bin',
    'System Volume Information','.gradle','.m2','.nuget','.cargo','.rustup','.npm',
    '.cache','.venv','venv','env','__pycache__','dist','out','target','.next','.nuxt',
    'Pods','DerivedData','.idea','.vs','bin','obj','packages','Temp','tmp','.Trash'
)
$SkipSet = [System.Collections.Generic.HashSet[string]]::new(
    [string[]]$Skip, [System.StringComparer]::OrdinalIgnoreCase)

# ---------------------------------------------------------------- identity
if (-not $Email -or $Email.Count -eq 0) {
    $configured = (git config --global user.email) 2>$null
    if ($configured) { $Email = @($configured.Trim()) }
}

# ------------------------------------------------------------------- roots
if (-not $Roots -or $Roots.Count -eq 0) {
    $home_ = $env:USERPROFILE
    $candidates = @(
        $home_,
        (Join-Path $home_ 'Documents'), (Join-Path $home_ 'Desktop'),
        (Join-Path $home_ 'Downloads'), (Join-Path $home_ 'Projects'),
        (Join-Path $home_ 'source'),    (Join-Path $home_ 'repos'),
        (Join-Path $home_ 'dev'),       (Join-Path $home_ 'workspace'),
        (Join-Path $home_ 'AndroidStudioProjects'),
        (Join-Path $home_ 'Power BI'),  (Join-Path $home_ 'PowerBI')
    )
    # OneDrive / business sync folders hold most real Power BI files.
    Get-ChildItem -LiteralPath $home_ -Directory -Filter 'OneDrive*' |
        ForEach-Object {
            $candidates += $_.FullName
            foreach ($sub in 'Documents','Desktop','Power BI','Reports') {
                $candidates += (Join-Path $_.FullName $sub)
            }
        }
    $Roots = $candidates | Where-Object { Test-Path -LiteralPath $_ -PathType Container } |
             Select-Object -Unique
}

# --------------------------------------------------------------- git facts
function Get-GitEffort {
    param([string] $RepoDir)

    Push-Location -LiteralPath $RepoDir
    try {
        if ((git rev-parse --is-inside-work-tree 2>$null) -ne 'true') { return $null }

        $authorArgs = @()
        foreach ($e in $Email) { $authorArgs += '--author'; $authorArgs += $e }

        $dates    = @(git log --no-merges @authorArgs --date=short --pretty=%ad 2>$null)
        $allDates = @(git log --no-merges --date=short --pretty=%ad 2>$null)

        $added = 0; $removed = 0
        foreach ($line in @(git log --no-merges @authorArgs --numstat --pretty=tformat: 2>$null)) {
            $parts = $line -split "`t"
            if ($parts.Count -ge 2) {
                if ($parts[0] -ne '-') { $added   += [int]($parts[0] -as [int]) }
                if ($parts[1] -ne '-') { $removed += [int]($parts[1] -as [int]) }
            }
        }

        $days = @($dates | Select-Object -Unique | Sort-Object)
        $isShallow = (Test-Path (Join-Path $RepoDir '.git\shallow')) -or
                     ((git rev-parse --is-shallow-repository 2>$null) -eq 'true')

        # Precompute: PowerShell 5.1 rejects an `if` statement as a hashtable value.
        $firstDay = $null
        $lastDay  = $null
        if ($days.Count -gt 0) { $firstDay = $days[0]; $lastDay = $days[$days.Count - 1] }

        return [ordered]@{
            shallow      = [bool]$isShallow
            yourCommits  = $dates.Count
            totalCommits = $allDates.Count
            activeDays   = $days.Count
            firstCommit  = $firstDay
            lastCommit   = $lastDay
            linesAdded   = $added
            linesRemoved = $removed
            branch       = (git rev-parse --abbrev-ref HEAD 2>$null)
            remote       = (git config --get remote.origin.url 2>$null)
        }
    } finally { Pop-Location }
}

# ------------------------------------------------------------- android test
function Test-AndroidProject {
    param([string] $Dir, [System.Collections.Generic.HashSet[string]] $Names)

    if ($Names.Contains('AndroidManifest.xml')) { return $true }
    foreach ($g in 'build.gradle','build.gradle.kts','settings.gradle','settings.gradle.kts') {
        if (-not $Names.Contains($g)) { continue }
        $text = Get-Content -LiteralPath (Join-Path $Dir $g) -Raw -ErrorAction SilentlyContinue
        if ($text -match 'com\.android|android\s*\{|androidApplication') { return $true }
    }
    return $false
}

# ------------------------------------------------------------------- scan
$PowerBiExt = @('.pbix','.pbit','.pbip','.rdl','.dax','.pq','.bim','.tmdl')
$AndroidExt = @('.apk','.aab')
$found   = [ordered]@{}
$script:scanned = 0

function Add-Item2 {
    param([string] $Key, $Item)
    if (-not $found.Contains($Key)) { $found[$Key] = $Item }
}

function Invoke-Walk {
    param([string] $Dir, [int] $CurrentDepth)

    if ($CurrentDepth -gt $Depth) { return }
    $entries = Get-ChildItem -LiteralPath $Dir -Force -ErrorAction SilentlyContinue
    if (-not $entries) { return }

    $script:scanned++
    if ($script:scanned % 400 -eq 0) { Write-Host "`r  ...scanned $script:scanned folders" -NoNewline }

    $names = [System.Collections.Generic.HashSet[string]]::new(
        [string[]]($entries | ForEach-Object { $_.Name }), [System.StringComparer]::OrdinalIgnoreCase)

    $dirInfo = Get-Item -LiteralPath $Dir -ErrorAction SilentlyContinue
    $mtime   = if ($dirInfo) { $dirInfo.LastWriteTime.ToString('yyyy-MM-dd') } else { $null }

    # A git repository is ONE unit of work — do not descend into it.
    if ($names.Contains('.git')) {
        $effort = Get-GitEffort -RepoDir $Dir
        if ($effort -and ($effort.yourCommits -gt 0 -or $effort.totalCommits -gt 0)) {
            $isAndroid = (Test-AndroidProject -Dir $Dir -Names $names) -or
                         (Test-Path (Join-Path $Dir 'app\src\main\AndroidManifest.xml'))

            $stream = 'VS Code'
            $how    = 'git repository'
            if ($isAndroid) { $stream = 'Android'; $how = 'gradle/manifest + git' }

            Add-Item2 $Dir ([ordered]@{
                stream     = $stream
                title      = (Split-Path $Dir -Leaf)
                path       = $Dir
                detectedBy = $how
                git        = $effort
                modified   = $mtime
            })
        }
        return
    }

    if (Test-AndroidProject -Dir $Dir -Names $names) {
        Add-Item2 $Dir ([ordered]@{
            stream = 'Android'; title = (Split-Path $Dir -Leaf); path = $Dir
            detectedBy = 'gradle/manifest'; git = $null; modified = $mtime
        })
        return
    }

    foreach ($e in $entries) {
        if ($e.PSIsContainer) {
            if ($SkipSet.Contains($e.Name)) { continue }
            if ($e.Name.StartsWith('.') -and $e.Name -ne '.vscode') { continue }
            if ($e.Name -match '\.(pbip|Report|SemanticModel)$') {
                Add-Item2 $e.FullName ([ordered]@{
                    stream = 'Power BI'
                    title  = ($e.Name -replace '\.(pbip|Report|SemanticModel)$','')
                    path   = $e.FullName; detectedBy = 'PBIP project folder'
                    modified = $e.LastWriteTime.ToString('yyyy-MM-dd')
                })
                continue
            }
            Invoke-Walk -Dir $e.FullName -CurrentDepth ($CurrentDepth + 1)
            continue
        }

        $ext = $e.Extension.ToLower()
        if ($PowerBiExt -contains $ext) {
            Add-Item2 $e.FullName ([ordered]@{
                stream = 'Power BI'; title = $e.BaseName; path = $e.FullName
                detectedBy = "$ext file"
                sizeMB   = [math]::Round($e.Length / 1MB, 2)
                created  = $e.CreationTime.ToString('yyyy-MM-dd')
                modified = $e.LastWriteTime.ToString('yyyy-MM-dd')
            })
        } elseif ($AndroidExt -contains $ext) {
            Add-Item2 $e.FullName ([ordered]@{
                stream = 'Android'; title = $e.BaseName; path = $e.FullName
                detectedBy = "$ext build artifact"
                sizeMB   = [math]::Round($e.Length / 1MB, 2)
                modified = $e.LastWriteTime.ToString('yyyy-MM-dd')
            })
        } elseif ($ext -eq '.code-workspace') {
            Add-Item2 $e.FullName ([ordered]@{
                stream = 'VS Code'; title = $e.BaseName; path = $e.FullName
                detectedBy = 'VS Code workspace'
                modified = $e.LastWriteTime.ToString('yyyy-MM-dd')
            })
        }
    }
}

Write-Host "Scanning your machine for Power BI, VS Code and Android work..."
$identityLabel = '(none - pass -Email)'
if ($Email) { $identityLabel = ($Email -join ', ') }
Write-Host "Identity for git effort: $identityLabel"
Write-Host "Roots:"
foreach ($r in $Roots) { Write-Host "  $r" }
Write-Host ""

foreach ($r in $Roots) { Invoke-Walk -Dir $r -CurrentDepth 0 }

$items = @($found.Values) | Sort-Object -Property @{ Expression = { $_.modified }; Descending = $true }

$summary = [ordered]@{ 'Power BI' = 0; 'VS Code' = 0; 'Android' = 0 }
foreach ($i in $items) { $summary[$i.stream] = $summary[$i.stream] + 1 }

$inventory = [ordered]@{
    schema         = 'work-savings-inventory/v1'
    generatedAt    = (Get-Date).ToUniversalTime().ToString('o')
    machine        = [ordered]@{ platform = 'win32'; hostname = $env:COMPUTERNAME }
    identity       = @($Email)
    rootsScanned   = @($Roots)
    foldersScanned = $script:scanned
    summary        = $summary
    items          = $items
}

$inventory | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath $Out -Encoding UTF8

$shallowCount = @($items | Where-Object { $_.git -and $_.git.shallow }).Count

Write-Host ("-" * 58)
Write-Host ("Power BI : " + $summary['Power BI'])
Write-Host ("VS Code  : " + $summary['VS Code'])
Write-Host ("Android  : " + $summary['Android'])
Write-Host ("-" * 58)
Write-Host ("$($items.Count) work items written to " + (Resolve-Path $Out))
Write-Host ""
if ($shallowCount -gt 0) {
    Write-Host "Note: $shallowCount repo(s) are shallow clones, so their commit"
    Write-Host "      counts understate real effort. Run 'git fetch --unshallow'"
    Write-Host "      in those folders and re-scan for accurate history."
    Write-Host ""
}
Write-Host "Next: open your dashboard, click Import, and paste this file's contents."
