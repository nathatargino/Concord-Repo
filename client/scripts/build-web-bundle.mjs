#!/usr/bin/env node
/**
 * Builds the OTA Web Bundle (`concord-web-bundle.zip`) and `web-manifest.json`
 * from `client/dist` using pure Node.js (zlib + CRC32, zero external dependencies).
 *
 * Output directory: `client/release/`
 *   - concord-web-bundle.zip
 *   - web-manifest.json
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const clientDir = path.resolve(__dirname, '..');
const distDir = path.join(clientDir, 'dist');
const releaseDir = path.join(clientDir, 'release');
const pkgPath = path.join(clientDir, 'package.json');
const metaPath = path.join(clientDir, 'release-meta.json');

// Precomputed CRC32 table (IEEE 802.3)
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function collectFiles(rootDir, currentDir = rootDir, results = []) {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const absPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(rootDir, absPath, results);
    } else if (entry.isFile()) {
      const relPath = path.relative(rootDir, absPath).split(path.sep).join('/');
      results.push({ absPath, relPath });
    }
  }
  return results;
}

/**
 * Creates a deterministic standard PKZIP archive (Deflate/Store) with UTF-8 filenames.
 */
function createZipBuffer(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  // Fixed DOS timestamp for deterministic builds (2026-01-01 00:00:00)
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;

  for (const file of files) {
    const rawData = fs.readFileSync(file.absPath);
    const deflated = zlib.deflateRawSync(rawData, { level: 9 });
    const useDeflate = deflated.length < rawData.length;
    const compData = useDeflate ? deflated : rawData;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(rawData);
    const nameBuf = Buffer.from(file.relPath, 'utf8');
    const utf8Flag = 0x0800;

    // Local File Header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // signature
    localHeader.writeUInt16LE(20, 4); // version needed (2.0)
    localHeader.writeUInt16LE(utf8Flag, 6); // general purpose bit flag
    localHeader.writeUInt16LE(method, 8); // compression method
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compData.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra field length

    localParts.push(localHeader, nameBuf, compData);

    // Central Directory Header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // signature
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(utf8Flag, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compData.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra length
    centralHeader.writeUInt16LE(0, 32); // comment length
    centralHeader.writeUInt16LE(0, 34); // disk number start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42); // relative offset of local header

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compData.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // EOCD signature
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // central dir start disk
  eocd.writeUInt16LE(files.length, 8); // entries on this disk
  eocd.writeUInt16LE(files.length, 10); // total entries
  eocd.writeUInt32LE(centralDirBuf.length, 12); // central dir size
  eocd.writeUInt32LE(offset, 16); // central dir offset
  eocd.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

function main() {
  if (!fs.existsSync(distDir) || !fs.existsSync(path.join(distDir, 'index.html'))) {
    console.error(`[OTA Bundle] Erro: '${distDir}' não encontrado ou sem index.html. Execute o build do cliente primeiro.`);
    process.exit(1);
  }

  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const meta = fs.existsSync(metaPath)
    ? JSON.parse(fs.readFileSync(metaPath, 'utf8'))
    : {};

  const version = (process.env.OTA_VERSION || pkg.version || '1.0.0').replace(/^v/, '');
  const minNativeVersion = (process.env.OTA_MIN_NATIVE_VERSION || meta.minNativeVersion || version).replace(/^v/, '');
  const latestNativeVersion = (process.env.OTA_LATEST_NATIVE_VERSION || version).replace(/^v/, '');
  const protocolVersion = Number(process.env.OTA_PROTOCOL_VERSION || meta.protocolVersion || 1);
  const storeProductId = process.env.MSSTORE_APP_ID || meta.storeProductId || '9NKKNDB9VNJ9';
  const storeDeepLink = meta.storeDeepLink || `ms-windows-store://pdp/?productid=${storeProductId}`;
  const storeWebUrl = meta.storeWebUrl || `https://apps.microsoft.com/detail/${storeProductId}`;
  const repoOwner = process.env.GITHUB_REPOSITORY_OWNER || 'nathatargino';
  const repoName = (process.env.GITHUB_REPOSITORY ? process.env.GITHUB_REPOSITORY.split('/')[1] : '') || 'Concord-Repo';

  const bundleFilename = 'concord-web-bundle.zip';
  const manifestFilename = 'web-manifest.json';

  fs.mkdirSync(releaseDir, { recursive: true });

  const files = collectFiles(distDir);
  if (files.length === 0) {
    console.error('[OTA Bundle] Erro: nenhum arquivo encontrado em client/dist.');
    process.exit(1);
  }

  const zipBuffer = createZipBuffer(files);
  const sha256 = crypto.createHash('sha256').update(zipBuffer).digest('hex');

  const bundlePath = path.join(releaseDir, bundleFilename);
  fs.writeFileSync(bundlePath, zipBuffer);

  const tag = `v${version}`;
  const bundleUrl =
    process.env.OTA_BUNDLE_URL ||
    `https://github.com/${repoOwner}/${repoName}/releases/download/${tag}/${bundleFilename}`;

  const manifest = {
    schemaVersion: 1,
    webVersion: version,
    minNativeVersion,
    latestNativeVersion,
    protocolVersion,
    storeProductId,
    storeDeepLink,
    storeWebUrl,
    bundleUrl,
    bundleFilename,
    sha256,
    size: zipBuffer.length,
    fileCount: files.length,
    publishedAt: new Date().toISOString(),
  };

  const manifestPath = path.join(releaseDir, manifestFilename);
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  console.log(`[OTA Bundle] Gerado ${bundlePath} (${files.length} arquivos, ${(zipBuffer.length / 1024 / 1024).toFixed(2)} MB)`);
  console.log(`[OTA Bundle] SHA-256: ${sha256}`);
  console.log(`[OTA Bundle] Manifesto salvo em ${manifestPath} (webVersion=${version}, minNativeVersion=${minNativeVersion}, protocolVersion=${protocolVersion})`);
}

main();
