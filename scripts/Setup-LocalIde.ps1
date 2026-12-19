[CmdletBinding()]
param([switch]$Uninstall)

$ErrorActionPreference = 'Stop'
$Root = Join-Path $env:LOCALAPPDATA 'Programs\Code-Codex-IDE'
$Versions = Join-Path $Root 'versions'
$Journal = Join-Path $Root 'shortcuts.json'
$Backups = Join-Path $Root 'shortcuts'
$Shell = New-Object -ComObject WScript.Shell
$Desktop = [Environment]::GetFolderPath('DesktopDirectory')
$Programs = [Environment]::GetFolderPath('Programs')
$Startup = [Environment]::GetFolderPath('Startup')
$Records = [Collections.Generic.List[object]]::new()

if (Test-Path -LiteralPath $Journal -PathType Leaf) {
    $loaded = Get-Content -LiteralPath $Journal -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($entry in $loaded) {
        if ($null -ne $entry) { $Records.Add($entry) }
    }
}

function Save-Shortcuts {
    $temporary = $Journal + '.tmp'
    ConvertTo-Json -InputObject @($Records.ToArray()) -Depth 4 | Set-Content -LiteralPath $temporary -Encoding UTF8
    if (Test-Path -LiteralPath $Journal) {
        [IO.File]::Replace($temporary, $Journal, ($Journal + '.previous'))
    } else {
        [IO.File]::Move($temporary, $Journal)
    }
}

function Test-ManagedShortcut($Shortcut) {
    return [bool]($Shortcut.TargetPath -and
        $Shortcut.TargetPath.StartsWith($Versions + '\', [StringComparison]::OrdinalIgnoreCase) -and
        [IO.Path]::GetFileName($Shortcut.TargetPath) -eq 'Code-Codex-IDE.exe')
}

function Stop-AutoAttach([string]$Keep = '') {
    $session = (Get-Process -Id $PID).SessionId
    Get-CimInstance Win32_Process -Filter "Name='node.exe' AND SessionId=$session" |
        Where-Object { $_.ExecutablePath -and
            $_.ExecutablePath.StartsWith($Versions + '\', [StringComparison]::OrdinalIgnoreCase) -and
            $_.ExecutablePath -ne $Keep -and $_.CommandLine -match '[\\/]start-local-ide\.mjs"?\s+"?watch"?$' } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -ErrorAction SilentlyContinue }
}

if ($Uninstall) {
    foreach ($entry in $Records.ToArray()) {
        if (Test-Path -LiteralPath $entry.Path -PathType Leaf) {
            $shortcut = $Shell.CreateShortcut($entry.Path)
            if (Test-ManagedShortcut $shortcut) {
                if ($entry.Backup) {
                    Copy-Item -LiteralPath (Join-Path $Backups $entry.Backup) -Destination $entry.Path -Force
                } else {
                    Remove-Item -LiteralPath $entry.Path -Force
                }
            }
        }
        $null = $Records.Remove($entry)
        Save-Shortcuts
    }
    Stop-AutoAttach
    if (Test-Path -LiteralPath $Versions -PathType Container) {
        $resolved = (Resolve-Path -LiteralPath $Versions).ProviderPath
        $expected = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'Programs\Code-Codex-IDE\versions'))
        if ($resolved -ne $expected -or ((Get-Item -LiteralPath $resolved).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Unexpected version directory: $resolved"
        }
        $active = Get-CimInstance Win32_Process -Filter "Name='code-codex.exe' OR Name='node.exe' OR Name='Code-Codex-IDE.exe' OR Name='Code-Codex-ShellMenu.exe'" |
            Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($resolved + '\', [StringComparison]::OrdinalIgnoreCase) }
        if ($active) {
            Write-Warning 'Shortcuts restored. Close Codex and run this script again to remove files still in use.'
            return
        }
        foreach ($directory in Get-ChildItem -LiteralPath $resolved -Directory) {
            if ($directory.Name -match '^[\da-z.-]+-[a-f0-9]{12}$' -and -not ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                $inside = (Resolve-Path -LiteralPath $directory.FullName).ProviderPath
                if (!$inside.StartsWith($expected + '\', [StringComparison]::OrdinalIgnoreCase)) { throw "Unexpected version path: $inside" }
                Remove-Item -LiteralPath $inside -Recurse -Force
            }
        }
    }
    Write-Host 'Code-Codex IDE shortcuts restored and program files removed.'
    return
}

if (-not (Get-AppxPackage -Name OpenAI.Codex)) { throw 'Install the official Codex Desktop app before running this installer.' }
$Payload = Join-Path $PSScriptRoot 'app'
$Manifest = Get-Content -LiteralPath (Join-Path $Payload 'release.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if ($Manifest.version -notmatch '^\d+\.\d+\.\d+-local-ide\.\d+$' -or $Manifest.build -notmatch '^[a-f0-9]{12}$') {
    throw 'The release manifest is invalid.'
}

$InstallPath = Join-Path $Versions ($Manifest.version + '-' + $Manifest.build)
$EntryPoint = Join-Path $InstallPath 'Code-Codex-IDE.exe'
foreach ($required in @('Code-Codex-IDE.exe','code-codex.exe','node.exe','explorer.js','start-local-ide.mjs','local-disk-companion.mjs','Code-Codex-ShellMenu.exe')) {
    if (!(Test-Path -LiteralPath (Join-Path $Payload $required) -PathType Leaf)) { throw "Missing installer file: $required" }
}
New-Item -ItemType Directory -Path $InstallPath,$Backups -Force | Out-Null
$layout = Join-Path $Root 'storage-layout.json'
if (!(Test-Path -LiteralPath $layout -PathType Leaf)) {
    '{"schema":1,"product":"Code-Codex"}' | Set-Content -LiteralPath $layout -Encoding ascii
}
foreach ($file in Get-ChildItem -LiteralPath $Payload -File) {
    $destination = Join-Path $InstallPath $file.Name
    if (!(Test-Path -LiteralPath $destination -PathType Leaf) -or
        (Get-FileHash -LiteralPath $file.FullName).Hash -ne (Get-FileHash -LiteralPath $destination).Hash) {
        Copy-Item -LiteralPath $file.FullName -Destination $destination -Force
    }
}

function Set-LaunchShortcut([string]$Path, [string]$PlusExe, [string]$Mode = 'codex') {
    $entry = $Records | Where-Object Path -eq $Path | Select-Object -First 1
    $shortcut = $Shell.CreateShortcut($Path)
    $present = Test-Path -LiteralPath $Path -PathType Leaf
    if (!$entry) {
        $backup = $null
        if ($present) {
            if (!$PlusExe -or $shortcut.TargetPath -ne $PlusExe -or $shortcut.Arguments) { return }
            $backup = [guid]::NewGuid().ToString('N') + '.lnk'
            Copy-Item -LiteralPath $Path -Destination (Join-Path $Backups $backup)
        }
        $entry = [pscustomobject]@{ Path = $Path; Backup = $backup; PlusExe = $PlusExe }
        $Records.Add($entry)
        Save-Shortcuts
    } elseif ($present -and !(Test-ManagedShortcut $shortcut) -and
        (!$entry.PlusExe -or $shortcut.TargetPath -ne $entry.PlusExe -or $shortcut.Arguments)) {
        Write-Warning "Skipping a shortcut changed outside this installer: $Path"
        return
    }

    $shortcut.TargetPath = $EntryPoint
    $shortcut.WorkingDirectory = $InstallPath
    if ($entry.PlusExe) {
        $shortcut.Arguments = 'plus "' + $entry.PlusExe + '"'
        if (!$shortcut.IconLocation -or $shortcut.IconLocation -eq ',0') { $shortcut.IconLocation = $entry.PlusExe + ',0' }
    } else {
        $shortcut.Arguments = $Mode
        $shortcut.Description = 'Launch Codex with Code-Codex IDE'
        $shortcut.IconLocation = $EntryPoint + ',0'
    }
    $shortcut.Save()
    Write-Host "Configured $Path"
}

Set-LaunchShortcut (Join-Path $Desktop 'Codex IDE.lnk') ''
Set-LaunchShortcut (Join-Path $Programs 'Codex IDE.lnk') ''
$plusLinks = @(Get-ChildItem -LiteralPath $Desktop -Filter '*.lnk' -File) +
    @(Get-ChildItem -LiteralPath $Programs -Filter '*.lnk' -File -Recurse)
foreach ($link in $plusLinks) {
    $shortcut = $Shell.CreateShortcut($link.FullName)
    $target = $shortcut.TargetPath
    if ($target -and [IO.Path]::GetFileName($target) -eq 'codex-plus-plus.exe' -and
        !$shortcut.Arguments -and (Test-Path -LiteralPath $target -PathType Leaf)) {
        Set-LaunchShortcut $link.FullName $target
    }
}
foreach ($entry in $Records.ToArray()) {
    if ($entry.PlusExe -and (Test-Path -LiteralPath $entry.Path -PathType Leaf)) {
        $current = $Shell.CreateShortcut($entry.Path)
        if ((Test-ManagedShortcut $current) -and $current.TargetPath -ne $EntryPoint) {
            Set-LaunchShortcut $entry.Path $entry.PlusExe
        }
    }
}

foreach ($name in @('Setup-LocalIde.ps1','Uninstall-CodeCodex-IDE.cmd')) {
    $source = Join-Path $PSScriptRoot $name
    if (![string]::Equals($PSScriptRoot, $Root, [StringComparison]::OrdinalIgnoreCase)) {
        Copy-Item -LiteralPath $source -Destination $Root -Force
    }
}
New-Item -ItemType Directory -Path $Startup -Force | Out-Null
$autoAttach = Join-Path $Startup 'Code-Codex IDE Auto Attach.lnk'
Set-LaunchShortcut $autoAttach '' 'watch'
$watchShortcut = $Shell.CreateShortcut($autoAttach)
if ($watchShortcut.TargetPath -eq $EntryPoint -and $watchShortcut.Arguments -eq 'watch') {
    Stop-AutoAttach (Join-Path $InstallPath 'node.exe')
    Start-Process -FilePath $EntryPoint -ArgumentList 'watch' -WorkingDirectory $InstallPath -WindowStyle Hidden
}
Write-Host "Installed Code-Codex IDE $($Manifest.version) to $Root"
