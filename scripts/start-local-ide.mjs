import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, openSync } from 'node:fs';
import { createServer } from 'node:net';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

const stage = import.meta.dirname;
const bundle = join(stage, 'explorer.js');
const companion = join(stage, 'local-disk-companion.mjs');
const launcher = join(stage, 'code-codex.exe');
const entry = join(stage, 'Code-Codex-IDE.exe');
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
    $listenersByPort = $null
    foreach ($app in $official) {
      $port = [regex]::Match($app.CommandLine, '(?:^|\s)--remote-debugging-port(?:=|\s+)(\d+)(?=\s|$)').Groups[1].Value
      if (!$port -or [long]$port -gt 65535) { continue }
      if ($null -eq $listenersByPort) {
        # Numeric output covers both address families without loading the NetTCPIP module.
        # A TCP listener has an unspecified peer address and port zero.
        $network = @(& (Join-Path $env:SystemRoot 'System32\netstat.exe') -ano)
        if ($LASTEXITCODE -ne 0) { throw 'Could not verify the Codex listener.' }
        $listenersByPort = @{}
        foreach ($line in $network) {
          $m = [regex]::Match($line, '^\s*TCP\s+(\S+):(\d+)\s+(?:0\.0\.0\.0|\[::\]):0\s+\S+\s+(\d+)\s*$')
          if (!$m.Success) { continue }
          $key = [int]$m.Groups[2].Value
          if (!$listenersByPort.ContainsKey($key)) {
            $listenersByPort[$key] = [System.Collections.Generic.List[object]]::new()
          }
          $listenersByPort[$key].Add(@{
            LocalAddress = $m.Groups[1].Value.Trim('[', ']')
            OwningProcess = [int]$m.Groups[3].Value
          })
        }
      }
      $listeners = $listenersByPort[[int]$port]
      $ownsLoopback = $listeners | Where-Object { $_.LocalAddress -eq '127.0.0.1' -and $_.OwningProcess -eq $app.ProcessId }
      $outsideLoopback = $listeners | Where-Object { $_.LocalAddress -notin '127.0.0.1','::1' }
      if ($ownsLoopback -and !$outsideLoopback) {
        $version = [regex]::Match($app.ExecutablePath, '[\\/]WindowsApps[\\/]OpenAI\.Codex_([\d.]+)_', 'IgnoreCase').Groups[1].Value
        $endpoint = @{ pid = $app.ProcessId; port = [int]$port; version = $version }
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
      $_.CommandLine -match ('[\\/]local-disk-companion\.mjs"?\s+' + $endpoint.port + '\s+' + $endpoint.pid + '(?:\s+"?[\d.]+"?)?$')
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

async function waitForEndpoint(child, { plus = false, allowCancel = false } = {}) {
  const deadline = Date.now() + 90000;
  let unmanagedSince;
  while (Date.now() < deadline) {
    const state = await inspectProcesses();
    if (state.endpoint) return state;
    if (child.exitCode === 0 && allowCancel) return;
    if (child.exitCode !== null && (!plus || child.exitCode !== 0)) break;
    if (plus && state.running) {
      unmanagedSince ??= Date.now();
      if (Date.now() - unmanagedSince >= 8000) return;
    } else {
      unmanagedSince = undefined;
    }
    await delay(400);
  }
  throw new Error('Codex did not open a local renderer debugging endpoint. See launcher.log or try again after closing the current Codex window.');
}

async function ensureStarted() {
  if (!['codex', 'plus', 'attach'].includes(mode)) throw new Error('Expected a Codex or Codex++ launch mode.');
  if (mode === 'plus' && (!plus || !isAbsolute(plus) || basename(plus).toLowerCase() !== 'codex-plus-plus.exe' || !existsSync(plus))) {
    throw new Error('The Codex++ launcher has moved. Run Install-CodeCodex-IDE.cmd again to repair the shortcut.');
  }

  let state = await inspectProcesses();
  if (state.upstream) throw new Error('Close the running Code-Codex session before using the Code-Codex IDE shortcut.');
  if (!state.endpoint) {
    if (mode === 'attach') throw new Error('The running Codex window has no local endpoint. Use the Codex IDE shortcut.');
    if (mode === 'plus' && !state.running) {
      const started = await start(plus, []);
      state = await waitForEndpoint(started, { plus: true });
    }
    if (!state?.endpoint) {
      // The native launcher can offer a graceful restart if Codex is already open.
      const started = await start(entry, ['native', 'run', '--ui-bundle', bundle], 'launcher.log');
      state = await waitForEndpoint(started, { allowCancel: true });
      if (!state) return;
    }
  }
  await attachToEndpoint(state);
  console.log(state.endpoint.pid);
}

async function attachToEndpoint(state) {
  const { pid, port, version } = state.endpoint;
  if (!state.helper) {
    await start(process.execPath, [companion, String(port), String(pid), version], 'local-disk.log');
  }
  if (!state.supervisor) {
    await start(entry, ['native', 'attach', '--port', String(port), '--channel', 'stable', '--ui-bundle', bundle], 'launcher.log');
  }
}

const pipeName = '\\\\.\\pipe\\CodeCodexIDE-' + createHash('sha256').update(versions.toLowerCase()).digest('hex').slice(0, 24);

async function withLock(name, work) {
  const lock = createServer(socket => socket.destroy());
  try {
    await new Promise((resolve, reject) => {
      lock.once('error', reject);
      lock.listen(name, resolve);
    });
    await work();
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error;
  } finally {
    if (lock.listening) lock.close();
  }
}

async function watchForCodex() {
  let lastError;
  let verifiedPid;
  let nextCheck = 0;
  while (true) {
    await withLock(pipeName, async () => {
      if (verifiedPid && Date.now() < nextCheck) {
        try {
          process.kill(verifiedPid, 0);
          return;
        } catch {
          verifiedPid = undefined;
        }
      }
      try {
        const state = await inspectProcesses();
        if (state.endpoint && !state.upstream) await attachToEndpoint(state);
        verifiedPid = state.supervisor && state.helper ? state.endpoint?.pid : undefined;
        nextCheck = Date.now() + 30_000;
        lastError = undefined;
      } catch (error) {
        if (lastError !== error.message) {
          lastError = error.message;
          try { appendFileSync(join(stage, 'auto-attach.log'), error.message + '\n'); } catch {}
        }
      }
    });
    await delay(1200);
  }
}

try {
  if (![entry, launcher, bundle, companion].every(existsSync)) throw new Error('Files required by Code-Codex IDE are missing.');
  if (mode === 'watch') await withLock(pipeName + '-watch', watchForCodex);
  else await withLock(pipeName, ensureStarted);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
