# Upgrade a real install of the published release to a freshly built MSI and check the sidecar.
# Runs on a disposable GitHub Windows runner (warm-release-cache.yml, bundle input): it installs
# and stops First Crack on the machine it runs on.
param([Parameter(Mandatory)][string]$Msi, [Parameter(Mandatory)][string]$PreviousVersion)
$ErrorActionPreference = 'Stop'

function Install-Package([string]$Path, [string]$Name) {
    $log = Join-Path $env:RUNNER_TEMP "msi-$Name.log"
    $run = Start-Process msiexec -ArgumentList '/i', "`"$Path`"", '/qn', '/norestart', '/l*v', "`"$log`"" -Wait -PassThru
    # 3010 means files were locked and wait for a reboot: the sidecar would be half replaced.
    if ($run.ExitCode -ne 0) { throw "$Name install returned $($run.ExitCode)" }
    Write-Host "OK $Name installed"
}

function Get-InstallDir {
    $command = (Get-ItemProperty 'HKLM:\Software\Classes\firstcrack\shell\open\command').'(default)'
    if ($command -notmatch '^"([^"]+)"') { throw "Unexpected firstcrack:// command: $command" }
    Split-Path $Matches[1]
}

# Without a token a sidecar started by the app answers 401.
function Test-Sidecar {
    try { (Invoke-WebRequest http://127.0.0.1:9999/status -TimeoutSec 2 -SkipHttpErrorCheck).StatusCode -eq 401 }
    catch { $false }
}

function Start-App([string]$Dir) {
    $exe = Get-ChildItem $Dir -Filter *.exe | Where-Object Name -NotMatch '^(sidecar|uninstall)' | Select-Object -First 1
    $app = Start-Process $exe.FullName -PassThru
    foreach ($i in 1..60) {
        if (Test-Sidecar) {
            $path = (Get-Process sidecar | Select-Object -First 1).Path
            Write-Host "OK $($exe.Name) started $path"
            return @{ App = $app; Sidecar = $path }
        }
        Start-Sleep 1
    }
    throw "sidecar did not answer within 60s"
}

$oldMsi = Join-Path $env:RUNNER_TEMP 'previous.msi'
Invoke-WebRequest "https://dl.firstcrackiscoming.com/releases/$PreviousVersion/First-Crack-$PreviousVersion-x86_64.msi" -OutFile $oldMsi
Install-Package $oldMsi 'previous'
$dir = Get-InstallDir
$running = Start-App $dir

# The updater starts the MSI and ends the app without RunEvent::Exit, so install right away.
Stop-Process $running.App -Force
Install-Package $Msi 'upgrade'
if (Test-Path "$dir\sidecar.exe") { throw 'the old onefile sidecar.exe is still installed' }

$built = (Get-ChildItem src-tauri/binaries/sidecar -Recurse -File).Count
$installed = (Get-ChildItem "$dir\sidecar" -Recurse -File).Count
if ($built -ne $installed) { throw "installed $installed of $built sidecar files" }
$size = (Get-ChildItem $dir -Recurse -File | Measure-Object Length -Sum).Sum / 1MB
Write-Host ("OK {0} sidecar files, install size {1:N0} MB" -f $installed, $size)

$running = Start-App $dir
if ($running.Sidecar -ne "$dir\sidecar\sidecar.exe") { throw "unexpected sidecar path $($running.Sidecar)" }
if (@(Get-Process sidecar).Count -ne 1) { throw 'expected one sidecar process' }

# Same again from the folder layout, whose DLLs are the ones that could stay locked.
Stop-Process $running.App -Force
Install-Package $Msi 'reinstall'
$installed = (Get-ChildItem "$dir\sidecar" -Recurse -File).Count
if ($built -ne $installed) { throw "reinstalled $installed of $built sidecar files" }
$running = Start-App $dir

Stop-Process $running.App -Force
Start-Sleep 5
if (Get-Process sidecar -ErrorAction SilentlyContinue) { throw 'the sidecar outlived the app' }
Write-Host 'OK no sidecar left after the app was killed'
