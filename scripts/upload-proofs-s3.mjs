#!/usr/bin/env node
/**
 * upload-proofs-s3.mjs — H-3 / H-52 Visual Proofs Manifest, Retention Pruning & S3 SigV4 Uploader.
 *
 * Uses pure Node.js 22+ built-ins (`node:crypto`, `fetch`, `node:fs`) — zero heavy SDK deps,
 * zero hardcoded secrets. Compatible with Selectel S3, Yandex Object Storage, MinIO & AWS S3.
 *
 * Usage:
 *   node scripts/upload-proofs-s3.mjs --manifest-only
 *   node scripts/upload-proofs-s3.mjs --dry-run
 *   node scripts/upload-proofs-s3.mjs --prune-older-days=14 --dry-run
 *   node scripts/upload-proofs-s3.mjs --upload --prune-older-days=7
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp)$/i;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, "..");

function toPosix(relPath) {
	return relPath.replaceAll("\\", "/");
}

function encodeS3UriPath(objectKey) {
	return objectKey
		.split("/")
		.map((seg) => encodeURIComponent(seg))
		.join("/");
}

function sha256Hex(buf) {
	return crypto.createHash("sha256").update(buf).digest("hex");
}

function hmacSha256(key, data) {
	return crypto.createHmac("sha256", key).update(data, "utf8").digest();
}

export function buildSigV4Headers(params) {
	const {
		method,
		endpointUrl,
		region,
		bucket,
		objectKey,
		accessKey,
		secretKey,
		payloadHash,
		contentType,
		cacheControl,
		now = new Date(),
	} = params;

	const parsedUrl = new URL(endpointUrl);
	const host = parsedUrl.host;
	const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
	const dateStamp = amzDate.slice(0, 8);

	const basePath = parsedUrl.pathname.replace(/\/+$/, "");
	const canonicalUri = `${basePath}/${encodeURIComponent(bucket)}/${encodeS3UriPath(objectKey)}`.replace(
		/\/+/g,
		"/",
	);

	const headersLower = {
		...(cacheControl ? { "cache-control": cacheControl } : {}),
		...(contentType ? { "content-type": contentType } : {}),
		host,
		"x-amz-content-sha256": payloadHash,
		"x-amz-date": amzDate,
	};

	const signedHeaderKeys = Object.keys(headersLower).sort();
	const canonicalHeaders = signedHeaderKeys.map((k) => `${k}:${headersLower[k]}\n`).join("");
	const signedHeaders = signedHeaderKeys.join(";");
	const canonicalRequest = [
		method.toUpperCase(),
		canonicalUri,
		"",
		canonicalHeaders,
		signedHeaders,
		payloadHash,
	].join("\n");

	const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
	const stringToSign = [
		"AWS4-HMAC-SHA256",
		amzDate,
		credentialScope,
		sha256Hex(Buffer.from(canonicalRequest, "utf8")),
	].join("\n");

	const kDate = hmacSha256(`AWS4${secretKey}`, dateStamp);
	const kRegion = hmacSha256(kDate, region);
	const kService = hmacSha256(kRegion, "s3");
	const kSigning = hmacSha256(kService, "aws4_request");
	const signature = crypto.createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");

	const authorization = `AWS4-HMAC-SHA256 Credential=${accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
	const targetUrl = `${parsedUrl.origin}${canonicalUri}`;

	return {
		targetUrl,
		headers: {
			...(cacheControl ? { "Cache-Control": cacheControl } : {}),
			...(contentType ? { "Content-Type": contentType } : {}),
			"x-amz-content-sha256": payloadHash,
			"x-amz-date": amzDate,
			Authorization: authorization,
		},
	};
}

export function collectProofAssets(targetDir) {
	if (!fs.existsSync(targetDir)) return [];
	const items = [];
	const walk = (dir) => {
		for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
			const full = path.join(dir, ent.name);
			if (ent.isDirectory()) {
				walk(full);
			} else if (ent.isFile() && IMAGE_EXT_RE.test(ent.name)) {
				const st = fs.statSync(full);
				const rel = toPosix(path.relative(targetDir, full));
				const domain = rel.includes("/") ? rel.split("/")[0] : "(root)";
				items.push({
					absolutePath: full,
					relativePath: rel,
					domain,
					sizeBytes: st.size,
					mtimeMs: st.mtimeMs,
					modifiedAt: new Date(st.mtimeMs).toISOString(),
				});
			}
		}
	};
	walk(targetDir);
	items.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
	return items;
}

export function buildManifestEntries(proofsDir, assets) {
	const byDomain = new Map();
	let totalBytes = 0;
	const entries = assets.map((asset) => {
		const buf = fs.readFileSync(asset.absolutePath);
		const sha256 = sha256Hex(buf);
		totalBytes += asset.sizeBytes;
		const domStats = byDomain.get(asset.domain) ?? { files: 0, bytes: 0, newest: "" };
		domStats.files += 1;
		domStats.bytes += asset.sizeBytes;
		if (asset.modifiedAt > domStats.newest) domStats.newest = asset.modifiedAt;
		byDomain.set(asset.domain, domStats);
		return {
			path: toPosix(path.join("docs/proofs", asset.relativePath)),
			domain: asset.domain,
			sizeBytes: asset.sizeBytes,
			sha256,
			modifiedAt: asset.modifiedAt,
		};
	});

	return {
		generatedAt: new Date().toISOString(),
		proofsRoot: toPosix(path.basename(proofsDir)),
		totalFiles: entries.length,
		totalBytes,
		totalMb: Number((totalBytes / 1048576).toFixed(2)),
		domains: [...byDomain.entries()]
			.map(([domain, stats]) => ({
				domain,
				files: stats.files,
				mb: Number((stats.bytes / 1048576).toFixed(2)),
				newest: stats.newest.slice(0, 10),
			}))
			.sort((a, b) => b.mb - a.mb),
		assets: entries,
	};
}

export function pruneExpiredProofAssets(assets, olderThanDays, options = {}) {
	const nowMs = options.nowMs ?? Date.now();
	const dryRun = Boolean(options.dryRun);
	const cutoffMs = nowMs - olderThanDays * 86_400_000;
	const removed = [];
	for (const asset of assets) {
		if (asset.mtimeMs < cutoffMs) {
			if (!dryRun && fs.existsSync(asset.absolutePath)) {
				fs.unlinkSync(asset.absolutePath);
			}
			removed.push(asset.relativePath);
		}
	}
	return removed;
}

function contentTypeForExt(filePath) {
	const ext = path.extname(filePath).toLowerCase();
	if (ext === ".png") return "image/png";
	if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
	if (ext === ".webp") return "image/webp";
	return "application/octet-stream";
}

export async function uploadSingleAsset(asset, config, fetchImpl = fetch) {
	const body = fs.readFileSync(asset.absolutePath);
	const payloadHash = sha256Hex(body);
	const objectKey = `${config.prefix}/${asset.relativePath}`.replace(/^\/+/, "");
	const signed = buildSigV4Headers({
		method: "PUT",
		endpointUrl: config.endpoint,
		region: config.region,
		bucket: config.bucket,
		objectKey,
		accessKey: config.accessKey,
		secretKey: config.secretKey,
		payloadHash,
		contentType: contentTypeForExt(asset.absolutePath),
		cacheControl: "public, max-age=31536000, immutable",
	});

	let lastErr = null;
	for (let attempt = 1; attempt <= 3; attempt += 1) {
		try {
			const res = await fetchImpl(signed.targetUrl, {
				method: "PUT",
				headers: signed.headers,
				body,
				signal: AbortSignal.timeout(15_000),
			});
			if (res.ok) {
				const publicUrl = `${config.publicBaseUrl.replace(/\/+$/, "")}/${encodeS3UriPath(objectKey)}`;
				return {
					relativePath: asset.relativePath,
					domain: asset.domain,
					sha256: payloadHash,
					url: publicUrl,
				};
			}
			lastErr = new Error(`S3 PUT ${res.status} for ${objectKey}`);
			if (res.status < 500 && res.status !== 429) {
				throw lastErr;
			}
		} catch (err) {
			lastErr = err instanceof Error ? err : new Error(String(err));
			if (attempt === 3) throw lastErr;
		}
	}
	throw lastErr ?? new Error(`Failed uploading ${objectKey}`);
}

export async function runProofsSync(options = {}) {
	const root = options.rootDir ?? DEFAULT_ROOT;
	const proofsDir = path.join(root, "docs", "proofs");
	const manifestPath = path.join(proofsDir, "PROOFS_MANIFEST.json");
	const dryRun = Boolean(options.dryRun);
	const manifestOnly = Boolean(options.manifestOnly);
	const upload = Boolean(options.upload);
	const pruneDays =
		typeof options.pruneOlderDays === "number" && Number.isFinite(options.pruneOlderDays)
			? options.pruneOlderDays
			: null;

	const assets = collectProofAssets(proofsDir);
	const manifest = buildManifestEntries(proofsDir, assets);
	if (!dryRun || manifestOnly) {
		fs.mkdirSync(proofsDir, { recursive: true });
		fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
	}

	const uploaded = [];
	if (upload && assets.length > 0) {
		const env = options.env ?? process.env;
		const endpoint = env.DENTE_PROOFS_S3_ENDPOINT?.trim() ?? "";
		const region = env.DENTE_PROOFS_S3_REGION?.trim() || "ru-central1";
		const bucket = env.DENTE_PROOFS_S3_BUCKET?.trim() ?? "";
		const accessKey = env.DENTE_PROOFS_S3_ACCESS_KEY?.trim() ?? "";
		const secretKey = env.DENTE_PROOFS_S3_SECRET_KEY?.trim() ?? "";
		const publicBaseUrl = env.DENTE_PROOFS_S3_PUBLIC_BASE_URL?.trim() || `${endpoint.replace(/\/+$/, "")}/${bucket}`;

		if (!endpoint || !bucket || !accessKey || !secretKey) {
			if (!dryRun) {
				const err = new Error(
					"Missing DENTE_PROOFS_S3_ENDPOINT / DENTE_PROOFS_S3_BUCKET / DENTE_PROOFS_S3_ACCESS_KEY / DENTE_PROOFS_S3_SECRET_KEY",
				);
				err.exitCode = 2;
				throw err;
			}
		} else if (!dryRun) {
			const prefix = `proofs/${new Date().toISOString().slice(0, 10)}`;
			const concurrency = 4;
			const queue = [...assets];
			const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
				while (queue.length > 0) {
					const next = queue.shift();
					if (!next) continue;
					const res = await uploadSingleAsset(
						next,
						{ endpoint, region, bucket, accessKey, secretKey, publicBaseUrl, prefix },
						options.fetchImpl ?? fetch,
					);
					uploaded.push(res);
				}
			});
			await Promise.all(workers);

			const linksByDomain = new Map();
			for (const item of uploaded) {
				const arr = linksByDomain.get(item.domain) ?? [];
				arr.push(item);
				linksByDomain.set(item.domain, arr);
			}
			for (const [domain, rows] of linksByDomain) {
				const domainDir = domain === "(root)" ? proofsDir : path.join(proofsDir, domain);
				fs.mkdirSync(domainDir, { recursive: true });
				const md = [
					`# Visual Proofs Index — ${domain}`,
					"",
					...rows.map((r) => `- [${r.relativePath}](${r.url}) (\`${r.sha256.slice(0, 12)}\`)`),
					"",
				].join("\n");
				fs.writeFileSync(path.join(domainDir, "PROOF_LINKS.md"), md, "utf8");
			}
		}
	}

	const pruned =
		pruneDays !== null && pruneDays >= 0
			? pruneExpiredProofAssets(assets, pruneDays, { dryRun, nowMs: options.nowMs })
			: [];

	return {
		manifestPath: toPosix(path.relative(root, manifestPath)),
		totalFiles: manifest.totalFiles,
		totalMb: manifest.totalMb,
		uploadedCount: uploaded.length,
		prunedCount: pruned.length,
		pruned,
	};
}

function parseCliArgs(argv) {
	const dryRun = argv.includes("--dry-run");
	const manifestOnly = argv.includes("--manifest-only");
	const upload = argv.includes("--upload");
	let pruneOlderDays = null;
	for (const arg of argv) {
		if (arg.startsWith("--prune-older-days=")) {
			const n = Number(arg.slice("--prune-older-days=".length));
			if (Number.isFinite(n) && n >= 0) pruneOlderDays = n;
		}
	}
	return { dryRun, manifestOnly, upload, pruneOlderDays };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
	runProofsSync(parseCliArgs(process.argv.slice(2)))
		.then((res) => {
			console.log(JSON.stringify(res, null, 2));
		})
		.catch((err) => {
			console.error(err instanceof Error ? err.message : String(err));
			process.exit(err && typeof err.exitCode === "number" ? err.exitCode : 1);
		});
}
