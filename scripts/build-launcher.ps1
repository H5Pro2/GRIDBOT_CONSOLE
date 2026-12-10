$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) {
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
if (-not (Test-Path -LiteralPath $compiler)) { throw '.NET Framework C# compiler not found.' }
& $compiler /nologo /target:winexe /optimize+ /codepage:65001 "/win32manifest:$root\launcher\app.manifest" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Net.Http.dll /reference:System.Web.Extensions.dll "/win32icon:$root\launcher\Gridbot.ico" "/resource:$root\launcher\Gridbot.ico,Gridbot.ico" "/resource:$root\launcher\Gridbot.png,Gridbot.png" "/out:$root\Gridbot Console.exe" "$root\launcher\GridbotLauncher.cs"
if ($LASTEXITCODE -ne 0) { throw 'Launcher build failed.' }
Copy-Item -LiteralPath "$root\launcher\app.config" -Destination "$root\Gridbot Console.exe.config" -Force
Write-Host "Created: $root\Gridbot Console.exe"
