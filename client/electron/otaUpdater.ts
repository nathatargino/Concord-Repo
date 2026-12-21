import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import * as zlib from 'zlib';
import * as http from 'http';
import * as https from 'https';

export const STORE_PRODUCT_ID = '9NKKNDB9VNJ9';
export const STORE_DEEP_LINK = `ms-windows-store://pdp/?productid=${STORE_PRODUCT_ID}`;
export const STORE_WEB_URL = `https://apps.microsoft.com/detail/${STORE_PRODUCT_ID}`;

const DEFAULT_SERVER_MANIFEST_URL = 'https://concord-repo.onrender.com/api/updates/manifest';
const GITHUB_FALLBACK_MANIFEST_URL = 'https://github.com/nathatargino/Concord-Repo/releases/latest/download/web-manifest.json';

export interface WebUpdateManifest {
    schemaVersion?: number;
    webVersion: string;
    minNativeVersion: string;
    latestNativeVersion: string;
    protocolVersion: number;
    minProtocolVersion?: number;
    storeProductId?: string;
    storeDeepLink?: string;
    storeWebUrl?: string;
    bundleUrl: string;
    bundleFilename?: string;
    sha256: string;
    size?: number;
    publishedAt?: string;
}

export interface OtaState {
    confirmedVersion: string | null;
    pendingVersion: string | null;
    stagedVersion: string | null;
    bootAttempts: number;
    blacklistedVersions: string[];
    lastCheckedAt?: string;
}

export interface OtaCheckOutcome {
    kind:
        | 'up-to-date'
        | 'ota-staged'
        | 'native-required'
        | 'manifest-unavailable'
        | 'error';
    manifest?: WebUpdateManifest;
    stagedVersion?: string;
    nativeUpdateAvailable?: boolean;
    errorMessage?: string;
}

export interface VersionInfoPayload {
    webVersion: string;
    nativeVersion: string;
    isWindowsStore: boolean;
    isOtaActive: boolean;
    stagedOtaVersion: string | null;
    storeProductId: string;
    storeDeepLink: string;
    storeWebUrl: string;
}

// IEEE 802.3 CRC32 table for pure-Node ZIP integrity validation
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    CRC_TABLE[i] = c >>> 0;
}

function crc32(buf: Buffer): number {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
        crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Compares two SemVer strings (e.g. "1.0.144" vs "1.0.143").
 * Returns >0 if a > b, <0 if a < b, 0 if equal.
 */
export function compareSemver(a: string, b: string): number {
    const normalize = (v: string) =>
        (v || '0.0.0')
            .trim()
            .replace(/^v/i, '')
            .split('-')[0]
            .split('.')
            .map((part) => {
                const n = parseInt(part, 10);
                return Number.isFinite(n) ? n : 0;
            });

    const pa = normalize(a);
    const pb = normalize(b);
    const maxLen = Math.max(pa.length, pb.length, 3);
    for (let i = 0; i < maxLen; i++) {
        const na = pa[i] ?? 0;
        const nb = pb[i] ?? 0;
        if (na !== nb) return na > nb ? 1 : -1;
    }
    return 0;
}

function writeAtomicSync(filePath: string, data: string): void {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
    const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmp, data, 'utf8');
    fs.renameSync(tmp, filePath);
}

/**
 * Pure Node.js ZIP extractor (Store method 0 & Deflate method 8) with:
 * - End-of-Central-Directory (EOCD) parsing
 * - Zip Slip path traversal protection
 * - CRC32 verification per entry
 */
export function extractZipSafely(zipBuffer: Buffer, destDir: string): number {
    // Locate EOCD signature (0x06054b50) scanning backwards from end of buffer (max comment 65535 bytes)
    const minEocdPos = Math.max(0, zipBuffer.length - 22 - 65535);
    let eocdOffset = -1;
    for (let i = zipBuffer.length - 22; i >= minEocdPos; i--) {
        if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
            eocdOffset = i;
            break;
        }
    }
    if (eocdOffset < 0) {
        throw new Error('ZIP inválido: assinatura EOCD não encontrada.');
    }

    const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
    const centralDirSize = zipBuffer.readUInt32LE(eocdOffset + 12);
    const centralDirOffset = zipBuffer.readUInt32LE(eocdOffset + 16);

    if (centralDirOffset + centralDirSize > zipBuffer.length) {
        throw new Error('ZIP corrompido: Central Directory fora dos limites do arquivo.');
    }

    const resolvedDest = path.resolve(destDir);
    fs.mkdirSync(resolvedDest, { recursive: true });

    let cursor = centralDirOffset;
    let extractedFiles = 0;

    for (let idx = 0; idx < totalEntries; idx++) {
        if (cursor + 46 > zipBuffer.length || zipBuffer.readUInt32LE(cursor) !== 0x02014b50) {
            throw new Error(`ZIP corrompido na entrada #${idx} do Central Directory.`);
        }

        const method = zipBuffer.readUInt16LE(cursor + 10);
        const expectedCrc = zipBuffer.readUInt32LE(cursor + 16);
        const compSize = zipBuffer.readUInt32LE(cursor + 20);
        const uncompSize = zipBuffer.readUInt32LE(cursor + 24);
        const nameLen = zipBuffer.readUInt16LE(cursor + 28);
        const extraLen = zipBuffer.readUInt16LE(cursor + 30);
        const commentLen = zipBuffer.readUInt16LE(cursor + 32);
        const localHeaderOffset = zipBuffer.readUInt32LE(cursor + 42);

        const rawName = zipBuffer.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
        cursor += 46 + nameLen + extraLen + commentLen;

        // Sanitize path and prevent Zip Slip
        const cleanRel = rawName.replace(/\\/g, '/').replace(/^\/+/, '');
        if (!cleanRel || cleanRel.includes('\0')) continue;

        const targetPath = path.resolve(resolvedDest, cleanRel);
        if (targetPath !== resolvedDest && !targetPath.startsWith(resolvedDest + path.sep)) {
            throw new Error(`Zip Slip detectado na entrada: ${rawName}`);
        }

        if (cleanRel.endsWith('/')) {
            fs.mkdirSync(targetPath, { recursive: true });
            continue;
        }

        if (
            localHeaderOffset + 30 > zipBuffer.length ||
            zipBuffer.readUInt32LE(localHeaderOffset) !== 0x04034b50
        ) {
            throw new Error(`ZIP corrompido no Local File Header de ${rawName}.`);
        }

        const localNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
        const localExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
        const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
        const dataEnd = dataStart + compSize;
        if (dataEnd > zipBuffer.length) {
            throw new Error(`ZIP truncado nos dados de ${rawName}.`);
        }

        const compSlice = zipBuffer.subarray(dataStart, dataEnd);
        let fileData: Buffer;
        if (method === 0) {
            fileData = compSlice;
        } else if (method === 8) {
            fileData = zlib.inflateRawSync(compSlice);
        } else {
            throw new Error(`Método de compressão ZIP não suportado (${method}) em ${rawName}.`);
        }

        if (fileData.length !== uncompSize) {
            throw new Error(`Tamanho descomprimido divergente em ${rawName}.`);
        }
        if (crc32(fileData) !== expectedCrc) {
            throw new Error(`CRC32 inválido em ${rawName}.`);
        }

        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        fs.writeFileSync(targetPath, fileData);
        extractedFiles++;
    }

    return extractedFiles;
}

function httpGetBuffer(
    urlStr: string,
    options: { timeoutMs?: number; maxRedirects?: number; onProgress?: (percent: number) => void } = {}
): Promise<Buffer> {
    const timeoutMs = options.timeoutMs ?? 20_000;
    const maxRedirects = options.maxRedirects ?? 6;

    return new Promise((resolve, reject) => {
        const doRequest = (targetUrl: string, redirectsLeft: number) => {
            let parsed: URL;
            try {
                parsed = new URL(targetUrl);
            } catch (e) {
                reject(new Error(`URL inválida: ${targetUrl}`));
                return;
            }

            const client = parsed.protocol === 'http:' ? http : https;
            const req = client.get(
                parsed,
                {
                    headers: {
                        'User-Agent': 'Concord-Desktop-OTA/1.0',
                        Accept: '*/*',
                    },
                },
                (res) => {
                    const statusCode = res.statusCode || 0;
                    if (statusCode >= 300 && statusCode < 400 && res.headers.location) {
                        res.resume();
                        if (redirectsLeft <= 0) {
                            reject(new Error('Limite de redirecionamentos atingido.'));
                            return;
                        }
                        const nextUrl = new URL(res.headers.location, parsed).toString();
                        doRequest(nextUrl, redirectsLeft - 1);
                        return;
                    }

                    if (statusCode < 200 || statusCode >= 300) {
                        res.resume();
                        reject(new Error(`HTTP ${statusCode} ao baixar ${targetUrl}`));
                        return;
                    }

                    const totalBytes = parseInt(res.headers['content-length'] || '0', 10) || 0;
                    let downloaded = 0;
                    const chunks: Buffer[] = [];
                    let lastReportedPct = -1;

                    res.on('data', (chunk: Buffer) => {
                        chunks.push(chunk);
                        downloaded += chunk.length;
                        if (options.onProgress && totalBytes > 0) {
                            const pct = Math.min(99, Math.round((downloaded / totalBytes) * 100));
                            if (pct !== lastReportedPct) {
                                lastReportedPct = pct;
                                options.onProgress(pct);
                            }
                        }
                    });

                    res.on('end', () => {
                        if (options.onProgress) options.onProgress(100);
                        resolve(Buffer.concat(chunks));
                    });

                    res.on('error', reject);
                }
            );

            req.setTimeout(timeoutMs, () => {
                req.destroy(new Error(`Timeout (${timeoutMs}ms) ao acessar ${targetUrl}`));
            });
            req.on('error', reject);
        };

        doRequest(urlStr, maxRedirects);
    });
}

export class OtaBundleManager {
    private readonly userDataDir: string;
    private readonly bundlesRoot: string;
    private readonly statePath: string;
    private readonly bundledDistDir: string;
    private readonly nativeVersion: string;
    private readonly log: (msg: string) => void;

    private state: OtaState;
    private activeDistDir: string;
    private activeWebVersion: string;
    private isOtaActive: boolean;
    private lastManifest: WebUpdateManifest | null = null;
    private isChecking = false;

    constructor(opts: {
        userDataDir: string;
        bundledDistDir: string;
        nativeVersion: string;
        log?: (msg: string) => void;
    }) {
        this.userDataDir = opts.userDataDir;
        this.bundlesRoot = path.join(opts.userDataDir, 'ota-bundles');
        this.statePath = path.join(opts.userDataDir, 'ota-state.json');
        this.bundledDistDir = opts.bundledDistDir;
        this.nativeVersion = (opts.nativeVersion || '1.0.0').replace(/^v/, '');
        this.log = opts.log || (() => {});

        this.state = this.loadState();
        this.activeDistDir = this.bundledDistDir;
        this.activeWebVersion = this.nativeVersion;
        this.isOtaActive = false;

        this.resolveStartupBundle();
    }

    private loadState(): OtaState {
        try {
            if (fs.existsSync(this.statePath)) {
                const parsed = JSON.parse(fs.readFileSync(this.statePath, 'utf8'));
                return {
                    confirmedVersion: typeof parsed.confirmedVersion === 'string' ? parsed.confirmedVersion : null,
                    pendingVersion: typeof parsed.pendingVersion === 'string' ? parsed.pendingVersion : null,
                    stagedVersion: typeof parsed.stagedVersion === 'string' ? parsed.stagedVersion : null,
                    bootAttempts: typeof parsed.bootAttempts === 'number' ? parsed.bootAttempts : 0,
                    blacklistedVersions: Array.isArray(parsed.blacklistedVersions)
                        ? parsed.blacklistedVersions.filter((v: unknown) => typeof v === 'string')
                        : [],
                    lastCheckedAt: typeof parsed.lastCheckedAt === 'string' ? parsed.lastCheckedAt : undefined,
                };
            }
        } catch (err: any) {
            this.log(`[OTA] Erro ao ler ota-state.json (usando padrão): ${err?.message || err}`);
        }
        return {
            confirmedVersion: null,
            pendingVersion: null,
            stagedVersion: null,
            bootAttempts: 0,
            blacklistedVersions: [],
        };
    }

    private saveState(): void {
        try {
            writeAtomicSync(this.statePath, JSON.stringify(this.state, null, 2));
        } catch (err: any) {
            this.log(`[OTA] Erro ao salvar ota-state.json: ${err?.message || err}`);
        }
    }

    private getBundleDir(version: string): string {
        return path.join(this.bundlesRoot, version);
    }

    private hasValidBundle(version: string | null): boolean {
        if (!version) return false;
        if (this.state.blacklistedVersions.includes(version)) return false;
        // Apenas usa OTA se for estritamente mais novo que o bundle nativo embutido
        if (compareSemver(version, this.nativeVersion) <= 0) return false;
        const dir = this.getBundleDir(version);
        return fs.existsSync(path.join(dir, 'index.html'));
    }

    private resolveStartupBundle(): void {
        // Se havia um bundle staged aguardando próxima abertura, promove para pending
        if (this.state.stagedVersion && this.hasValidBundle(this.state.stagedVersion)) {
            this.state.pendingVersion = this.state.stagedVersion;
            this.state.stagedVersion = null;
            this.state.bootAttempts = 0;
        }

        // Watchdog de boot: se pending falhou >= 2 vezes sem confirmar saúde, faz rollback e coloca na blacklist
        if (this.state.pendingVersion) {
            if (this.state.bootAttempts >= 2) {
                const failedVer = this.state.pendingVersion;
                this.log(`[OTA] Watchdog: versão pendente v${failedVer} falhou ${this.state.bootAttempts}x. Revertendo e colocando em blacklist.`);
                if (!this.state.blacklistedVersions.includes(failedVer)) {
                    this.state.blacklistedVersions.push(failedVer);
                }
                this.state.pendingVersion = null;
                this.state.bootAttempts = 0;
                this.saveState();
            } else if (this.hasValidBundle(this.state.pendingVersion)) {
                this.state.bootAttempts += 1;
                this.activeDistDir = this.getBundleDir(this.state.pendingVersion);
                this.activeWebVersion = this.state.pendingVersion;
                this.isOtaActive = true;
                this.saveState();
                this.log(`[OTA] Boot com versão pendente v${this.activeWebVersion} (tentativa ${this.state.bootAttempts})`);
                return;
            } else {
                this.state.pendingVersion = null;
                this.state.bootAttempts = 0;
            }
        }

        // Caso contrário, tenta a última versão confirmada
        if (this.hasValidBundle(this.state.confirmedVersion)) {
            this.activeDistDir = this.getBundleDir(this.state.confirmedVersion!);
            this.activeWebVersion = this.state.confirmedVersion!;
            this.isOtaActive = true;
            this.log(`[OTA] Boot com versão confirmada v${this.activeWebVersion}`);
            this.saveState();
            return;
        }

        // Se o app nativo foi atualizado e agora é >= aos OTAs em disco, limpa os antigos
        if (this.state.confirmedVersion && compareSemver(this.state.confirmedVersion, this.nativeVersion) <= 0) {
            this.log(`[OTA] Versão nativa v${this.nativeVersion} >= OTA v${this.state.confirmedVersion}. Usando bundle embutido e limpando cache OTA.`);
            this.state.confirmedVersion = null;
            this.state.pendingVersion = null;
            this.state.stagedVersion = null;
            this.state.bootAttempts = 0;
            this.saveState();
            this.cleanupOldBundles();
        }

        this.activeDistDir = this.bundledDistDir;
        this.activeWebVersion = this.nativeVersion;
        this.isOtaActive = false;
        this.log(`[OTA] Boot com bundle embutido v${this.nativeVersion}`);
    }

    public getActiveDistDir(): string {
        return this.activeDistDir;
    }

    public getActiveWebVersion(): string {
        return this.activeWebVersion;
    }

    public getNativeVersion(): string {
        return this.nativeVersion;
    }

    public getIsOtaActive(): boolean {
        return this.isOtaActive;
    }

    public getStagedVersion(): string | null {
        return this.state.stagedVersion;
    }

    public isPendingConfirmation(): boolean {
        return Boolean(this.state.pendingVersion && this.state.pendingVersion === this.activeWebVersion);
    }

    public getLastManifest(): WebUpdateManifest | null {
        return this.lastManifest;
    }

    public getVersionInfo(isWindowsStore: boolean): VersionInfoPayload {
        const productId = this.lastManifest?.storeProductId || STORE_PRODUCT_ID;
        return {
            webVersion: this.activeWebVersion,
            nativeVersion: this.nativeVersion,
            isWindowsStore,
            isOtaActive: this.isOtaActive,
            stagedOtaVersion: this.state.stagedVersion,
            storeProductId: productId,
            storeDeepLink: this.lastManifest?.storeDeepLink || `ms-windows-store://pdp/?productid=${productId}`,
            storeWebUrl: this.lastManifest?.storeWebUrl || `https://apps.microsoft.com/detail/${productId}`,
        };
    }

    public markBootHealthy(): boolean {
        if (this.state.pendingVersion && this.state.pendingVersion === this.activeWebVersion) {
            const confirmed = this.state.pendingVersion;
            this.state.confirmedVersion = confirmed;
            this.state.pendingVersion = null;
            this.state.bootAttempts = 0;
            this.saveState();
            this.log(`[OTA] Saúde confirmada para v${confirmed}! Promovida para versão estável.`);
            this.cleanupOldBundles();
            return true;
        }
        return false;
    }

    /**
     * Reverts a pending OTA bundle that failed to boot or crashed before confirming health.
     * Returns true if a rollback actually occurred and the caller should reload the window.
     */
    public rollbackPending(reason: string): boolean {
        if (!this.state.pendingVersion) return false;
        const failedVer = this.state.pendingVersion;
        this.log(`[OTA] Rollback acionado para v${failedVer} (motivo: ${reason})`);

        if (!this.state.blacklistedVersions.includes(failedVer)) {
            this.state.blacklistedVersions.push(failedVer);
        }
        this.state.pendingVersion = null;
        this.state.bootAttempts = 0;

        if (this.hasValidBundle(this.state.confirmedVersion)) {
            this.activeDistDir = this.getBundleDir(this.state.confirmedVersion!);
            this.activeWebVersion = this.state.confirmedVersion!;
            this.isOtaActive = true;
        } else {
            this.activeDistDir = this.bundledDistDir;
            this.activeWebVersion = this.nativeVersion;
            this.isOtaActive = false;
        }

        this.saveState();
        return true;
    }

    /**
     * Activates a previously staged OTA bundle immediately so startLocalServer() serves it on next reload.
     */
    public activateStaged(): { activated: boolean; version: string | null } {
        const target = this.state.stagedVersion;
        if (!target || !this.hasValidBundle(target)) {
            return { activated: false, version: null };
        }
        this.state.pendingVersion = target;
        this.state.stagedVersion = null;
        this.state.bootAttempts = 1;
        this.activeDistDir = this.getBundleDir(target);
        this.activeWebVersion = target;
        this.isOtaActive = true;
        this.saveState();
        this.log(`[OTA] Versão staged v${target} ativada em ${this.activeDistDir}`);
        return { activated: true, version: target };
    }

    public async fetchManifest(forceRefresh = false): Promise<WebUpdateManifest | null> {
        const customUrl = (process.env.CONCORD_MANIFEST_URL || '').trim();
        const serverBase = (process.env.CONCORD_SERVER_URL || '').trim();
        const primaryUrl = customUrl
            || (serverBase ? `${serverBase.replace(/\/+$/, '')}/api/updates/manifest` : DEFAULT_SERVER_MANIFEST_URL);

        const urlsToTry: string[] = [
            forceRefresh && !primaryUrl.includes('?') ? `${primaryUrl}?refresh=1` : primaryUrl,
        ];
        if (!customUrl) {
            urlsToTry.push(GITHUB_FALLBACK_MANIFEST_URL);
        }

        for (const url of urlsToTry) {
            try {
                const raw = await httpGetBuffer(url, { timeoutMs: 8_000 });
                const parsed = JSON.parse(raw.toString('utf8')) as WebUpdateManifest;
                if (parsed && typeof parsed.webVersion === 'string' && typeof parsed.bundleUrl === 'string' && typeof parsed.sha256 === 'string') {
                    this.lastManifest = parsed;
                    this.state.lastCheckedAt = new Date().toISOString();
                    this.saveState();
                    return parsed;
                }
            } catch (err: any) {
                this.log(`[OTA] Falha ao buscar manifesto em ${url}: ${err?.message || err}`);
            }
        }
        return null;
    }

    /**
     * Checks manifest, verifies compatibility, downloads zip, checks SHA-256, extracts atomically and stages it.
     */
    public async checkAndStageUpdate(options: {
        forceRefresh?: boolean;
        onAvailable?: (manifest: WebUpdateManifest) => void;
        onProgress?: (percent: number, manifest: WebUpdateManifest) => void;
    } = {}): Promise<OtaCheckOutcome> {
        if (this.isChecking) {
            return { kind: 'up-to-date', manifest: this.lastManifest || undefined };
        }
        this.isChecking = true;
        try {
            const manifest = await this.fetchManifest(Boolean(options.forceRefresh));
            if (!manifest) {
                return { kind: 'manifest-unavailable' };
            }

            const targetWebVersion = manifest.webVersion.replace(/^v/i, '');
            const minNative = (manifest.minNativeVersion || this.nativeVersion).replace(/^v/i, '');
            const latestNative = (manifest.latestNativeVersion || targetWebVersion).replace(/^v/i, '');
            const nativeUpdateAvailable = compareSemver(latestNative, this.nativeVersion) > 0;

            // 1. Verifica se o core nativo atende ao mínimo exigido pela nova versão
            if (compareSemver(this.nativeVersion, minNative) < 0) {
                this.log(`[OTA] Atualização nativa obrigatória: native=${this.nativeVersion} < minNative=${minNative}`);
                return {
                    kind: 'native-required',
                    manifest,
                    nativeUpdateAvailable: true,
                };
            }

            // 2. Verifica se já estamos nessa versão (ou mais nova)
            if (compareSemver(targetWebVersion, this.activeWebVersion) <= 0) {
                return {
                    kind: 'up-to-date',
                    manifest,
                    nativeUpdateAvailable,
                };
            }

            // 3. Evita baixar versão que falhou anteriormente no boot
            if (this.state.blacklistedVersions.includes(targetWebVersion)) {
                this.log(`[OTA] Versão v${targetWebVersion} está na blacklist local; ignorando OTA.`);
                return {
                    kind: 'up-to-date',
                    manifest,
                    nativeUpdateAvailable,
                };
            }

            // 4. Se já estiver staged em disco e íntegra, reutiliza
            if (this.state.stagedVersion === targetWebVersion && this.hasValidBundle(targetWebVersion)) {
                return {
                    kind: 'ota-staged',
                    manifest,
                    stagedVersion: targetWebVersion,
                    nativeUpdateAvailable,
                };
            }

            // 5. Baixa o bundle ZIP
            options.onAvailable?.(manifest);
            this.log(`[OTA] Baixando bundle v${targetWebVersion} de ${manifest.bundleUrl}...`);
            const zipBuf = await httpGetBuffer(manifest.bundleUrl, {
                timeoutMs: 60_000,
                onProgress: (pct) => options.onProgress?.(pct, manifest),
            });

            // 6. Valida SHA-256 obrigatório
            const computedHash = crypto.createHash('sha256').update(zipBuf).digest('hex').toLowerCase();
            const expectedHash = manifest.sha256.trim().toLowerCase();
            if (computedHash !== expectedHash) {
                throw new Error(`SHA-256 divergente! Esperado ${expectedHash.slice(0, 12)}..., obtido ${computedHash.slice(0, 12)}...`);
            }

            // 7. Extrai em diretório temporário e move atomicamente
            fs.mkdirSync(this.bundlesRoot, { recursive: true });
            const tempDir = path.join(this.bundlesRoot, `.tmp-${targetWebVersion}-${Date.now()}`);
            const finalDir = this.getBundleDir(targetWebVersion);

            try {
                const count = extractZipSafely(zipBuf, tempDir);
                if (!fs.existsSync(path.join(tempDir, 'index.html'))) {
                    throw new Error('Bundle OTA inválido: index.html ausente após extração.');
                }
                if (fs.existsSync(finalDir)) {
                    fs.rmSync(finalDir, { recursive: true, force: true });
                }
                fs.renameSync(tempDir, finalDir);
                this.log(`[OTA] Bundle v${targetWebVersion} verificado (SHA-256 OK) e extraído (${count} arquivos) em ${finalDir}`);
            } catch (extractErr) {
                try {
                    if (fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true });
                } catch {}
                throw extractErr;
            }

            this.state.stagedVersion = targetWebVersion;
            this.saveState();
            this.cleanupOldBundles();

            return {
                kind: 'ota-staged',
                manifest,
                stagedVersion: targetWebVersion,
                nativeUpdateAvailable,
            };
        } catch (err: any) {
            const msg = err?.message || String(err);
            this.log(`[OTA] Erro durante checkAndStageUpdate: ${msg}`);
            return { kind: 'error', errorMessage: msg };
        } finally {
            this.isChecking = false;
        }
    }

    private cleanupOldBundles(): void {
        try {
            if (!fs.existsSync(this.bundlesRoot)) return;
            const keep = new Set<string>(
                [
                    this.activeWebVersion,
                    this.state.confirmedVersion,
                    this.state.pendingVersion,
                    this.state.stagedVersion,
                ].filter((v): v is string => Boolean(v))
            );

            for (const entry of fs.readdirSync(this.bundlesRoot)) {
                if (!keep.has(entry)) {
                    const full = path.join(this.bundlesRoot, entry);
                    try {
                        fs.rmSync(full, { recursive: true, force: true });
                        this.log(`[OTA] Removido bundle antigo: ${entry}`);
                    } catch {}
                }
            }
        } catch {}
    }
}
