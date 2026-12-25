/**
 * apps/api/src/services/scanner/scannerLodGenerator.ts
 *
 * Mesh LOD Generator (MeshSimplify.exe Bridge with Graceful Fallback).
 */

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("scannerLodGenerator");
const execFileAsync = promisify(execFile);

const MESH_SIMPLIFY_CANDIDATES = [
	process.env.MESH_SIMPLIFY_BIN,
	path.join(process.cwd(), "tools", "MeshSimplify.exe"),
	"C:\\Program Files\\3dscanner\\MeshSimplify.exe",
	"MeshSimplify.exe",
].filter((p): p is string => Boolean(p));

async function findMeshSimplifyBin(): Promise<string | null> {
	for (const candidate of MESH_SIMPLIFY_CANDIDATES) {
		try {
			await fs.access(candidate);
			return candidate;
		} catch (err: unknown) {
			logger.debug({ err: safeLogError(err), candidate }, "MeshSimplify candidate not accessible");
		}
	}
	return null;
}

/**
 * Attempts to generate a reduced-polygon LOD1 preview mesh (e.g. 50,000 faces / ~3MB).
 * Returns true if LOD1 file was created successfully, false if tool unavailable or failed.
 */
export async function generateLod1Mesh(
	inputPath: string,
	outputPath: string,
	targetFaces = 50000,
): Promise<boolean> {
	if (
		!inputPath ||
		!outputPath ||
		inputPath.includes("\0") ||
		outputPath.includes("\0")
	) {
		logger.warn({ inputPath, outputPath }, "Invalid path passed to LOD1 mesh generator");
		return false;
	}
	if (!Number.isInteger(targetFaces) || targetFaces < 100 || targetFaces > 1_000_000) {
		logger.warn({ targetFaces }, "targetFaces out of safe bounds (100..1000000)");
		return false;
	}
	try {
		const bin = await findMeshSimplifyBin();
		if (!bin) {
			return false;
		}

		await execFileAsync(bin, ["-i", inputPath, "-o", outputPath, "-f", String(targetFaces)], {
			timeout: 15000,
			windowsHide: true,
			maxBuffer: 1024 * 1024,
		});

		const stats = await fs.stat(outputPath);
		return stats.size > 0;
	} catch (err: unknown) {
		await fs.unlink(outputPath).catch((unlinkErr: unknown) => {
			logger.debug({ err: safeLogError(unlinkErr), outputPath }, "Partial LOD1 cleanup skipped");
		});
		logger.warn({ err: safeLogError(err), inputPath, outputPath }, "LOD1 mesh generation failed");
		return false;
	}
}
