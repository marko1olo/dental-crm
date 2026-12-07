import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { LegalSignatureClass } from "@dental/shared";
import { renderIssuedHtmlToPdf } from "../../../routes/documents/sharedDocUtils/archiveAndPdfRenderer.js";
import { UPLOADS_DIR } from "../../../routes/fileModules/common.js";
import { MedLegalDomainError } from "./types.js";

export type PdfRendererFn = (
	html: string,
) => Promise<{ ok: true; pdf: Buffer } | { ok: false; error: string }>;

const SAFE_KEY_REGEX =
	/^[0-9a-f-]{36}\/[0-9a-f-]{36}\/(frozen|stamped)\.pdf$/i;

export function getMedlegalPdfVaultRoot(overrideRoot?: string | undefined): string {
	return path.resolve(
		overrideRoot ??
			process.env.DENTE_MEDLEGAL_VAULT_DIR ??
			path.join(UPLOADS_DIR, "medlegal-pdfs"),
	);
}

export function resolveMedlegalPdfPath(
	relativeKey: string,
	overrideRoot?: string | undefined,
): string {
	const normalized = relativeKey.replace(/\\/g, "/").trim();
	if (
		!normalized ||
		normalized.includes("\0") ||
		normalized.includes("..") ||
		normalized.startsWith("/") ||
		!SAFE_KEY_REGEX.test(normalized)
	) {
		throw new MedLegalDomainError(
			400,
			"InvalidFrozenPdfPath",
			"Некорректный путь хранения PDF-документа.",
		);
	}
	const root = getMedlegalPdfVaultRoot(overrideRoot);
	const resolved = path.resolve(root, normalized);
	if (!resolved.startsWith(root + path.sep)) {
		throw new MedLegalDomainError(
			403,
			"InvalidFrozenPdfPath",
			"Доступ к файлу PDF за пределами хранилища запрещён.",
		);
	}
	return resolved;
}

async function writeAtomicFile(targetPath: string, data: Buffer): Promise<void> {
	await fsp.mkdir(path.dirname(targetPath), { recursive: true });
	const tmpPath = `${targetPath}.${randomUUID()}.tmp`;
	await fsp.writeFile(tmpPath, data);
	await fsp.rename(tmpPath, targetPath);
}

export interface FreezePdfInput {
	readonly organizationId: string;
	readonly documentId: string;
	readonly html: string;
	readonly existingFrozenPdfPath?: string | null | undefined;
	readonly existingFrozenPdfSha256?: string | null | undefined;
	readonly pdfBuffer?: Buffer | undefined;
	readonly pdfRenderer?: PdfRendererFn | undefined;
	readonly vaultRootDir?: string | undefined;
}

export interface FreezePdfResult {
	readonly frozenPdfPath: string;
	readonly frozenPdfSha256: string;
	readonly frozenPdfSizeBytes: number;
	readonly pdfBuffer: Buffer;
	readonly reusedExisting: boolean;
}

/**
 * Renders and freezes a document PDF ONCE off-transaction.
 * If already frozen on disk and checksum matches, returns the immutable frozen copy.
 */
export async function freezeDocumentPdfOffTx(
	input: FreezePdfInput,
): Promise<FreezePdfResult> {
	if (input.existingFrozenPdfPath && input.existingFrozenPdfSha256) {
		const existingBytes = await readFrozenDocumentPdfOffTx(
			input.existingFrozenPdfPath,
			input.existingFrozenPdfSha256,
			input.vaultRootDir,
		);
		return {
			frozenPdfPath: input.existingFrozenPdfPath,
			frozenPdfSha256: input.existingFrozenPdfSha256,
			frozenPdfSizeBytes: existingBytes.byteLength,
			pdfBuffer: existingBytes,
			reusedExisting: true,
		};
	}

	let pdfBuffer = input.pdfBuffer;
	if (!pdfBuffer) {
		const renderer = input.pdfRenderer ?? renderIssuedHtmlToPdf;
		const rendered = await renderer(input.html);
		if (!rendered.ok) {
			throw new MedLegalDomainError(
				503,
				"PdfFreezeRendererUnavailable",
				rendered.error,
			);
		}
		pdfBuffer = rendered.pdf;
	}

	const frozenPdfSha256 = createHash("sha256").update(pdfBuffer).digest("hex");
	const frozenPdfPath = `${input.organizationId}/${input.documentId}/frozen.pdf`;
	const absolutePath = resolveMedlegalPdfPath(frozenPdfPath, input.vaultRootDir);

	if (!fs.existsSync(absolutePath)) {
		await writeAtomicFile(absolutePath, pdfBuffer);
	} else {
		const diskBytes = await fsp.readFile(absolutePath);
		const diskSha = createHash("sha256").update(diskBytes).digest("hex");
		if (diskSha !== frozenPdfSha256 && input.existingFrozenPdfSha256) {
			throw new MedLegalDomainError(
				409,
				"FrozenPdfIntegrityMismatch",
				"Зафиксированный PDF уже существует и отличается по контрольной сумме SHA-256.",
			);
		}
	}

	return {
		frozenPdfPath,
		frozenPdfSha256,
		frozenPdfSizeBytes: pdfBuffer.byteLength,
		pdfBuffer,
		reusedExisting: false,
	};
}

/**
 * Reads an immutable frozen PDF from vault and verifies SHA-256 integrity.
 */
export async function readFrozenDocumentPdfOffTx(
	relativeKey: string,
	expectedSha256: string,
	vaultRootDir?: string | undefined,
): Promise<Buffer> {
	const absolutePath = resolveMedlegalPdfPath(relativeKey, vaultRootDir);
	let pdfBuffer: Buffer;
	try {
		pdfBuffer = await fsp.readFile(absolutePath);
	} catch (err: unknown) {
		throw new MedLegalDomainError(
			404,
			"FrozenPdfNotFound",
			"Замороженный PDF-файл не найден на диске.",
			{ cause: err instanceof Error ? err.message : String(err) },
		);
	}
	const actualSha256 = createHash("sha256").update(pdfBuffer).digest("hex");
	if (actualSha256 !== expectedSha256) {
		throw new MedLegalDomainError(
			409,
			"FrozenPdfIntegrityMismatch",
			"Контрольная сумма SHA-256 замороженного PDF-документа нарушена.",
			{ expectedSha256, actualSha256 },
		);
	}
	return pdfBuffer;
}

export interface StampPdfInput {
	readonly organizationId: string;
	readonly documentId: string;
	readonly baseHtml: string;
	readonly frozenPdfPath: string;
	readonly frozenPdfSha256: string;
	readonly signerName: string;
	readonly signerRole: "patient" | "legal_representative" | "doctor" | "mo";
	readonly legalSignatureClass: LegalSignatureClass;
	readonly signedAtIso: string;
	readonly phoneMasked?: string | null | undefined;
	readonly certSerial?: string | null | undefined;
	readonly pdfBuffer?: Buffer | undefined;
	readonly pdfRenderer?: PdfRendererFn | undefined;
	readonly vaultRootDir?: string | undefined;
}

export interface StampPdfResult {
	readonly stampedPdfPath: string;
	readonly stampedPdfSha256: string;
	readonly stampedPdfSizeBytes: number;
	readonly pdfBuffer: Buffer;
}

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

function classLabelRu(cls: LegalSignatureClass): string {
	switch (cls) {
		case "pep_63fz_sms":
			return "ПЭП (SMS-код по 63-ФЗ)";
		case "pep_63fz_portal":
			return "ПЭП (портал пациента по 63-ФЗ)";
		case "pep_esia_10fz":
			return "ПЭП (ЕСИА / Госуслуги)";
		case "ukep_63fz_crypto":
			return "УКЭП (ГОСТ / 63-ФЗ)";
		case "une_63fz_crypto":
			return "УНЭП (63-ФЗ)";
		case "handwritten_paper_scan":
			return "Бумажный оригинал (подписан собственноручно)";
		case "touch_vector_advisory":
			return "Электронная отметка ознакомления";
	}
}

export function injectVisualSignatureStampIntoHtml(
	html: string,
	stamp: {
		signerName: string;
		legalSignatureClass: LegalSignatureClass;
		signedAtIso: string;
		frozenPdfSha256: string;
		phoneMasked?: string | null | undefined;
		certSerial?: string | null | undefined;
	},
): string {
	const block = `
<div data-dente-signature-stamp="true" style="margin-top:24px;padding:12px 16px;border:1.5px solid #0d9488;border-radius:8px;font-family:sans-serif;font-size:11px;line-height:1.45;color:#0f172a;background:#f8fafc;">
  <div style="font-weight:700;color:#0d9488;margin-bottom:4px;">ДОКУМЕНТ ПОДПИСАН ЭЛЕКТРОННОЙ ПОДПИСЬЮ</div>
  <div><strong>Подписант:</strong> ${escapeHtml(stamp.signerName)}</div>
  <div><strong>Вид подписи:</strong> ${escapeHtml(classLabelRu(stamp.legalSignatureClass))}</div>
  ${stamp.phoneMasked ? `<div><strong>Доверенный номер:</strong> ${escapeHtml(stamp.phoneMasked)}</div>` : ""}
  ${stamp.certSerial ? `<div><strong>Сертификат:</strong> ${escapeHtml(stamp.certSerial)}</div>` : ""}
  <div><strong>Дата и время подписания:</strong> ${escapeHtml(stamp.signedAtIso)}</div>
  <div style="font-family:monospace;font-size:10px;color:#475569;margin-top:4px;">SHA-256 оригинала: ${escapeHtml(stamp.frozenPdfSha256)}</div>
</div>`;
	if (/<\/body>/i.test(html)) {
		return html.replace(/<\/body>/i, `${block}\n</body>`);
	}
	return `${html}\n${block}`;
}

/**
 * Generates and stores a separate stamped PDF copy (`stamped.pdf`).
 * Never modifies or overwrites `frozen.pdf`.
 */
export async function renderAndSaveStampedPdfOffTx(
	input: StampPdfInput,
): Promise<StampPdfResult> {
	const stampedPdfPath = `${input.organizationId}/${input.documentId}/stamped.pdf`;
	if (stampedPdfPath === input.frozenPdfPath) {
		throw new MedLegalDomainError(
			500,
			"FrozenPdfOverwriteBlocked",
			"Запрещено перезаписывать замороженный PDF штампом подписи.",
		);
	}

	let pdfBuffer = input.pdfBuffer;
	if (!pdfBuffer) {
		const stampedHtml = injectVisualSignatureStampIntoHtml(input.baseHtml, {
			signerName: input.signerName,
			legalSignatureClass: input.legalSignatureClass,
			signedAtIso: input.signedAtIso,
			frozenPdfSha256: input.frozenPdfSha256,
			phoneMasked: input.phoneMasked,
			certSerial: input.certSerial,
		});
		const renderer = input.pdfRenderer ?? renderIssuedHtmlToPdf;
		const rendered = await renderer(stampedHtml);
		if (!rendered.ok) {
			throw new MedLegalDomainError(
				503,
				"PdfStampRendererUnavailable",
				rendered.error,
			);
		}
		pdfBuffer = rendered.pdf;
	}

	const stampedPdfSha256 = createHash("sha256").update(pdfBuffer).digest("hex");
	const absolutePath = resolveMedlegalPdfPath(
		stampedPdfPath,
		input.vaultRootDir,
	);
	await writeAtomicFile(absolutePath, pdfBuffer);

	return {
		stampedPdfPath,
		stampedPdfSha256,
		stampedPdfSizeBytes: pdfBuffer.byteLength,
		pdfBuffer,
	};
}
