// The small window that says the app is being updated, from the moment it
// closes for Restart to Update until it is open again: the installer works
// silently, for a minute or more, and the app's own files are gone meanwhile.
// So the window is a program of its own that holds nothing in the app's
// folder: Windows' PowerShell drawing it with WPF, to look like splash.js. The
// same file in all the apps. Windows only, like the installer.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

// What it is obviously not doing meanwhile, in a new order each time. Silly,
// never violent.
const PHRASES = [
  'Putting out the fires of Venus', 'Harvesting diamonds from the core of Uranus', 'Chasing wild geese', 'Apologising to the geese',
  'Teaching pigeons to queue', 'Ironing the ocean', 'Untangling spaghetti', 'Counting to infinity, twice', 'Alphabetising the clouds',
  'Knitting a jumper for the Moon', 'Persuading cats to walk in a line', 'Polishing the rings of Saturn', 'Buttering the other side of the toast',
  'Folding a fitted sheet', 'Negotiating with seagulls', 'Looking for the end of the rainbow', 'Rounding off the corners of the Earth',
  'Asking the snails to hurry', 'Putting the kettle on', 'Tickling the northern lights', 'Reading bedtime stories to volcanoes',
  'Returning a library book to Atlantis', 'Tuning the crickets', 'Finding the other sock', 'Watering the plastic plants',
  'Teaching an octopus to high five', 'Winding up the sundial', 'Refilling the Milky Way', 'Colouring in the zebras', 'Giving the comets a wash',
];
const EVERY = 4;   // seconds each stays

// What to show comes in the environment, never in the script. Loading takes a
// few seconds, so it is started before the app closes and waits, unseen, until
// the app has no window, or gives up if the user stays (stay()). It goes when a
// new copy of the app has a window, when the old one and the installer have
// ended and no copy came, or after ten minutes whatever happens. The installer
// starts after it, and its number is then in updating.pid (installing()).
const SCRIPT = `
$ErrorActionPreference = 'Stop'
$o = $env:APP_UPDATING | ConvertFrom-Json
Add-Type -AssemblyName PresentationFramework
$w = [Windows.Markup.XamlReader]::Parse(@'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
  Width="340" Height="104" WindowStyle="None" ResizeMode="NoResize" ShowActivated="False" Topmost="True" Background="#3a3a3a" BorderBrush="#151515" BorderThickness="1" Cursor="AppStarting">
  <StackPanel Margin="21,19,21,0">
    <TextBlock x:Name="words" Foreground="#dddddd" FontFamily="Segoe UI" FontWeight="SemiBold" FontSize="13" TextTrimming="CharacterEllipsis"/>
    <Border Height="8" Margin="0,12,0,0" Background="#2a2a2a" BorderBrush="#151515" BorderThickness="1" CornerRadius="3" ClipToBounds="True">
      <Canvas ClipToBounds="True">
        <Rectangle Width="90" Height="6">
          <Rectangle.Fill><LinearGradientBrush EndPoint="1,0"><GradientStop Color="#002f8cff"/><GradientStop Color="#2f8cff" Offset="0.5"/><GradientStop Color="#002f8cff" Offset="1"/></LinearGradientBrush></Rectangle.Fill>
          <Rectangle.RenderTransform><TranslateTransform X="-90"/></Rectangle.RenderTransform>
          <Rectangle.Triggers><EventTrigger RoutedEvent="Loaded"><BeginStoryboard><Storyboard>
            <DoubleAnimation Storyboard.TargetProperty="(UIElement.RenderTransform).(TranslateTransform.X)" From="-90" To="296" Duration="0:0:1.2" RepeatBehavior="Forever"><DoubleAnimation.EasingFunction><SineEase EasingMode="EaseInOut"/></DoubleAnimation.EasingFunction></DoubleAnimation>
          </Storyboard></BeginStoryboard></EventTrigger></Rectangle.Triggers>
        </Rectangle>
      </Canvas>
    </Border>
    <TextBlock x:Name="silly" Margin="0,9,0,0" Foreground="#a8a8a8" FontFamily="Segoe UI" FontSize="12" TextTrimming="CharacterEllipsis"/>
  </StackPanel>
</Window>
'@)
$w.Title = $o.text
$w.FindName('words').Text = $o.text
$silly = $w.FindName('silly')
$phrases = @($o.phrases)
$silly.Text = $phrases[0] + [char]0x2026
try { $w.Icon = [Windows.Media.Imaging.BitmapFrame]::Create([Uri]$o.icon, 'None', 'OnLoad') } catch { }
$w.WindowStartupLocation = 'Manual'
$w.Left = -32000
$w.Add_MouseLeftButtonDown({ $w.DragMove() })
# In the middle of where the app was: its place is in the screen's own pixels.
$w.Add_SourceInitialized({
  $m = [Windows.PresentationSource]::FromVisual($w).CompositionTarget.TransformToDevice
  $w.Left = $o.x / $m.M11 - $w.Width / 2
  $w.Top = $o.y / $m.M22 - $w.Height / 2
})
while ($true) {
  if (Test-Path -LiteralPath $o.stop) { exit }
  $p = Get-Process -Id $o.was -ErrorAction SilentlyContinue
  if (-not $p -or $p.MainWindowHandle -eq 0) { break }
  Start-Sleep -Milliseconds 100
}
$began = Get-Date
$script:ended = $null
$t = New-Object Windows.Threading.DispatcherTimer
$t.Interval = [TimeSpan]::FromMilliseconds(400)
$t.Add_Tick({
  $now = Get-Date
  $silly.Text = $phrases[[int][Math]::Floor(($now - $began).TotalSeconds / $o.every) % $phrases.Count] + [char]0x2026
  # On top as it appears, then a window like any other.
  if ($w.Topmost -and ($now - $began).TotalSeconds -gt 2) { $w.Topmost = $false }
  $back = @(Get-Process -Name $o.app -ErrorAction SilentlyContinue | Where-Object { $_.Id -ne $o.was -and $_.MainWindowHandle -ne 0 })
  $ids = @($o.was)
  try { $ids += [int][IO.File]::ReadAllText($o.pid) } catch { }
  if (Get-Process -Id $ids -ErrorAction SilentlyContinue) { $script:ended = $null } elseif (-not $script:ended) { $script:ended = $now }
  if ($back.Count -or ($script:ended -and ($now - $script:ended).TotalSeconds -gt 25) -or ($now - $began).TotalMinutes -gt 10) { $t.Stop(); $w.Close() }
})
$t.Start()
[void]$w.ShowDialog()
`;

const powershell = () => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

const pidFile = (dir) => path.join(dir, 'updating.pid');
// The installer has started: its process id.
function installing(dir, pid) { try { fs.writeFileSync(pidFile(dir), String(pid)); } catch (err) { console.error(err); } }

let stop = '';
// The user stayed after all.
function stay() { if (stop) try { fs.writeFileSync(stop, ''); } catch (err) { console.error(err); } }

// Resolves once it has been started, and the app can close. o: { text, app (the app's .exe), x, y (the middle
// of where the app's window was, in the screen's pixels), icon (an .ico as
// bytes, or null), dir (a folder of our own) }.
async function show({ text, app, x, y, icon, dir }) {
  if (process.platform !== 'win32') return false;
  try {
    for (const f of fs.readdirSync(dir)) if (/^updating-\d+\.stop$/.test(f)) fs.rmSync(path.join(dir, f), { force: true });
    fs.rmSync(pidFile(dir), { force: true });
    stop = path.join(dir, `updating-${Date.now()}.stop`);
    const at = path.join(dir, 'updating.ico'), script = path.join(dir, 'updating.ps1');
    if (icon) fs.writeFileSync(at, icon);
    fs.writeFileSync(script, SCRIPT);
    const phrases = PHRASES.map((p) => [Math.random(), p]).sort((a, b) => a[0] - b[0]).map((p) => p[1]);
    const given = { text, pid: pidFile(dir), stop, app: path.basename(app, '.exe'), was: process.pid, x: Math.round(x), y: Math.round(y), icon: at, every: EVERY, phrases };
    // A program we start ourselves would end with us, and PowerShell doesn't
    // run detached: one that only starts it, and has gone again in a moment.
    const start = "Start-Process -FilePath $env:APP_UPDATING_WITH -WindowStyle Hidden -WorkingDirectory $env:APP_UPDATING_IN -ArgumentList ('-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"' + (Join-Path $env:APP_UPDATING_IN 'updating.ps1') + '\"')";
    const p = spawn(powershell(), ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(start, 'utf16le').toString('base64')],
      { cwd: dir, windowsHide: true, stdio: 'ignore', timeout: 6000, env: { ...process.env, APP_UPDATING: JSON.stringify(given), APP_UPDATING_WITH: powershell(), APP_UPDATING_IN: dir } });
    return await new Promise((done) => { p.on('error', () => done(false)); p.on('exit', (code) => done(code === 0)); });
  } catch (err) { console.error(err); return false; }   // The update goes in all the same.
}

module.exports = { show, installing, stay, PHRASES };
