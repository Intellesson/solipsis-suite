# Installs the hub, for this user only:
#   irm https://raw.githubusercontent.com/charliolesen/solipsis-releases/HEAD/install.ps1 | iex
# The newest installer is downloaded, checked against the SHA-256 GitHub gives for it, run and
# removed again. Run once more, it puts a newer version in.
& {
  try {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'   # Windows PowerShell downloads far slower while it draws a bar
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $name = 'Solipsis Creative Suite'
    $repo = 'charliolesen/solipsis-releases'
    $api = "https://api.github.com/repos/$repo/releases?per_page=50"
    $from = "https://github.com/$repo/"

    $best = $null
    foreach ($r in @(Invoke-RestMethod -UseBasicParsing -Uri $api | ForEach-Object { $_ })) {
      if ($r.draft -or $r.prerelease -or $r.tag_name -notmatch '^hub-v?(\d+\.\d+\.\d+)$') { continue }
      $version = [version]$Matches[1]
      $file = @($r.assets | Where-Object { $_.name -match 'setup.*\.exe$' -and $_.digest -match '^sha256:[0-9a-f]{64}$' -and $_.browser_download_url.StartsWith($from) })[0]
      if ($file -and (-not $best -or $version -gt $best.version)) { $best = @{ version = $version; url = $file.browser_download_url; hash = $file.digest.Substring(7) } }
    }
    if (-not $best) { throw "$name isn't available to download yet." }

    $dir = Join-Path ([IO.Path]::GetTempPath()) ('hub-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $dir | Out-Null
    try {
      $setup = Join-Path $dir 'setup.exe'
      Write-Host "Downloading $name $($best.version)"
      Invoke-WebRequest -UseBasicParsing -Uri $best.url -OutFile $setup
      if ((Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash -ne $best.hash) { throw 'The download was damaged. Nothing was installed.' }
      Write-Host 'Installing'
      $code = (Start-Process -FilePath $setup -ArgumentList '/S' -Wait -PassThru).ExitCode
      if ($code) { throw "The installer stopped ($code)." }
    } finally {
      # Windows may still be looking the installer over just after it ends.
      for ($i = 0; $i -lt 40 -and (Test-Path -LiteralPath $dir); $i++) {
        if ($i) { Start-Sleep -Milliseconds 250 }
        Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
      }
    }

    $entry = @(Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like "$name *" })[0]
    if (-not $entry -or $entry.UninstallString -notmatch '^"([^"]+)"') { throw "$name didn't install." }
    Start-Process -FilePath (Join-Path (Split-Path $Matches[1]) "$name.exe")
    Write-Host "$name is installed"
  } catch { Write-Host $_.Exception.Message -ForegroundColor Red }
}
