#!/usr/bin/env node
// Puts the finished installers where the teacher looks for them: the project folder itself. electron-builder
// and Gradle each write into their own nested output folders; this moves the one file that matters out of
// each and replaces the previous copy, so the project root always holds exactly the latest exe and apk.
//
//   node scripts/collect-builds.mjs exe   → <root>/YAS PDF Studio-<version>-portable.exe
//   node scripts/collect-builds.mjs apk   → runs Gradle, then <root>/YAS-PDF-Studio.apk
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

function moveInto(source, name) {
  if (!fs.existsSync(source)) throw new Error(`Build output not found: ${source}`);
  const target = path.join(ROOT, name);
  fs.rmSync(target, { force: true });
  fs.renameSync(source, target);
  const mb = (fs.statSync(target).size / 1024 / 1024).toFixed(1);
  console.log(`✔ ${name} (${mb} MB) → ${ROOT}`);
}

const kind = process.argv[2];

if (kind === 'exe') {
  const name = `${pkg.build.productName}-${pkg.version}-portable.exe`;
  moveInto(path.join(ROOT, pkg.build.directories.output, name), name);
} else if (kind === 'apk') {
  // `cd android && gradlew.bat` fails on machines where cmd does not search the current folder, so the
  // wrapper is started by its full path with the android project as its working folder.
  const android = path.join(ROOT, 'android');
  const wrapper = path.join(android, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
  // With the signing key present the build is a signed release, the one that can be sold and published;
  // without it, a debug build so the app can still be tried on a tablet.
  const signed = fs.existsSync(path.join(ROOT, 'keystore.properties'));
  execSync(`"${wrapper}" ${signed ? 'assembleRelease' : 'assembleDebug'}`, { cwd: android, stdio: 'inherit' });
  const built = signed
    ? path.join(android, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk')
    : path.join(android, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
  moveInto(built, 'YAS-PDF-Studio.apk');
  console.log(signed ? '  signed with yas-release.keystore' : '  debug build (no keystore.properties found)');
} else {
  console.error('usage: node scripts/collect-builds.mjs exe|apk');
  process.exitCode = 1;
}
