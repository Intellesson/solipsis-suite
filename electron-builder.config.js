// The hub's installer (npm run dist): a setup in Narrative's look, for this user only. Its
// pictures are drawn from build/sidebar.html and header.html by build/art.js; the colours
// are in build/installer.nsh. With /S (install.ps1) it installs without showing anything.
const path = require('path'), { execFileSync } = require('child_process');

// The setup in a zip too, which is what the website gives: browsers warn less about one.
// install.ps1 and the hub itself still take the .exe, so a release needs both.
function zipped({ artifactPaths }) {
  return artifactPaths.filter((f) => /setup.*\.exe$/i.test(f)).map((f) => {
    const zip = f.replace(/\.exe$/i, '.zip');
    execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', 'Compress-Archive -LiteralPath $env:SETUP -DestinationPath $env:ZIP -CompressionLevel Fastest -Force'], { env: { ...process.env, SETUP: path.resolve(f), ZIP: path.resolve(zip) }, windowsHide: true });
    return zip;
  });
}

module.exports = {
  afterAllArtifactBuild: zipped,
  appId: 'solipsis.hub',   // as ID in main.js
  productName: 'Solipsis Creative Suite',
  copyright: 'Copyright (C) 2026 Intellesson Software',
  directories: { output: 'dist' },
  files: ['main.js', 'store.js', 'updates/**/*', 'ext-library.js', 'brand.js', 'splash.js', 'splash/**/*', 'preload.js', 'hub.js', 'field.js', 'hub.css', 'index.html', 'apps.json', 'icon.ico', 'fonts/**/*', 'logos/**/*', 'package.json', { from: '.', to: 'build', filter: ['icon.ico'] }],
  extraResources: [{ from: 'LICENSE', to: 'LICENSE.txt' }],
  win: { target: [{ target: 'nsis', arch: ['x64'] }], icon: 'icon.ico' },
  nsis: {
    oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true, createStartMenuShortcut: true, shortcutName: 'Solipsis Creative Suite',
    installerIcon: 'icon.ico', uninstallerIcon: 'icon.ico', installerHeaderIcon: 'icon.ico',
    installerHeader: 'build/installerHeader.bmp', installerSidebar: 'build/installerSidebar.bmp', uninstallerSidebar: 'build/uninstallerSidebar.bmp',
    include: 'build/installer.nsh',
  },
};
