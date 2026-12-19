[CmdletBinding()]
param([ValidateRange(1,999)][int]$Revision = 17)

$ErrorActionPreference = 'Stop'
$Repo = Split-Path $PSScriptRoot -Parent
$Artifacts = Join-Path $Repo 'artifacts'
$Cache = Join-Path $Artifacts 'local-ide-dependencies'
$Ui = Join-Path $Repo 'packages\explorer-ui'
$Upstream = '0.7.26'
$NodeVersion = 'v24.24.0'
$Version = "$Upstream-local-ide.$Revision"
$ArchiveName = "CodeCodex-$Version-windows-x64"
$Archive = Join-Path $Artifacts "$ArchiveName.zip"
$Temp = Join-Path $Artifacts ('.local-ide-package-' + [guid]::NewGuid().ToString('N'))
$Stage = Join-Path $Temp $ArchiveName
$App = Join-Path $Stage 'app'
$Compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$Icon = Join-Path $Repo 'crates\launcher\resources\code-codex.ico'

function Get-VerifiedArchive([string]$Url, [string]$Hash) {
    $destination = Join-Path $Cache ([IO.Path]::GetFileName($Url))
    if (!(Test-Path -LiteralPath $destination) -or (Get-FileHash -LiteralPath $destination).Hash -ne $Hash) {
        $download = Join-Path $Temp ([IO.Path]::GetFileName($Url))
        & curl.exe --fail --location --silent --show-error --retry 2 --max-time 240 -o $download $Url
        if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath $download).Hash -ne $Hash) {
            throw "Could not verify download: $Url"
        }
        Move-Item -LiteralPath $download -Destination $destination -Force
    }
    return $destination
}

function Copy-ArchiveEntry([string]$ZipPath, [string]$EntryName, [string]$Destination) {
    $zip = [IO.Compression.ZipFile]::OpenRead($ZipPath)
    try {
        $entry = $zip.GetEntry($EntryName)
        if (!$entry) { $entry = $zip.GetEntry($EntryName.Replace('/', '\')) }
        if (!$entry) { throw "Archive entry missing: $EntryName" }
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $Destination, $false)
    } finally {
        $zip.Dispose()
    }
}

function Build-Executable([string]$Source, [string]$Destination) {
    & $Compiler /nologo /target:winexe /platform:x64 /optimize+ "/win32icon:$Icon" /reference:System.Windows.Forms.dll "/out:$Destination" $Source
    if ($LASTEXITCODE -ne 0) { throw "Failed to compile $Source" }
}

function Build-NativeLauncher([string]$Destination) {
    $manifest = Join-Path $Repo 'Cargo.toml'
    $previousFlags = $env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS
    if ($previousFlags -notmatch '(?i)(^|\s)target-feature=(?:[^\s]*,)?\+crt-static(?:,|\s|$)') {
        $env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS = "$previousFlags -C target-feature=+crt-static".Trim()
    }
    try {
        $messages = & cargo build --manifest-path $manifest --release --locked --package code-codex --bin code-codex --message-format=json-render-diagnostics
        if ($LASTEXITCODE -ne 0) { throw 'Building the native IDE launcher failed.' }
    } finally {
        $env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS = $previousFlags
    }
    $artifact = $messages | ForEach-Object { $_ | ConvertFrom-Json } | Where-Object {
        $_.reason -eq 'compiler-artifact' -and $_.target.name -eq 'code-codex' -and $_.executable
    } | Select-Object -Last 1
    if (!$artifact -or !(Test-Path -LiteralPath $artifact.executable -PathType Leaf)) {
        throw 'Cargo did not report the compiled Code-Codex launcher.'
    }
    Copy-Item -LiteralPath $artifact.executable -Destination $Destination
}

New-Item -ItemType Directory -Path $App,$Cache -Force | Out-Null
try {
    if (!(Test-Path -LiteralPath (Join-Path $Ui 'node_modules\esbuild'))) {
        & npm.cmd --prefix $Ui ci
        if ($LASTEXITCODE -ne 0) { throw 'Installing renderer build dependencies failed.' }
    }

    & node (Join-Path $Ui 'scripts\build-local-ide.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'Building the IDE renderer failed.' }
    & node (Join-Path $PSScriptRoot 'build-host-update-probes.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'Building the host diagnostic probes failed.' }
    Build-NativeLauncher (Join-Path $App 'code-codex.exe')

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $nodeZip = Get-VerifiedArchive "https://nodejs.org/dist/$NodeVersion/node-$NodeVersion-win-x64.zip" '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'
    Copy-ArchiveEntry $nodeZip "node-$NodeVersion-win-x64/node.exe" (Join-Path $App 'node.exe')
    Copy-ArchiveEntry $nodeZip "node-$NodeVersion-win-x64/LICENSE" (Join-Path $Stage 'NODE-LICENSE.txt')
    Build-Executable (Join-Path $PSScriptRoot 'LocalIdeEntry.cs') (Join-Path $App 'Code-Codex-IDE.exe')
    Build-Executable (Join-Path $PSScriptRoot 'LocalDiskContextMenu.cs') (Join-Path $App 'Code-Codex-ShellMenu.exe')
    Copy-Item -LiteralPath (Join-Path $Ui 'dist\explorer.js') -Destination $App
    foreach ($name in @('start-local-ide.mjs','local-disk-companion.mjs')) {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination $App
    }
    foreach ($name in @('Install-CodeCodex-IDE.cmd','Uninstall-CodeCodex-IDE.cmd','Setup-LocalIde.ps1')) {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination $Stage
    }
    foreach ($name in @('LICENSE','THIRD_PARTY_LICENSES.txt','THIRD_PARTY_NOTICES_EN.md','THIRD_PARTY_NOTICES_ZH_CN.md')) {
        Copy-Item -LiteralPath (Join-Path $Repo $name) -Destination $Stage
    }
    Copy-Item -LiteralPath (Join-Path $Repo 'docs\local-ide-release.md') -Destination (Join-Path $Stage 'README.md')
    $fingerprints = Get-ChildItem -LiteralPath $App -File | Sort-Object Name | ForEach-Object {
        (Get-FileHash -LiteralPath $_.FullName).Hash
    }
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $fingerprint = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::ASCII.GetBytes(($fingerprints -join '')))).Replace('-', '').ToLowerInvariant()
    } finally {
        $sha.Dispose()
    }
    $uiBuild = Get-Content -LiteralPath (Join-Path $Ui 'dist\ui-build.json') -Raw | ConvertFrom-Json
    @{ version = $Version; build = $fingerprint.Substring(0,12); uiBuild = $uiBuild.buildId } |
        ConvertTo-Json | Set-Content -LiteralPath (Join-Path $App 'release.json') -Encoding UTF8

    $temporaryZip = Join-Path $Temp "$ArchiveName.zip"
    $zip = [IO.Compression.ZipFile]::Open($temporaryZip, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($file in Get-ChildItem -LiteralPath $Stage -Recurse -File | Sort-Object FullName) {
            $entryName = ($ArchiveName + '/' + $file.FullName.Substring($Stage.Length + 1)).Replace('\', '/')
            [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $zip, $file.FullName, $entryName, [IO.Compression.CompressionLevel]::Optimal)
        }
    } finally {
        $zip.Dispose()
    }
    Move-Item -LiteralPath $temporaryZip -Destination $Archive -Force
    $hash = (Get-FileHash -LiteralPath $Archive).Hash.ToLowerInvariant()
    "$hash  $ArchiveName.zip" | Set-Content -LiteralPath (Join-Path $Artifacts "$ArchiveName.sha256") -Encoding ascii
    Write-Host "Created $Archive"
    Write-Host $hash
} finally {
    $actual = (Resolve-Path -LiteralPath $Temp).ProviderPath
    $inside = (Resolve-Path -LiteralPath $Artifacts).ProviderPath + '\'
    if (!$actual.StartsWith($inside + '.local-ide-package-', [StringComparison]::OrdinalIgnoreCase)) {
        throw "Unexpected package workspace: $actual"
    }
    Remove-Item -LiteralPath $actual -Recurse -Force
}
