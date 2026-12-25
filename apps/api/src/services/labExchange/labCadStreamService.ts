import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
	LAB_CAD_FORMAT_VALUES,
	LAB_REVISION_STAGE_VALUES,
	type LabCadFormat,
	type LabRevisionStage,
} from "@dental/shared";
import { and, asc, desc, eq, isNotNull, max } from "drizzle-orm";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { labOrderRevisions, labOrders } from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { LabExchangeDomainError } from "./labExchangeErrors.js";

const cadLog = createApiLogger("labCadStreamService");

export const CAD_STREAM_CHUNK_BYTES = 64 * 1024;
export const MAX_CAD_STREAM_BYTES = 250 * 1024 * 1024;

function parseLabCadFormat(raw: string | null | undefined): LabCadFormat | null {
	if (!raw) return null;
	for (const candidate of LAB_CAD_FORMAT_VALUES) {
		if (candidate === raw) return candidate;
	}
	return null;
}

function parseLabRevisionStage(raw: string | null | undefined): LabRevisionStage {
	if (raw) {
		for (const candidate of LAB_REVISION_STAGE_VALUES) {
			if (candidate === raw) return candidate;
		}
	}
	return "initial";
}

const SAFE_UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const CAD_MIME_BY_FORMAT: Record<LabCadFormat, string> = {
	stl: "model/stl",
	ply: "model/ply",
	obj: "model/obj",
	dcm: "application/dicom",
	zip: "application/zip",
};

function getCadStorageRoot(overrideRoot?: string | undefined): string {
	return path.resolve(
		overrideRoot ??
			process.env.DENTE_LAB_CAD_DIR ??
			path.join(process.cwd(), ".data", "lab_exchange_cad"),
	);
}

function containsUnsafePathToken(value: string): boolean {
	return (
		value.includes("\0") ||
		value.includes("..") ||
		value.includes("/") ||
		value.includes("\\") ||
		/%2e/i.test(value) ||
		/%2f/i.test(value) ||
		/%5c/i.test(value) ||
		/%00/i.test(value)
	);
}

function sanitizeCadFileName(rawName: string | undefined): {
	safeFileName: string;
	format: LabCadFormat;
} {
	const candidate = (rawName ?? "model.stl").trim();
	if (!candidate) {
		throw new LabExchangeDomainError(
			400,
			"InvalidCadFile",
			"Имя CAD-файла не может быть пустым.",
		);
	}
	if (containsUnsafePathToken(candidate)) {
		throw new LabExchangeDomainError(
			400,
			"InvalidCadFile",
			"Имя CAD-файла содержит недопустимые символы пути.",
		);
	}
	let decoded = candidate;
	try {
		for (let i = 0; i < 2; i += 1) {
			const next = decodeURIComponent(decoded);
			if (next === decoded) break;
			if (containsUnsafePathToken(next)) {
				throw new LabExchangeDomainError(
					400,
					"InvalidCadFile",
					"Имя CAD-файла содержит закодированный обход каталога.",
				);
			}
			decoded = next;
		}
	} catch (err: unknown) {
		if (err instanceof LabExchangeDomainError) throw err;
		throw new LabExchangeDomainError(
			400,
			"InvalidCadFile",
			"Некорректная кодировка имени CAD-файла.",
		);
	}
	const clean = path.basename(decoded).replace(/[^a-zA-Z0-9._-]/g, "_");
	if (!clean || clean.startsWith(".")) {
		throw new LabExchangeDomainError(
			400,
			"InvalidCadFile",
			"Имя CAD-файла должно содержать корректное базовое имя.",
		);
	}
	const dotIdx = clean.lastIndexOf(".");
	if (dotIdx <= 0 || dotIdx === clean.length - 1) {
		throw new LabExchangeDomainError(
			400,
			"InvalidCadFile",
			"Имя CAD-файла должно содержать допустимое расширение (.stl, .ply, .obj, .dcm, .zip).",
		);
	}
	const ext = clean.slice(dotIdx + 1).toLowerCase();
	const format = parseLabCadFormat(ext);
	if (!format) {
		throw new LabExchangeDomainError(
			400,
			"InvalidCadFile",
			`Неподдерживаемый формат CAD-файла .${ext}. Разрешены: stl, ply, obj, dcm, zip.`,
		);
	}
	return {
		safeFileName: clean.slice(0, 140),
		format,
	};
}

function resolveCadPathInJail(
	storageKey: string,
	overrideRoot?: string | undefined,
): string {
	const normalized = storageKey.replace(/\\/g, "/").trim();
	if (
		!normalized ||
		normalized.includes("\0") ||
		normalized.includes("..") ||
		normalized.startsWith("/") ||
		!/^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}_[a-zA-Z0-9._-]+$/i.test(
			normalized,
		)
	) {
		throw new LabExchangeDomainError(
			400,
			"InvalidCadFile",
			"Некорректный ключ CAD-файла.",
		);
	}
	const root = getCadStorageRoot(overrideRoot);
	const resolved = path.resolve(root, normalized);
	if (!resolved.startsWith(root + path.sep)) {
		throw new LabExchangeDomainError(
			403,
			"InvalidCadFile",
			"Доступ за пределы каталога CAD запрещён.",
		);
	}
	return resolved;
}

async function assertNoSymlinkEscape(
	rootDir: string,
	targetPath: string,
	checkExistingTarget: boolean,
): Promise<fs.Stats | null> {
	let realRoot: string;
	try {
		const rootLstat = await fs.promises.lstat(rootDir);
		if (rootLstat.isSymbolicLink()) {
			throw new LabExchangeDomainError(
				403,
				"InvalidCadFile",
				"Корневой каталог CAD не должен быть символьной ссылкой.",
			);
		}
		realRoot = await fs.promises.realpath(rootDir);
	} catch (err: unknown) {
		if (err instanceof LabExchangeDomainError) throw err;
		throw new LabExchangeDomainError(
			404,
			"CadFileNotFound",
			"Каталог CAD-файлов недоступен.",
		);
	}

	const relative = path.relative(rootDir, targetPath);
	if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
		throw new LabExchangeDomainError(
			403,
			"InvalidCadFile",
			"Доступ за пределы каталога CAD запрещён.",
		);
	}

	const segments = relative.split(path.sep);
	let cursor = rootDir;
	for (let i = 0; i < segments.length - 1; i += 1) {
		cursor = path.join(cursor, segments[i] ?? "");
		const dirStat = await fs.promises.lstat(cursor);
		if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
			throw new LabExchangeDomainError(
				403,
				"InvalidCadFile",
				"Обнаружена недопустимая символьная ссылка в каталоге CAD.",
			);
		}
	}

	const realParent = await fs.promises.realpath(path.dirname(targetPath));
	if (realParent !== realRoot && !realParent.startsWith(realRoot + path.sep)) {
		throw new LabExchangeDomainError(
			403,
			"InvalidCadFile",
			"Доступ за пределы реального каталога CAD запрещён.",
		);
	}

	if (!checkExistingTarget) {
		return null;
	}

	const targetLstat = await fs.promises.lstat(targetPath);
	if (targetLstat.isSymbolicLink() || !targetLstat.isFile()) {
		throw new LabExchangeDomainError(
			403,
			"InvalidCadFile",
			"Чтение символьных ссылок вместо CAD-файла запрещено.",
		);
	}
	const realTarget = await fs.promises.realpath(targetPath);
	if (!realTarget.startsWith(realRoot + path.sep)) {
		throw new LabExchangeDomainError(
			403,
			"InvalidCadFile",
			"Файл CAD ссылается за пределы разрешённого каталога.",
		);
	}
	return targetLstat;
}

export interface StreamCadUploadInput {
	organizationId: string;
	orderId: string;
	partnerFilterId: string | null;
	actorKind: "clinic_staff" | "lab_partner";
	actorId: string | null;
	fileName?: string | undefined;
	stage?: string | undefined;
	comment?: string | undefined;
	sourceStream: Readable;
	storageRootDir?: string | undefined;
}

export interface StreamCadUploadResult {
	revisionId: string;
	revisionNumber: number;
	cadFileAssetId: string;
	cadStorageKey: string;
	cadFileName: string;
	cadFileFormat: LabCadFormat;
	cadFileSizeBytes: number;
	cadSha256: string;
}

export async function streamCadUploadToOrder(
	input: StreamCadUploadInput,
): Promise<StreamCadUploadResult> {
	if (!SAFE_UUID_RE.test(input.organizationId) || !SAFE_UUID_RE.test(input.orderId)) {
		throw new LabExchangeDomainError(
			400,
			"BadRequest",
			"Некорректный идентификатор клиники или наряда.",
		);
	}

	const stageValue: LabRevisionStage = parseLabRevisionStage(input.stage);
	const { safeFileName, format } = sanitizeCadFileName(input.fileName);

	// 1. Короткая READ ONLY транзакция проверки доступа до потоковой записи на диск
	await withTenantReadCtx(input.organizationId, async (tx) => {
		const conditions = [
			eq(labOrders.organizationId, input.organizationId),
			eq(labOrders.id, input.orderId),
		];
		if (input.partnerFilterId) {
			conditions.push(eq(labOrders.labPartnerId, input.partnerFilterId));
		}
		const [order] = await tx
			.select({ id: labOrders.id, status: labOrders.status })
			.from(labOrders)
			.where(and(...conditions))
			.limit(1);

		if (!order) {
			throw new LabExchangeDomainError(
				404,
				"LabOrderNotFound",
				"Наряд-заказ не найден или недоступен для партнёра.",
			);
		}
		if (order.status === "completed" || order.status === "cancelled") {
			throw new LabExchangeDomainError(
				409,
				"InvalidStageTransition",
				"Нельзя загружать CAD-файл в закрытый или отменённый наряд.",
			);
		}
	});

	// 2. Потоковая запись 64 KiB чанками с SHA-256 вне PG-транзакции (без Buffer.concat и readFileSync)
	const assetId = crypto.randomUUID();
	const storageKey = `${input.organizationId}/${input.orderId}/${assetId}_${safeFileName}`;
	const destinationPath = resolveCadPathInJail(storageKey, input.storageRootDir);
	const tempPath = `${destinationPath}.part_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;

	const rootDir = getCadStorageRoot(input.storageRootDir);
	await fs.promises.mkdir(path.dirname(destinationPath), { recursive: true });
	await assertNoSymlinkEscape(rootDir, destinationPath, false);

	const hash = crypto.createHash("sha256");
	let bytesWritten = 0;

	const sha256AndLimitTransform = new Transform({
		highWaterMark: CAD_STREAM_CHUNK_BYTES,
		transform(chunk: Buffer, _encoding, callback) {
			bytesWritten += chunk.length;
			if (bytesWritten > MAX_CAD_STREAM_BYTES) {
				callback(
					new LabExchangeDomainError(
						413,
						"CadFileTooLarge",
						`Размер CAD-файла превышает лимит ${MAX_CAD_STREAM_BYTES} байт.`,
					),
				);
				return;
			}
			hash.update(chunk);
			callback(null, chunk);
		},
	});

	const writeStream = fs.createWriteStream(tempPath, {
		highWaterMark: CAD_STREAM_CHUNK_BYTES,
	});

	try {
		await pipeline(input.sourceStream, sha256AndLimitTransform, writeStream);
		if (bytesWritten === 0) {
			throw new LabExchangeDomainError(
				400,
				"InvalidCadFile",
				"Передан пустой CAD-файл.",
			);
		}
		await fs.promises.rename(tempPath, destinationPath);
	} catch (err: unknown) {
		try {
			await fs.promises.unlink(tempPath);
		} catch (unlinkErr: unknown) {
			cadLog.warn(
				{ err: safeLogError(unlinkErr), tempPath },
				"Failed to remove partial CAD temp file after upload failure",
			);
		}
		throw err;
	}

	const sha256Hex = hash.digest("hex");

	// 3. Короткая WRITE транзакция фиксации метаданных CAD-ревизии в PG18
	try {
		const revision = await withTenantWriteCtx(
			input.organizationId,
			async (tx) => {
				const conditions = [
					eq(labOrders.organizationId, input.organizationId),
					eq(labOrders.id, input.orderId),
				];
				if (input.partnerFilterId) {
					conditions.push(eq(labOrders.labPartnerId, input.partnerFilterId));
				}

				const [order] = await tx
					.select({
						id: labOrders.id,
						labPartnerId: labOrders.labPartnerId,
						status: labOrders.status,
					})
					.from(labOrders)
					.where(and(...conditions))
					.orderBy(asc(labOrders.id))
					.for("update");

				if (!order) {
					throw new LabExchangeDomainError(
						404,
						"LabOrderNotFound",
						"Наряд-заказ не найден.",
					);
				}
				if (order.status === "completed" || order.status === "cancelled") {
					throw new LabExchangeDomainError(
						409,
						"InvalidStageTransition",
						"Нельзя загружать CAD-файл в закрытый или отменённый наряд.",
					);
				}

				const [revStats] = await tx
					.select({ maxRev: max(labOrderRevisions.revisionNumber) })
					.from(labOrderRevisions)
					.where(
						and(
							eq(labOrderRevisions.organizationId, input.organizationId),
							eq(labOrderRevisions.labOrderId, input.orderId),
						),
					);

				const nextRevisionNumber = (revStats?.maxRev ?? 0) + 1;
				const [inserted] = await tx
					.insert(labOrderRevisions)
					.values({
						organizationId: input.organizationId,
						labOrderId: input.orderId,
						labPartnerId: order.labPartnerId ?? input.partnerFilterId ?? null,
						revisionNumber: nextRevisionNumber,
						stage: stageValue,
						faultParty: "none",
						deltaCostKopecks: 0n,
						cadFileAssetId: assetId,
						cadStorageKey: storageKey,
						cadFileName: safeFileName,
						cadFileFormat: format,
						cadFileSizeBytes: BigInt(bytesWritten),
						cadSha256: sha256Hex,
						comment: input.comment ?? null,
						actorKind: input.actorKind,
						actorId: input.actorId,
					})
					.returning();

				if (!inserted) {
					throw new LabExchangeDomainError(
						500,
						"BadRequest",
						"Не удалось записать CAD-ревизию в базу данных.",
					);
				}

				await tx
					.update(labOrders)
					.set({ updatedAt: new Date() })
					.where(
						and(
							eq(labOrders.organizationId, input.organizationId),
							eq(labOrders.id, input.orderId),
						),
					);

				await recordAuditEventInDb(
					input.organizationId,
					{
						entityType: "lab_order_cad_stream",
						entityId: assetId,
						action: "upload",
						actorUserId:
							input.actorKind === "clinic_staff" ? input.actorId : null,
						reason: `${safeFileName}:${bytesWritten}:${sha256Hex.slice(0, 12)}`,
					},
					tx,
				);

				return inserted;
			},
		);

		return {
			revisionId: revision.id,
			revisionNumber: revision.revisionNumber,
			cadFileAssetId: assetId,
			cadStorageKey: storageKey,
			cadFileName: safeFileName,
			cadFileFormat: format,
			cadFileSizeBytes: bytesWritten,
			cadSha256: sha256Hex,
		};
	} catch (dbErr: unknown) {
		try {
			await fs.promises.unlink(destinationPath);
		} catch (cleanupErr: unknown) {
			cadLog.warn(
				{ err: safeLogError(cleanupErr), destinationPath },
				"Failed to rollback CAD file on disk after DB write failure",
			);
		}
		throw dbErr;
	}
}

export interface StreamCadDownloadResult {
	stream: Readable;
	fileName: string;
	mimeType: string;
	sizeBytes: number;
	sha256: string;
	cadFileAssetId: string;
}

export async function openCadDownloadStream(input: {
	organizationId: string;
	orderId: string;
	partnerFilterId: string | null;
	assetId?: string | undefined;
	storageRootDir?: string | undefined;
}): Promise<StreamCadDownloadResult> {
	if (!SAFE_UUID_RE.test(input.organizationId) || !SAFE_UUID_RE.test(input.orderId)) {
		throw new LabExchangeDomainError(
			400,
			"BadRequest",
			"Некорректный идентификатор клиники или наряда.",
		);
	}

	const metadata = await withTenantReadCtx(input.organizationId, async (tx) => {
		const orderConditions = [
			eq(labOrders.organizationId, input.organizationId),
			eq(labOrders.id, input.orderId),
		];
		if (input.partnerFilterId) {
			orderConditions.push(eq(labOrders.labPartnerId, input.partnerFilterId));
		}

		const [order] = await tx
			.select({ id: labOrders.id })
			.from(labOrders)
			.where(and(...orderConditions))
			.limit(1);

		if (!order) {
			throw new LabExchangeDomainError(
				404,
				"LabOrderNotFound",
				"Наряд-заказ не найден или недоступен для партнёра.",
			);
		}

		const revConditions = [
			eq(labOrderRevisions.organizationId, input.organizationId),
			eq(labOrderRevisions.labOrderId, input.orderId),
			isNotNull(labOrderRevisions.cadStorageKey),
		];
		if (input.assetId) {
			revConditions.push(eq(labOrderRevisions.cadFileAssetId, input.assetId));
		}

		const [rev] = await tx
			.select({
				cadFileAssetId: labOrderRevisions.cadFileAssetId,
				cadStorageKey: labOrderRevisions.cadStorageKey,
				cadFileName: labOrderRevisions.cadFileName,
				cadFileFormat: labOrderRevisions.cadFileFormat,
				cadFileSizeBytes: labOrderRevisions.cadFileSizeBytes,
				cadSha256: labOrderRevisions.cadSha256,
			})
			.from(labOrderRevisions)
			.where(and(...revConditions))
			.orderBy(desc(labOrderRevisions.revisionNumber))
			.limit(1);

		if (!rev || !rev.cadStorageKey || !rev.cadFileAssetId) {
			throw new LabExchangeDomainError(
				404,
				"CadFileNotFound",
				"CAD-файл для этого наряда ещё не загружен.",
			);
		}

		return rev;
	});

	const expectedPrefix = `${input.organizationId}/${input.orderId}/`;
	const storageKey = metadata.cadStorageKey ?? "";
	if (!storageKey.toLowerCase().startsWith(expectedPrefix.toLowerCase())) {
		throw new LabExchangeDomainError(
			403,
			"InvalidCadFile",
			"Ключ CAD-файла не соответствует запрашиваемой организации или наряду.",
		);
	}
	const rootDir = getCadStorageRoot(input.storageRootDir);
	const resolvedPath = resolveCadPathInJail(storageKey, input.storageRootDir);
	let statResult: fs.Stats;
	try {
		const checkedStat = await assertNoSymlinkEscape(rootDir, resolvedPath, true);
		if (!checkedStat) {
			throw new LabExchangeDomainError(
				404,
				"CadFileNotFound",
				"Файл CAD не найден на диске.",
			);
		}
		statResult = checkedStat;
	} catch (err: unknown) {
		if (err instanceof LabExchangeDomainError && err.statusCode === 403) {
			throw err;
		}
		cadLog.warn(
			{ err: safeLogError(err), resolvedPath },
			"CAD file missing from disk storage",
		);
		throw new LabExchangeDomainError(
			404,
			"CadFileNotFound",
			"Файл CAD не найден на диске.",
		);
	}

	const format: LabCadFormat = parseLabCadFormat(metadata.cadFileFormat) ?? "stl";
	const mimeType = CAD_MIME_BY_FORMAT[format] ?? "application/octet-stream";

	return {
		stream: fs.createReadStream(resolvedPath, {
			highWaterMark: CAD_STREAM_CHUNK_BYTES,
		}),
		fileName: metadata.cadFileName ?? "scan.stl",
		mimeType,
		sizeBytes: statResult.size,
		sha256: metadata.cadSha256 ?? "",
		cadFileAssetId: metadata.cadFileAssetId ?? "",
	};
}
