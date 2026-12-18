import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync } from 'node:fs';
import { createServer } from 'node:net';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

const stage = import.meta.dirname;
const bundle = join(stage, 'explorer.js');
const companion = join(stage, 'local-disk-companion.mjs');
const launcher = join(stage, 'code-codex.exe');
const versions = basename(dirname(stage)).toLowerCase() === 'versions' ? dirname(stage) : stage;
const shell = join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
const run = promisify(execFile);
const [mode, plus] = process.argv.slice(2);

async function inspectProcesses() {
  const command = String.raw`
    $ErrorActionPreference = 'Stop'
    $session = (Get-Process -Id $PID).SessionId
    $rows = @(Get-CimInstance Win32_Process -Filter "SessionId=$session AND (Name='ChatGPT.exe' OR Name='Codex.exe' OR Name='code-codex.exe' OR Name='node.exe')")
    $official = @($rows | Where-Object { $_.Name -in 'ChatGPT.exe','Codex.exe' -and $_.ExecutablePath -match '[\\/]WindowsApps[\\/]OpenAI\.Codex_[^\\/]+_2p2nqsd0c76g0[\\/]app[\\/](ChatGPT|Codex)\.exe$' -and $_.CommandLine -notmatch '(?:^|\s)--type=' })
    $endpoint = $null
    foreach ($app in $official) {
      $port = [regex]::Match($app.CommandLine, '(?:^|\s)--remote-debugging-port(?:=|\s+)(\d+)(?=\s|$)').Groups[1].Value
      if (!$port -or [long]$port -gt 65535) { continue }
      $listeners = @(Get-NetTCPConnection -LocalPort ([int]$port) -State Listen -ErrorAction SilentlyContinue)
      $ownsLoopback = $listeners | Where-Object { $_.LocalAddress -eq '127.0.0.1' -and $_.OwningProcess -eq $app.ProcessId }
      $outsideLoopback = $listeners | Where-Object { $_.LocalAddress -notin '127.0.0.1','::1' }
      if ($ownsLoopback -and !$outsideLoopback) {
        $endpoint = @{ pid = $app.ProcessId; port = [int]$port }
        break
      }
    }
    $ownedPath = '^' + [regex]::Escape($env:CC_IDE_VERSIONS.TrimEnd('\') + '\')
    $supervisor = $endpoint -and [bool]($rows | Where-Object {
      $_.Name -eq 'code-codex.exe' -and $_.ExecutablePath -match $ownedPath -and
      ($_.CommandLine -match '\srun\s--ui-bundle\s' -or
       $_.CommandLine -match ('\sattach\s--port\s+' + $endpoint.port + '\s'))
    })
    $helper = $endpoint -and [bool]($rows | Where-Object {
      $_.Name -eq 'node.exe' -and $_.ExecutablePath -match $ownedPath -and
      $_.CommandLine -match ('[\\/]local-disk-companion\.mjs"?\s+' + $endpoint.port + '\s+' + $endpoint.pid + '$')
    })
    $upstreamPath = Get-ItemPropertyValue -LiteralPath 'HKCU:\Software\CodeCodex' -Name InstallPath -ErrorAction SilentlyContinue
    $upstream = $upstreamPath -and [bool]($rows | Where-Object {
      $_.Name -eq 'code-codex.exe' -and $_.ExecutablePath -and
      $_.ExecutablePath.StartsWith($upstreamPath.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)
    })
    [pscustomobject]@{ running = [bool]$official; endpoint = $endpoint; supervisor = [bool]$supervisor; helper = [bool]$helper; upstream = [bool]$upstream } | ConvertTo-Json -Compress
  `;
  const { stdout } = await run(shell, ['-NoProfile', '-NonInteractive', '-Command', command], {
    windowsHide: true,
    timeout: 12000,
    env: { ...process.env, CC_IDE_VERSIONS: versions },
  });
  return JSON.parse(stdout);
}

async function start(executable, args, log) {
  const descriptor = log ? openSync(join(stage, log), 'w') : null;
  try {
    const child = spawn(executable, args, {
      cwd: dirname(executable), detached: true, windowsHide: true,
      stdio: descriptor === null ? 'ignore' : ['ignore', descriptor, descriptor],
    });
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    child.unref();
    return child;
  } finally {
    if (descriptor !== null) closeSync(descriptor);
  }
}

async function waitForEndpoint(child, allowLauncherExit) {
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    const state = await inspectProcesses();
    if (state.endpoint) return state;
    if (child.exitCode !== null && (!allowLauncherExit || child.exitCode !== 0)) break;
    await delay(900);
  }
  throw new Error('Codex did not open a local renderer debugging endpoint. See launcher.log or try again after closing the current Codex window.');
}

async function ensureStarted() {
  if (![launcher, bundle, companion].every(existsSync)) throw new Error('Files required by Code-Codex IDE are missing.');
  if (!['codex', 'plus', 'attach'].includes(mode)) throw new Error('Expected a Codex or Codex++ launch mode.');
  if (mode === 'plus' && (!plus || !isAbsolute(plus) || basename(plus).toLowerCase() !== 'codex-plus-plus.exe' || !existsSync(plus))) {
    throw new Error('The Codex++ launcher has moved. Run Install-CodeCodex-IDE.cmd again to repair the shortcut.');
  }

  let state = await inspectProcesses();
  if (state.upstream) throw new Error('Close the running Code-Codex session before using the Code-Codex IDE shortcut.');
  if (!state.endpoint) {
    if (mode === 'attach') throw new Error('The running Codex window has no local endpoint. Use the Codex IDE shortcut.');
    if (mode === 'plus' && state.running) {
      throw new Error('Close the existing Codex window before starting it through the Codex++ shortcut.');
    }
    const started = mode === 'plus'
      ? await start(plus, [])
      : await start(launcher, ['run', '--ui-bundle', bundle], 'launcher.log');
    state = await waitForEndpoint(started, mode === 'plus');
  }
  if (!state.supervisor) {
    await start(launcher, ['attach', '--port', String(state.endpoint.port), '--channel', 'stable', '--ui-bundle', bundle], 'launcher.log');
  }
  if (!state.helper) {
    await start(process.execPath, [companion, String(state.endpoint.port), String(state.endpoint.pid)], 'local-disk.log');
  }
  console.log(state.endpoint.pid);
}

const pipeName = '\\\\.\\pipe\\CodeCodexIDE-' + createHash('sha256').update(versions.toLowerCase()).digest('hex').slice(0, 24);
const lock = createServer(socket => socket.destroy());
try {
  await new Promise((resolve, reject) => {
    lock.once('error', reject);
    lock.listen(pipeName, resolve);
  });
  await ensureStarted();
} catch (error) {
  if (error.code !== 'EADDRINUSE') {
    console.error(error.message);
    process.exitCode = 1;
  }
} finally {
  if (lock.listening) lock.close();
}
