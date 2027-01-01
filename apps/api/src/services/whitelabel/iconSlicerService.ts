import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import {
	CLINIC_SLUG_REGEX,
	computeWcagContrastRatio,
	DEFAULT_CLINIC_MOBILE_APP_BACKGROUND_COLOR,
	DEFAULT_CLINIC_MOBILE_APP_THEME_COLOR,
	HEX_COLOR_REGEX,
} from "@dental/shared";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { createApiLogger } from "../../observability/index.js";
import { namedDevelopmentModeActive } from "../../security/bypass.js";
import { WhiteLabelDomainError } from "./errors.js";

const logger = createApiLogger("iconSlicerService");
let hasWarnedDevTmpStorage = false;
const MONOGRAM_LIGHT_TEXT_HEX = "#FFFFFF";
const MONOGRAM_DARK_TEXT_HEX = "#0F172A";
const WCAG_AA_CONTRAST_MIN = 4.5;

export type ClinicIconVariant =
	| "icon-180"
	| "icon-192"
	| "icon-512"
	| "icon-512-maskable"
	| "favicon-32";

export interface SlicedClinicIconsResult {
	icon180: Buffer;
	icon192: Buffer;
	icon512: Buffer;
	icon512Maskable: Buffer;
	favicon32: Buffer;
	sourceHash: string;
	storageKeyPrefix: string;
}

const ICON_CACHE = new BoundedTtlMap<string, Buffer>({
	maxEntries: 250,
	ttlMs: 30 * 60 * 1000,
	maxBytes: 16 * 1024 * 1024,
	sizeOf: (buf) => buf.byteLength,
});

export function getWhitelabelStorageDir(): string {
	const configured = process.env.DENTE_WHITELABEL_STORAGE_DIR?.trim();
	if (configured && configured.length > 0) {
		return path.resolve(configured);
	}
	if (!namedDevelopmentModeActive()) {
		logger.warn(
			"[iconSlicerService] DENTE_WHITELABEL_STORAGE_DIR is not configured outside development/test; refusing ephemeral os.tmpdir() fallback",
		);
		throw new WhiteLabelDomainError(
			500,
			"WHITELABEL_STORAGE_NOT_CONFIGURED",
			"Каталог постоянного хранения иконок клиники не настроен. Обратитесь к администратору сервера.",
		);
	}
	if (!hasWarnedDevTmpStorage) {
		hasWarnedDevTmpStorage = true;
		logger.warn(
			"[iconSlicerService] DENTE_WHITELABEL_STORAGE_DIR is not set; using temporary directory outside production",
		);
	}
	return path.resolve(os.tmpdir(), "dente-whitelabel-storage");
}

export function pickReadableMonogramTextColor(backgroundHex: string): "#FFFFFF" | "#0F172A" {
	const safeBg = sanitizeHexColor(backgroundHex, DEFAULT_CLINIC_MOBILE_APP_THEME_COLOR);
	const whiteContrast = computeWcagContrastRatio(MONOGRAM_LIGHT_TEXT_HEX, safeBg);
	if (whiteContrast >= WCAG_AA_CONTRAST_MIN) {
		return MONOGRAM_LIGHT_TEXT_HEX;
	}
	const darkContrast = computeWcagContrastRatio(MONOGRAM_DARK_TEXT_HEX, safeBg);
	if (darkContrast >= WCAG_AA_CONTRAST_MIN) {
		return MONOGRAM_DARK_TEXT_HEX;
	}
	return darkContrast >= whiteContrast ? MONOGRAM_DARK_TEXT_HEX : MONOGRAM_LIGHT_TEXT_HEX;
}

function escapeXml(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");
}

function assertValidSlug(clinicSlug: string): string {
	if (!CLINIC_SLUG_REGEX.test(clinicSlug)) {
		throw new WhiteLabelDomainError(
			400,
			"INVALID_CLINIC_SLUG",
			"Некорректный slug клиники для генерации иконок.",
		);
	}
	return clinicSlug;
}

function sanitizeHexColor(hex: string, fallback: string): string {
	return HEX_COLOR_REGEX.test(hex) ? hex.toUpperCase() : fallback;
}

function isProbablySvg(buf: Buffer): boolean {
	// GOV-P1-11: проверяем только заголовок файла (первые 512 байт), а не весь бинарный PNG/JPEG
	const head = buf.subarray(0, 512).toString("utf8").trimStart().toLowerCase();
	if (
		head.startsWith("<svg") ||
		head.startsWith("<?xml") ||
		head.startsWith("<!doctype") ||
		head.startsWith("<!--")
	) {
		return head.includes("<svg") || /<!\s*doctype\s+svg\b/.test(head);
	}
	return false;
}

function hasValidRasterMagicBytes(buf: Buffer): boolean {
	if (buf.byteLength < 12) return false;
	// PNG
	if (
		buf[0] === 0x89 &&
		buf[1] === 0x50 &&
		buf[2] === 0x4e &&
		buf[3] === 0x47
	) {
		return true;
	}
	// JPEG
	if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
		return true;
	}
	// WebP RIFF....WEBP
	if (
		buf.subarray(0, 4).toString("ascii") === "RIFF" &&
		buf.subarray(8, 12).toString("ascii") === "WEBP"
	) {
		return true;
	}
	return false;
}

export function sanitizeIconSourceBuffer(rawBuffer: Buffer): Buffer {
	if (rawBuffer.byteLength === 0 || rawBuffer.byteLength > 3 * 1024 * 1024) {
		throw new WhiteLabelDomainError(
			400,
			"INVALID_ICON_SIZE",
			"Размер исходного изображения иконки должен быть от 1 байта до 3 МБ.",
		);
	}
	if (isProbablySvg(rawBuffer)) {
		const text = rawBuffer.toString("utf8");
		const forbiddenPatterns: readonly RegExp[] = [
			/<!\s*doctype\b/i,
			/<!\s*entity\b/i,
			/<!\[cdata\[/i,
			/<\s*script\b/i,
			/<\s*foreignObject\b/i,
			/<\s*style\b/i,
			/<\s*animate\b/i,
			/<\s*set\b/i,
			/@import\b/i,
			/&#(?:x[0-9a-f]+|\d+);/i,
			/(?:javascript|vbscript)\s*:/i,
			/\bon[a-z]+\s*=/i,
			/\burl\s*\(/i,
			/(?:xlink:)?href\s*=\s*["']\s*(?:https?:|data:(?!image\/png)|file:|\/\/|\/)/i,
		];
		for (const pattern of forbiddenPatterns) {
			if (pattern.test(text)) {
				throw new WhiteLabelDomainError(
					400,
					"UNSAFE_SVG_CONTENT",
					"Загруженный SVG содержит небезопасные теги, сущности или внешние ссылки.",
				);
			}
		}
		return rawBuffer;
	}
	if (!hasValidRasterMagicBytes(rawBuffer)) {
		throw new WhiteLabelDomainError(
			400,
			"UNSUPPORTED_ICON_FORMAT",
			"Поддерживаются только форматы PNG, JPEG, WebP и безопасный SVG.",
		);
	}
	return rawBuffer;
}

export function buildDefaultMonogramSvg(
	shortName: string,
	themeColor: string,
	backgroundColor: string,
): Buffer {
	const safeBg = sanitizeHexColor(themeColor, DEFAULT_CLINIC_MOBILE_APP_THEME_COLOR);
	const safeAccent = sanitizeHexColor(backgroundColor, DEFAULT_CLINIC_MOBILE_APP_BACKGROUND_COLOR);
	const textColor = pickReadableMonogramTextColor(safeBg);
	const cleaned = shortName.trim().replace(/\s+/g, "");
	const initials = escapeXml((cleaned.slice(0, 2) || "DN").toUpperCase());
	const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="96" fill="${safeBg}"/>
  <circle cx="256" cy="256" r="184" fill="${safeAccent}" fill-opacity="0.14"/>
  <text x="256" y="294" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="188" font-weight="700" fill="${textColor}">${initials}</text>
</svg>`;
	return Buffer.from(svg, "utf8");
}

function resolveSafeVariantFilePath(clinicSlug: string, variant: ClinicIconVariant): string {
	const safeSlug = assertValidSlug(clinicSlug);
	const baseDir = path.resolve(getWhitelabelStorageDir(), "icons", safeSlug);
	const target = path.resolve(baseDir, `${variant}.png`);
	if (!target.startsWith(`${baseDir}${path.sep}`)) {
		throw new WhiteLabelDomainError(400, "INVALID_STORAGE_PATH", "Недопустимый путь к иконке.");
	}
	return target;
}

export async function purgeClinicIconsForSlug(clinicSlug: string): Promise<void> {
	const safeSlug = assertValidSlug(clinicSlug);
	const variants: readonly ClinicIconVariant[] = [
		"icon-180",
		"icon-192",
		"icon-512",
		"icon-512-maskable",
		"favicon-32",
	];
	for (const variant of variants) {
		ICON_CACHE.delete(`${safeSlug}:${variant}`);
	}
	const iconDir = path.resolve(getWhitelabelStorageDir(), "icons", safeSlug);
	try {
		await fs.rm(iconDir, { recursive: true, force: true });
	} catch (err: unknown) {
		if (!(err instanceof Error && "code" in err && err.code === "ENOENT")) {
			throw new WhiteLabelDomainError(
				500,
				"ICON_CLEANUP_FAILED",
				"Не удалось очистить устаревшие иконки клиники.",
			);
		}
	}
}

export async function persistSlicedIconsToCacheAndDisk(
	clinicSlug: string,
	sliced: SlicedClinicIconsResult,
): Promise<void> {
	const safeSlug = assertValidSlug(clinicSlug);
	const iconDir = path.resolve(getWhitelabelStorageDir(), "icons", safeSlug);
	await fs.mkdir(iconDir, { recursive: true });

	const variants: readonly [ClinicIconVariant, Buffer][] = [
		["icon-180", sliced.icon180],
		["icon-192", sliced.icon192],
		["icon-512", sliced.icon512],
		["icon-512-maskable", sliced.icon512Maskable],
		["favicon-32", sliced.favicon32],
	];

	await Promise.all(
		variants.map(async ([variant, buf]) => {
			const filePath = resolveSafeVariantFilePath(safeSlug, variant);
			await fs.writeFile(filePath, buf);
			ICON_CACHE.set(`${safeSlug}:${variant}`, buf);
		}),
	);
}

/**
 * Generates iOS/Android/PWA PNG icon variants outside any DB transaction.
 */
export async function sliceClinicAppIcons(params: {
	clinicSlug: string;
	shortName: string;
	themeColor: string;
	backgroundColor: string;
	sourceBuffer?: Buffer | undefined;
	persistToDisk?: boolean | undefined;
}): Promise<SlicedClinicIconsResult> {
	const safeSlug = assertValidSlug(params.clinicSlug);
	const safeTheme = sanitizeHexColor(params.themeColor, DEFAULT_CLINIC_MOBILE_APP_THEME_COLOR);
	const safeBg = sanitizeHexColor(params.backgroundColor, DEFAULT_CLINIC_MOBILE_APP_BACKGROUND_COLOR);
	const sourceBuffer = params.sourceBuffer
		? sanitizeIconSourceBuffer(params.sourceBuffer)
		: buildDefaultMonogramSvg(params.shortName, safeTheme, safeBg);

	const sourceHash = crypto.createHash("sha256").update(sourceBuffer).digest("hex");

	const normalizedMaster = await sharp(sourceBuffer, { limitInputPixels: 25_000_000 })
		.resize(512, 512, {
			fit: "contain",
			background: { r: 0, g: 0, b: 0, alpha: 0 },
		})
		.png()
		.toBuffer();

	const icon180Inner = await sharp(normalizedMaster)
		.resize(156, 156, {
			fit: "contain",
			background: safeBg,
		})
		.png()
		.toBuffer();

	// Apple Touch Icon MUST be opaque (no alpha transparency).
	const icon180 = await sharp({
		create: {
			width: 180,
			height: 180,
			channels: 3,
			background: safeBg,
		},
	})
		.composite([{ input: icon180Inner, gravity: "center" }])
		.flatten({ background: safeBg })
		.removeAlpha()
		.png()
		.toBuffer();

	const icon192 = await sharp(normalizedMaster).resize(192, 192).png().toBuffer();
	const icon512 = await sharp(normalizedMaster).resize(512, 512).png().toBuffer();

	// W3C Maskable Icon: keep core artwork inside central 75-80% safe zone (384x384 inside 512x512).
	const maskableForeground = await sharp(normalizedMaster)
		.resize(384, 384, {
			fit: "contain",
			background: { r: 0, g: 0, b: 0, alpha: 0 },
		})
		.png()
		.toBuffer();

	const icon512Maskable = await sharp({
		create: {
			width: 512,
			height: 512,
			channels: 4,
			background: safeTheme,
		},
	})
		.composite([{ input: maskableForeground, gravity: "center" }])
		.flatten({ background: safeTheme })
		.png()
		.toBuffer();

	const favicon32 = await sharp(normalizedMaster).resize(32, 32).png().toBuffer();

	const result: SlicedClinicIconsResult = {
		icon180,
		icon192,
		icon512,
		icon512Maskable,
		favicon32,
		sourceHash,
		storageKeyPrefix: `whitelabel/icons/${safeSlug}/${sourceHash.slice(0, 16)}`,
	};

	if (params.persistToDisk !== false) {
		await persistSlicedIconsToCacheAndDisk(safeSlug, result);
	}

	return result;
}

export async function readOrGenerateClinicIconPng(params: {
	clinicSlug: string;
	variant: ClinicIconVariant;
	shortName: string;
	themeColor: string;
	backgroundColor: string;
}): Promise<Buffer> {
	const safeSlug = assertValidSlug(params.clinicSlug);
	const cacheKey = `${safeSlug}:${params.variant}`;
	const cached = ICON_CACHE.get(cacheKey);
	if (cached) {
		return cached;
	}

	const filePath = resolveSafeVariantFilePath(safeSlug, params.variant);
	try {
		const diskBytes = await fs.readFile(filePath);
		ICON_CACHE.set(cacheKey, diskBytes);
		return diskBytes;
	} catch (err) {
		const isNotFound =
			err instanceof Error && "code" in err && err.code === "ENOENT";
		if (!isNotFound) {
			throw new WhiteLabelDomainError(
				500,
				"ICON_READ_FAILED",
				"Не удалось прочитать файл иконки клиники.",
			);
		}
	}

	const sliced = await sliceClinicAppIcons({
		clinicSlug: safeSlug,
		shortName: params.shortName,
		themeColor: params.themeColor,
		backgroundColor: params.backgroundColor,
	});
	switch (params.variant) {
		case "icon-180":
			return sliced.icon180;
		case "icon-192":
			return sliced.icon192;
		case "icon-512":
			return sliced.icon512;
		case "icon-512-maskable":
			return sliced.icon512Maskable;
		case "favicon-32":
			return sliced.favicon32;
	}
}
