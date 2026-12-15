import type fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import type { TenantDb } from "../../../db/client.js";
import { withTenantReadCtx } from "../../../db/rls.js";
import { attachments, imagingStudies } from "../../../db/schema.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import { UPLOADS_DIR } from "../../../routes/fileModules/common.js";
import { dicomStoragePackagingService } from "../../dicom/DicomStoragePackagingService.js";
import {
	defaultScansBaseDir,
	normalizeCandidateRelativeUnderRoot,
	normalizePosixRelativePath,
	resolveSafeVaultTarget,
} from "./mediaVaultPathsAndManifest.pure.js";
import {
	type CreateMediaVaultBackupOptions,
	type DiscoveredMediaSource,
	type MediaRootKind,
	MediaVaultPathTraversalError,
	UUID_REGEX,
} from "./mediaVaultTypes.js";

const logger = createApiLogger("mediaVaultSync");

export async function assertNoSymlinkInHierarchy(
	rootDir: string,
	targetPath: string,
): Promise<void> {
	const resolvedRoot = path.resolve(rootDir);
	const rel = path.relative(resolvedRoot, targetPath);
	if (rel.startsWith("..") || path.isAbsolute(rel)) {
		throw new MediaVaultPathTraversalError(
			`Target escapes root during symlink check: ${targetPath}`,
		);
	}
	const parts = rel.split(path.sep).filter((p) => p.length > 0);
	let current = resolvedRoot;
	for (const part of parts) {
		current = path.join(current, part);
		try {
			const lst = await fsp.lstat(current);
			if (lst.isSymbolicLink()) {
				throw new MediaVaultPathTraversalError(
					`Symbolic link disallowed inside tenant media jail: ${current}`,
				);
			}
		} catch (err) {
			if (err instanceof MediaVaultPathTraversalError) throw err;
			const code =
				isPlainRecord(err) && typeof err.code === "string" ? err.code : "";
			if (code === "ENOENT") {
				break;
			}
			throw err;
		}
	}
}

export async function walkRegularFilesRecursive(
	rootDir: string,
	subPath = "",
): Promise<string[]> {
	const targetDir = subPath ? path.join(rootDir, subPath) : rootDir;
	let entries: fs.Dirent[];
	try {
		const lst = await fsp.lstat(targetDir);
		if (lst.isSymbolicLink() || !lst.isDirectory()) return [];
		entries = await fsp.readdir(targetDir, { withFileTypes: true });
	} catch (err) {
		const code =
			isPlainRecord(err) && typeof err.code === "string" ? err.code : "";
		if (code === "ENOENT" || code === "ENOTDIR") return [];
		throw err;
	}

	const collected: string[] = [];
	const sorted = [...entries].sort((a, b) => a.name.localeCompare(b.name));
	for (const entry of sorted) {
		if (entry.isSymbolicLink()) continue;
		const rel = subPath ? `${subPath}/${entry.name}` : entry.name;
		if (entry.isDirectory()) {
			const nested = await walkRegularFilesRecursive(rootDir, rel);
			collected.push(...nested);
		} else if (entry.isFile() && !entry.name.endsWith(".part")) {
			collected.push(normalizePosixRelativePath(rel));
		}
	}
	return collected;
}

export async function fetchTenantMediaPathsInTx(
	tx: TenantDb,
	organizationId: string,
): Promise<{
	readonly attachmentRows: ReadonlyArray<{ storagePath: string }>;
	readonly dicomRows: ReadonlyArray<{ storagePath: string | null }>;
}> {
	const attachmentRows = await tx
		.select({ storagePath: attachments.storagePath })
		.from(attachments)
		.where(eq(attachments.organizationId, organizationId));
	const dicomRows = await tx
		.select({ storagePath: imagingStudies.storagePath })
		.from(imagingStudies)
		.where(eq(imagingStudies.organizationId, organizationId));
	return { attachmentRows, dicomRows };
}

export async function discoverTenantMediaSources(
	organizationId: string,
	options: CreateMediaVaultBackupOptions,
): Promise<DiscoveredMediaSource[]> {
	const uploadsRoot = path.resolve(options.uploadsDir ?? UPLOADS_DIR);
	const dicomRoot = path.resolve(
		options.dicomDir ?? dicomStoragePackagingService.getSystemStorageDir(),
	);
	const scansRoot = path.resolve(options.scansDir ?? defaultScansBaseDir());
	const orgScansRoot = path.join(scansRoot, path.basename(organizationId));

	const discovered = new Map<string, DiscoveredMediaSource>();
	const addCandidate = async (
		rootKind: MediaRootKind,
		rootDir: string,
		rawRel: string,
	): Promise<void> => {
		try {
			const { resolvedPath, normalizedRelativePath } = resolveSafeVaultTarget(
				rootDir,
				rawRel,
			);
			await assertNoSymlinkInHierarchy(rootDir, resolvedPath);
			const st = await fsp.lstat(resolvedPath);
			if (!st.isFile() || st.isSymbolicLink()) return;
			const key = `${rootKind}:${normalizedRelativePath}`;
			if (!discovered.has(key)) {
				discovered.set(key, {
					rootKind,
					rootDir,
					relativePath: normalizedRelativePath,
					sourcePath: resolvedPath,
				});
			}
		} catch (err) {
			if (err instanceof MediaVaultPathTraversalError) {
				logger.warn(
					{ err: err.message, organizationId, rootKind, rawRel },
					"Rejected suspicious media source path outside tenant jail",
				);
				return;
			}
			const code =
				isPlainRecord(err) && typeof err.code === "string" ? err.code : "";
			if (code !== "ENOENT") {
				logger.debug(
					{ err: safeLogError(err), organizationId, rootKind, rawRel },
					"Skipping inaccessible media source during discovery",
				);
			}
		}
	};

	const uploadRelPaths = new Set<string>(
		options.extraUploadRelativePaths ?? [],
	);
	const dicomRelPaths = new Set<string>(
		options.extraDicomRelativePaths ?? [],
	);

	// 1. DB discovery for tenant-scoped attachments & DICOM studies
	if (!options.skipDbDiscovery && UUID_REGEX.test(organizationId)) {
		try {
			const dbMedia = await withTenantReadCtx(organizationId, (tx) =>
				fetchTenantMediaPathsInTx(tx, organizationId),
			);

			for (const row of dbMedia.attachmentRows) {
				const rel = normalizeCandidateRelativeUnderRoot(
					uploadsRoot,
					row.storagePath,
				);
				if (rel) uploadRelPaths.add(rel);
			}
			for (const row of dbMedia.dicomRows) {
				if (!row.storagePath) continue;
				const rel = normalizeCandidateRelativeUnderRoot(
					dicomRoot,
					row.storagePath,
				);
				if (!rel) continue;
				const { resolvedPath } = resolveSafeVaultTarget(dicomRoot, rel);
				try {
					const st = await fsp.lstat(resolvedPath);
					if (st.isDirectory()) {
						const nested = await walkRegularFilesRecursive(dicomRoot, rel);
						for (const childRel of nested) dicomRelPaths.add(childRel);
					} else if (st.isFile()) {
						dicomRelPaths.add(rel);
					}
				} catch (dicomStatErr) {
					logger.debug(
						{ err: safeLogError(dicomStatErr), organizationId, rel },
						"DICOM storage path not found on local host",
					);
				}
			}
		} catch (dbErr) {
			logger.warn(
				{ err: safeLogError(dbErr), organizationId },
				"Failed to query tenant attachment/DICOM metadata for media vault sync",
			);
		}
	}

	// 2. Org-scoped subdirectories under uploads/dicom (if present)
	for (const rel of await walkRegularFilesRecursive(
		uploadsRoot,
		path.basename(organizationId),
	)) {
		uploadRelPaths.add(rel);
	}
	for (const rel of await walkRegularFilesRecursive(
		dicomRoot,
		path.basename(organizationId),
	)) {
		dicomRelPaths.add(rel);
	}

	for (const rel of uploadRelPaths) {
		await addCandidate("uploads", uploadsRoot, rel);
	}
	for (const rel of dicomRelPaths) {
		try {
			const { resolvedPath } = resolveSafeVaultTarget(dicomRoot, rel);
			const st = await fsp.lstat(resolvedPath);
			if (st.isDirectory()) {
				for (const nestedRel of await walkRegularFilesRecursive(
					dicomRoot,
					rel,
				)) {
					await addCandidate("dicom", dicomRoot, nestedRel);
				}
				continue;
			}
		} catch (dirStatErr) {
			logger.debug(
				{ err: safeLogError(dirStatErr), organizationId, rel },
				"Extra DICOM candidate path not readable as dir",
			);
		}
		await addCandidate("dicom", dicomRoot, rel);
	}

	// 3. 3D Scans root is strictly jailed per-org: storage/scans/<orgId>/<sessionId>/...
	for (const rel of await walkRegularFilesRecursive(orgScansRoot)) {
		await addCandidate("scans", orgScansRoot, rel);
	}

	return [...discovered.values()].sort((a, b) =>
		`${a.rootKind}:${a.relativePath}`.localeCompare(
			`${b.rootKind}:${b.relativePath}`,
		),
	);
}
