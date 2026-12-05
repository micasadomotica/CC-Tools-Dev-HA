import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import yazl from 'yazl';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const output = path.resolve(process.argv[2] || path.join(root, '..', 'output'));
const read = file => fs.readFile(path.join(root, file), 'utf8');
const pkg = JSON.parse(await read('cc_tools/package.json'));
const lock = JSON.parse(await read('cc_tools/package-lock.json'));
const config = await read('cc_tools/config.yaml');
if (!/^\d+\.\d+\.\d+(?:-rc\.\d+)?$/.test(pkg.version)) throw Error('This packager requires a release version.');
if (lock.version !== pkg.version || lock.packages[''].version !== pkg.version
  || !config.includes(`version: "${pkg.version}"`) || !(await read('cc_tools/Dockerfile')).includes(`ARG BUILD_VERSION=${pkg.version}`)) {
  throw Error('Release metadata versions do not agree.');
}
const tracked = execFileSync('git', ['-c', 'safe.directory=*', 'ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8' });
const files = [...new Set(tracked.split('\0').filter(Boolean))].sort();
const privatePath = /(^|\/)(?:data|node_modules|\.git|\.env[^/]*|output)(\/|$)|(?:\.log|\.zip)$/i;
if (files.some(file => privatePath.test(file))) throw Error('Private or generated files found in release input; review before packaging.');
await fs.mkdir(output, { recursive: true });
const checksums = [];
for (const local of [false, true]) {
  const name = `cc-tools-dev-${pkg.version}-${local ? 'local-build' : 'source'}.zip`;
  const destination = path.join(output, name);
  const zip = new yazl.ZipFile();
  const writing = pipeline(zip.outputStream, createWriteStream(destination, { flags: 'wx' }));
  for (const file of files) {
    if (local && (!file.startsWith('cc_tools/') || /^cc_tools\/(?:scripts|test)\//.test(file))) continue;
    const absolute = path.join(root, file);
    const stat = await fs.lstat(absolute);
    if (!stat.isFile() || stat.isSymbolicLink()) throw Error(`Not a regular release file: ${file}`);
    if (local && file === 'cc_tools/config.yaml') {
      // The local package builds on the HA host; builds the included version independently of GHCR.
      const localConfig = config.replace(/^# Imagen precompilada[^\r\n]*\r?\n# en el equipo[^\r\n]*\r?\n/m, '')
        .replace(/^image:.*\r?\n/m, '# Local test package: Supervisor builds the included Dockerfile.\n');
      zip.addBuffer(Buffer.from(localConfig), file);
    } else zip.addFile(absolute, file, { mode: file.endsWith('.sh') ? 0o100755 : 0o100644 });
  }
  zip.end();
  await writing;
  const hash = crypto.createHash('sha256').update(await fs.readFile(destination)).digest('hex');
  checksums.push(`${hash}  ${name}`);
  console.log(name);
}
await fs.writeFile(path.join(output, `cc-tools-dev-${pkg.version}-SHA256SUMS.txt`), checksums.join('\n') + '\n', { flag: 'wx' });
