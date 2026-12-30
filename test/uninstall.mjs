// What the Suite's uninstaller asks about its apps (build/installer.nsh), with pretend apps that only
// this makes: the macro is compiled into a small program of its own, its questions answered as a
// silent one or by YES. Windows only, and only with electron-builder's NSIS there.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), cache = path.join(process.env.LOCALAPPDATA, 'electron-builder/Cache');
const nsis = [...fs.globSync('**/Bin/makensis.exe', { cwd: cache })][0];
if (!nsis) { console.log('no NSIS here'); process.exit(0); }
let bad = 0;
const ok = (name, v, got) => { if (!v) bad++; console.log(v ? 'ok  ' : 'FAIL', name, v ? '' : JSON.stringify(got)); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uninst-')), KEY = 'HKCU\\Software\\SuiteUninstallTest', wait = (ms) => new Promise((r) => setTimeout(r, ms));
const cs = path.join(dir, 'a.cs'), gone = path.join(dir, 'gone.exe');
fs.writeFileSync(cs, 'using System; using System.IO; class A { static void Main(string[] a) { if (a.Length == 0) System.Threading.Thread.Sleep(60000); else File.WriteAllText(a[0], string.Join(" ", a)); } }');
execFileSync(path.join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'), ['/nologo', '/target:winexe', `/out:${gone}`, cs]);
const macros = fs.readFileSync(path.join(root, 'build/installer.nsh'), 'utf8').replace(/[\s\S]*?(?=!macro findSuiteApp)/, '').replaceAll('Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'Software\\SuiteUninstallTest');
// The answers, in place of a person: what /SD says is what a silent one takes.
const make = (name, answers) => {
  const text = answers.reduce((s, [from, to]) => s.replace(from, to), macros), file = path.join(dir, `${name}.nsi`);
  fs.writeFileSync(file, `!include LogicLib.nsh\n!define isUpdated '"\${UP}" == "yes"'\n!define UP "${name === 'update' ? 'yes' : 'no'}"\nName x\nOutFile "${path.join(dir, `${name}.exe`)}"\nRequestExecutionLevel user\nSilentInstall silent\n${text}\nSection\n!insertmacro customUnInstall\nSectionEnd\n`);
  execFileSync(path.join(cache, nsis), ['/V2', file], { stdio: 'inherit' });
  return () => spawnSync(path.join(dir, `${name}.exe`), ['/S'], { timeout: 30000 });
};
const reg = (...a) => spawnSync('reg', a, { stdio: 'ignore' });
const apps = { a: 'Solipsis Pen 1.0.0', b: 'Solipsis Narrative 0.2.0-beta.14', c: 'Solipsis Other 1.0.0', d: 'Solipsis Creative Suite 1.0.2', e: 'Solipsis Pencil 3.0.0' };
for (const [k, name] of Object.entries(apps)) { reg('add', `${KEY}\\${k}`, '/v', 'DisplayName', '/d', name, '/f'); reg('add', `${KEY}\\${k}`, '/v', 'QuietUninstallString', '/d', `"${gone}" "${path.join(dir, `${k}.txt`)}" /currentuser /S`, '/f'); }
const went = () => { const l = Object.keys(apps).filter((k) => fs.existsSync(path.join(dir, `${k}.txt`))); for (const k of l) fs.rmSync(path.join(dir, `${k}.txt`)); return l.join(''); };
const yes = ['/SD IDNO IDNO +2', '/SD IDYES IDNO +2'];
try {
  let r = make('silent', [])(); ok('silently, the apps stay', r.status === 0 && went() === '', r.status);
  r = make('all', [yes])(); let w = went(); ok('yes takes off the apps there are, and nothing else', r.status === 0 && w === 'ab', w);
  r = make('update', [yes])(); w = went(); ok('never on an update', r.status === 0 && w === '', w);
  const open = path.join(dir, 'Solipsis Pen.exe'); fs.copyFileSync(gone, open);
  const p = (await import('node:child_process')).spawn(open, { stdio: 'ignore' }); await wait(800);
  r = make('open', [yes])(); w = went(); ok('one that is open is left', r.status === 0 && w === 'b' && p.exitCode === null, w);
  p.kill();
} finally { reg('delete', KEY, '/f'); await wait(500); fs.rmSync(dir, { recursive: true, force: true }); }
console.log(bad ? `${bad} failed` : 'all passed');
process.exit(bad ? 1 : 0);
