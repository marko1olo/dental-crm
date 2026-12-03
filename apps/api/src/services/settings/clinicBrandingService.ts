import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { TenantDb } from "../../db/client.js";
import { clinicSettingsV2, clinics, organizations } from "../../db/schema.js";
import { isPlainRecord, toPlainRecord } from "../../lib/safeHttpJson.js";
import { applySettingsBatchUpdate } from "./clinicSettingsEngine.js";

export const BRAND_COLOR_KEYS = [
	"medical_navy",
	"deep_teal",
	"royal_burgundy",
	"pure_slate",
	"gold_luxury",
] as const;

export type ClinicBrandColorKey = (typeof BRAND_COLOR_KEYS)[number];

export interface ClinicBrandPalette {
	readonly id: ClinicBrandColorKey;
	readonly label: string;
	readonly primaryHex: string;
	readonly primaryDarkHex: string;
	readonly softBgHex: string;
	readonly accentBorderHex: string;
	readonly textOnPrimaryHex: string;
	readonly contrastWithWhite: number;
}

export const CLINIC_BRAND_PALETTES: Record<ClinicBrandColorKey, ClinicBrandPalette> = {
	medical_navy: {
		id: "medical_navy",
		label: "Медицинский синий",
		primaryHex: "#1e3a8a",
		primaryDarkHex: "#172554",
		softBgHex: "#eff6ff",
		accentBorderHex: "#93c5fd",
		textOnPrimaryHex: "#ffffff",
		contrastWithWhite: 10.4,
	},
	deep_teal: {
		id: "deep_teal",
		label: "Изумрудный бирюзовый",
		primaryHex: "#0f766e",
		primaryDarkHex: "#134e4a",
		softBgHex: "#f0fdfa",
		accentBorderHex: "#99f6e4",
		textOnPrimaryHex: "#ffffff",
		contrastWithWhite: 5.47,
	},
	royal_burgundy: {
		id: "royal_burgundy",
		label: "Благородный бордовый",
		primaryHex: "#831843",
		primaryDarkHex: "#701a75",
		softBgHex: "#fdf2f8",
		accentBorderHex: "#fbcfe8",
		textOnPrimaryHex: "#ffffff",
		contrastWithWhite: 9.5,
	},
	pure_slate: {
		id: "pure_slate",
		label: "Графитовый сланец",
		primaryHex: "#0f172a",
		primaryDarkHex: "#020617",
		softBgHex: "#f8fafc",
		accentBorderHex: "#cbd5e1",
		textOnPrimaryHex: "#ffffff",
		contrastWithWhite: 18.3,
	},
	gold_luxury: {
		id: "gold_luxury",
		label: "Премиальный янтарь",
		primaryHex: "#b45309",
		primaryDarkHex: "#78350f",
		softBgHex: "#fffbeb",
		accentBorderHex: "#fde68a",
		textOnPrimaryHex: "#ffffff",
		contrastWithWhite: 5.02,
	},
};

export const brandColorSchema = z.enum(BRAND_COLOR_KEYS);
export const brandLayoutDensitySchema = z.enum(["spacious", "compact", "executive_card"]);
export const brandFontFamilySchema = z.enum(["inter_sans", "serif_academic", "geometric_tech"]);
export const brandHeaderStyleSchema = z.enum(["full_banner", "minimal_left", "centered_crest"]);

const safeMediaUrlSchema = z
	.string()
	.trim()
	.max(2000)
	.refine(
		(val) => {
			if (val === "") return true;
			if (val.startsWith("blob:") || /^javascript:/i.test(val) || /^vbscript:/i.test(val)) {
				return false;
			}
			return (
				val.startsWith("/") ||
				val.startsWith("https://") ||
				val.startsWith("http://") ||
				/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(val)
			);
		},
		{ message: "Допустимы только безопасные HTTPS/относительные ссылки или растровые изображения PNG/JPEG/WEBP." },
	);

const hexColorSchema = z
	.string()
	.trim()
	.regex(/^#[0-9a-fA-F]{6}$/, "Укажите цвет в формате #RRGGBB (например #0f766e).");

export const updateClinicBrandingBodySchema = z
	.object({
		clinicName: z.string().trim().min(1).max(160).optional(),
		clinicLegalName: z.string().trim().max(200).nullable().optional(),
		clinicAddress: z.string().trim().max(260).nullable().optional(),
		clinicPhone: z.string().trim().max(64).nullable().optional(),
		slogan: z.string().trim().max(200).nullable().optional(),
		logoUrl: safeMediaUrlSchema.nullable().optional(),
		stampUrl: safeMediaUrlSchema.nullable().optional(),
		brandAccentColor: brandColorSchema.optional(),
		portalAccentHex: hexColorSchema.nullable().optional(),
		layoutDensity: brandLayoutDensitySchema.optional(),
		fontFamily: brandFontFamilySchema.optional(),
		headerStyle: brandHeaderStyleSchema.optional(),
		showClinicLogo: z.boolean().optional(),
		showClinicRequisites: z.boolean().optional(),
		showClinicContacts: z.boolean().optional(),
		showQrVerification: z.boolean().optional(),
		showStamp: z.boolean().optional(),
		showWatermark: z.boolean().optional(),
		customDisclaimer: z.string().trim().max(600).nullable().optional(),
		customWatermarkText: z.string().trim().max(120).nullable().optional(),
	})
	.strict();

export type UpdateClinicBrandingBody = z.infer<typeof updateClinicBrandingBodySchema>;

export interface ClinicBrandingConfig {
	readonly organizationId: string;
	readonly clinicName: string;
	readonly clinicLegalName: string;
	readonly clinicAddress: string;
	readonly clinicPhone: string;
	readonly clinicLicenseNumber: string | null;
	readonly slogan: string;
	readonly logoUrl: string | null;
	readonly stampUrl: string | null;
	readonly brandAccentColor: ClinicBrandColorKey;
	readonly portalAccentHex: string;
	readonly layoutDensity: z.infer<typeof brandLayoutDensitySchema>;
	readonly fontFamily: z.infer<typeof brandFontFamilySchema>;
	readonly headerStyle: z.infer<typeof brandHeaderStyleSchema>;
	readonly showClinicLogo: boolean;
	readonly showClinicRequisites: boolean;
	readonly showClinicContacts: boolean;
	readonly showQrVerification: boolean;
	readonly showStamp: boolean;
	readonly showWatermark: boolean;
	readonly customDisclaimer: string;
	readonly customWatermarkText: string;
	readonly palette: ClinicBrandPalette;
}

export interface PublicClinicBrandingSummary {
	readonly clinicName: string;
	readonly slogan: string;
	readonly logoUrl: string | null;
	readonly clinicAddress: string;
	readonly clinicPhone: string;
	readonly brandAccentColor: ClinicBrandColorKey;
	readonly portalAccentHex: string;
	readonly headerStyle: z.infer<typeof brandHeaderStyleSchema>;
	readonly fontFamily: z.infer<typeof brandFontFamilySchema>;
	readonly showClinicLogo: boolean;
	readonly showClinicContacts: boolean;
	readonly showQrVerification: boolean;
	readonly customDisclaimer: string;
	readonly palette: ClinicBrandPalette;
}

function srgbChannelToLinear(channel8Bit: number): number {
	const c = channel8Bit / 255;
	return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function getContrastRatioWithWhite(hex: string): number {
	const match = /^#([0-9a-fA-F]{6})$/.exec(hex.trim());
	if (!match?.[1]) return 0;
	const raw = match[1];
	const r = srgbChannelToLinear(Number.parseInt(raw.slice(0, 2), 16));
	const g = srgbChannelToLinear(Number.parseInt(raw.slice(2, 4), 16));
	const b = srgbChannelToLinear(Number.parseInt(raw.slice(4, 6), 16));
	const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
	return (1.05) / (lum + 0.05);
}

export function resolveWcagBrandPalette(
	brandAccentColor: ClinicBrandColorKey,
	portalAccentHex: string | null | undefined,
): ClinicBrandPalette {
	const base = CLINIC_BRAND_PALETTES[brandAccentColor];
	if (portalAccentHex && /^#[0-9a-fA-F]{6}$/.test(portalAccentHex.trim())) {
		const normalized = portalAccentHex.trim().toLowerCase();
		const ratio = getContrastRatioWithWhite(normalized);
		if (ratio >= 4.5) {
			return {
				...base,
				primaryHex: normalized,
				contrastWithWhite: Number(ratio.toFixed(2)),
			};
		}
	}
	return base;
}

function narrowBrandColor(value: unknown): ClinicBrandColorKey {
	const parsed = brandColorSchema.safeParse(value);
	return parsed.success ? parsed.data : "deep_teal";
}

function readOptionalString(record: Record<string, unknown>, key: string): string | null {
	const val = record[key];
	if (typeof val !== "string") return null;
	const trimmed = val.trim();
	return trimmed.length > 0 ? trimmed : null;
}

function readBoolean(record: Record<string, unknown>, key: string, fallback: boolean): boolean {
	const val = record[key];
	return typeof val === "boolean" ? val : fallback;
}

export async function resolveClinicBrandingInTx(
	tx: TenantDb,
	organizationId: string,
): Promise<ClinicBrandingConfig> {
	const [orgRow] = await tx
		.select({
			id: organizations.id,
			name: organizations.name,
			legalAddress: organizations.legalAddress,
			medicalLicenseNumber: organizations.medicalLicenseNumber,
			workspaceFeatureFlags: organizations.workspaceFeatureFlags,
		})
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);

	const [clinicRow] = await tx
		.select({
			id: clinics.id,
			name: clinics.name,
			address: clinics.address,
			phone: clinics.phone,
			brandLogoUrl: clinics.brandLogoUrl,
			stampImageUrl: clinics.stampImageUrl,
			portalAccentHex: clinics.portalAccentHex,
		})
		.from(clinics)
		.where(eq(clinics.organizationId, organizationId))
		.orderBy(asc(clinics.createdAt), asc(clinics.id))
		.limit(1);

	const brandSettingKeys = [
		"clinic.brand.logo_url",
		"clinic.brand.portal_accent_hex",
		"clinic.brand.display_name",
		"clinic.brand.phone",
	] as const;

	const v2Rows = await tx
		.select({
			settingKey: clinicSettingsV2.settingKey,
			valueJson: clinicSettingsV2.valueJson,
		})
		.from(clinicSettingsV2)
		.where(
			and(
				eq(clinicSettingsV2.organizationId, organizationId),
				eq(clinicSettingsV2.scopeType, "org"),
				eq(clinicSettingsV2.scopeId, organizationId),
				inArray(clinicSettingsV2.settingKey, [...brandSettingKeys]),
			),
		);

	const v2Map = new Map<string, unknown>();
	for (const row of v2Rows) {
		v2Map.set(row.settingKey, row.valueJson);
	}

	const flagsRecord = toPlainRecord(orgRow?.workspaceFeatureFlags);
	const storedBranding = toPlainRecord(flagsRecord.brandingV1);

	const v2Logo = typeof v2Map.get("clinic.brand.logo_url") === "string" ? String(v2Map.get("clinic.brand.logo_url")).trim() : "";
	const v2Accent = typeof v2Map.get("clinic.brand.portal_accent_hex") === "string" ? String(v2Map.get("clinic.brand.portal_accent_hex")).trim() : "";
	const v2Name = typeof v2Map.get("clinic.brand.display_name") === "string" ? String(v2Map.get("clinic.brand.display_name")).trim() : "";
	const v2Phone = typeof v2Map.get("clinic.brand.phone") === "string" ? String(v2Map.get("clinic.brand.phone")).trim() : "";

	const brandAccentColor = narrowBrandColor(storedBranding.brandAccentColor);
	const rawPortalAccent =
		readOptionalString(storedBranding, "portalAccentHex") ??
		(clinicRow?.portalAccentHex?.trim() || null) ??
		(v2Accent || null);

	const palette = resolveWcagBrandPalette(brandAccentColor, rawPortalAccent);

	const layoutParsed = brandLayoutDensitySchema.safeParse(storedBranding.layoutDensity);
	const fontParsed = brandFontFamilySchema.safeParse(storedBranding.fontFamily);
	const headerParsed = brandHeaderStyleSchema.safeParse(storedBranding.headerStyle);

	const clinicName =
		readOptionalString(storedBranding, "clinicName") ??
		(v2Name || null) ??
		(clinicRow?.name?.trim() || null) ??
		(orgRow?.name?.trim() || null) ??
		"Стоматологическая клиника";

	const clinicLegalName =
		readOptionalString(storedBranding, "clinicLegalName") ??
		(orgRow?.name?.trim() || clinicName);

	const clinicAddress =
		readOptionalString(storedBranding, "clinicAddress") ??
		(clinicRow?.address?.trim() || null) ??
		(orgRow?.legalAddress?.trim() || null) ??
		"";

	const clinicPhone =
		readOptionalString(storedBranding, "clinicPhone") ??
		(v2Phone || null) ??
		(clinicRow?.phone?.trim() || null) ??
		"";

	const logoUrl =
		readOptionalString(storedBranding, "logoUrl") ??
		(clinicRow?.brandLogoUrl?.trim() || null) ??
		(v2Logo || null);

	const stampUrl =
		readOptionalString(storedBranding, "stampUrl") ??
		(clinicRow?.stampImageUrl?.trim() || null);

	return {
		organizationId,
		clinicName,
		clinicLegalName,
		clinicAddress,
		clinicPhone,
		clinicLicenseNumber: orgRow?.medicalLicenseNumber?.trim() || null,
		slogan: readOptionalString(storedBranding, "slogan") ?? "Бережная стоматология с заботой о вашей улыбке",
		logoUrl,
		stampUrl,
		brandAccentColor,
		portalAccentHex: palette.primaryHex,
		layoutDensity: layoutParsed.success ? layoutParsed.data : "spacious",
		fontFamily: fontParsed.success ? fontParsed.data : "inter_sans",
		headerStyle: headerParsed.success ? headerParsed.data : "full_banner",
		showClinicLogo: readBoolean(storedBranding, "showClinicLogo", true),
		showClinicRequisites: readBoolean(storedBranding, "showClinicRequisites", true),
		showClinicContacts: readBoolean(storedBranding, "showClinicContacts", true),
		showQrVerification: readBoolean(storedBranding, "showQrVerification", true),
		showStamp: readBoolean(storedBranding, "showStamp", true),
		showWatermark: readBoolean(storedBranding, "showWatermark", false),
		customDisclaimer:
			readOptionalString(storedBranding, "customDisclaimer") ??
			"Предварительный план лечения составлен индивидуально. Точный объём процедур подтверждается врачом перед началом этапа.",
		customWatermarkText: readOptionalString(storedBranding, "customWatermarkText") ?? "ПРЕДВАРИТЕЛЬНЫЙ ПЛАН",
		palette,
	};
}

export function toPublicBrandingSummary(config: ClinicBrandingConfig): PublicClinicBrandingSummary {
	return {
		clinicName: config.clinicName,
		slogan: config.slogan,
		logoUrl: config.logoUrl,
		clinicAddress: config.clinicAddress,
		clinicPhone: config.clinicPhone,
		brandAccentColor: config.brandAccentColor,
		portalAccentHex: config.portalAccentHex,
		headerStyle: config.headerStyle,
		fontFamily: config.fontFamily,
		showClinicLogo: config.showClinicLogo,
		showClinicContacts: config.showClinicContacts,
		showQrVerification: config.showQrVerification,
		customDisclaimer: config.customDisclaimer,
		palette: config.palette,
	};
}

export async function updateClinicBrandingInTx(
	tx: TenantDb,
	organizationId: string,
	input: UpdateClinicBrandingBody,
	actorUserId: string | null,
): Promise<ClinicBrandingConfig> {
	const current = await resolveClinicBrandingInTx(tx, organizationId);

	const [orgRow] = await tx
		.select({
			id: organizations.id,
			workspaceFeatureFlags: organizations.workspaceFeatureFlags,
		})
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);

	const prevFlags = isPlainRecord(orgRow?.workspaceFeatureFlags)
		? { ...orgRow.workspaceFeatureFlags }
		: {};
	const prevBrandingV1 = toPlainRecord(prevFlags.brandingV1);

	const nextBrandAccent = input.brandAccentColor ?? current.brandAccentColor;
	const nextRawAccentHex =
		input.portalAccentHex !== undefined
			? input.portalAccentHex
			: input.brandAccentColor !== undefined
				? CLINIC_BRAND_PALETTES[input.brandAccentColor].primaryHex
				: current.portalAccentHex;

	const nextPalette = resolveWcagBrandPalette(nextBrandAccent, nextRawAccentHex);

	const nextBrandingV1: Record<string, unknown> = {
		...prevBrandingV1,
		clinicName: input.clinicName ?? current.clinicName,
		clinicLegalName:
			input.clinicLegalName !== undefined ? (input.clinicLegalName ?? "") : current.clinicLegalName,
		clinicAddress:
			input.clinicAddress !== undefined ? (input.clinicAddress ?? "") : current.clinicAddress,
		clinicPhone: input.clinicPhone !== undefined ? (input.clinicPhone ?? "") : current.clinicPhone,
		slogan: input.slogan !== undefined ? (input.slogan ?? "") : current.slogan,
		logoUrl: input.logoUrl !== undefined ? (input.logoUrl || null) : current.logoUrl,
		stampUrl: input.stampUrl !== undefined ? (input.stampUrl || null) : current.stampUrl,
		brandAccentColor: nextBrandAccent,
		portalAccentHex: nextPalette.primaryHex,
		layoutDensity: input.layoutDensity ?? current.layoutDensity,
		fontFamily: input.fontFamily ?? current.fontFamily,
		headerStyle: input.headerStyle ?? current.headerStyle,
		showClinicLogo: input.showClinicLogo ?? current.showClinicLogo,
		showClinicRequisites: input.showClinicRequisites ?? current.showClinicRequisites,
		showClinicContacts: input.showClinicContacts ?? current.showClinicContacts,
		showQrVerification: input.showQrVerification ?? current.showQrVerification,
		showStamp: input.showStamp ?? current.showStamp,
		showWatermark: input.showWatermark ?? current.showWatermark,
		customDisclaimer:
			input.customDisclaimer !== undefined ? (input.customDisclaimer ?? "") : current.customDisclaimer,
		customWatermarkText:
			input.customWatermarkText !== undefined
				? (input.customWatermarkText ?? "")
				: current.customWatermarkText,
	};

	await tx
		.update(organizations)
		.set({
			workspaceFeatureFlags: {
				...prevFlags,
				brandingV1: nextBrandingV1,
			},
			updatedAt: new Date(),
			...(input.clinicLegalName !== undefined && input.clinicLegalName
				? { name: input.clinicLegalName }
				: {}),
			...(input.clinicAddress !== undefined ? { legalAddress: input.clinicAddress } : {}),
		})
		.where(eq(organizations.id, organizationId));

	const [primaryClinic] = await tx
		.select({ id: clinics.id })
		.from(clinics)
		.where(eq(clinics.organizationId, organizationId))
		.orderBy(asc(clinics.createdAt), asc(clinics.id))
		.limit(1);

	if (primaryClinic) {
		await tx
			.update(clinics)
			.set({
				...(input.clinicName !== undefined ? { name: input.clinicName } : {}),
				...(input.clinicAddress !== undefined ? { address: input.clinicAddress } : {}),
				...(input.clinicPhone !== undefined ? { phone: input.clinicPhone } : {}),
				...(input.logoUrl !== undefined ? { brandLogoUrl: input.logoUrl || null } : {}),
				...(input.stampUrl !== undefined ? { stampImageUrl: input.stampUrl || null } : {}),
				portalAccentHex: nextPalette.primaryHex,
			})
			.where(and(eq(clinics.id, primaryClinic.id), eq(clinics.organizationId, organizationId)));
	}

	const settingsBatchItems: Array<{
		key: string;
		scopeType: "org";
		scopeId: string;
		value: unknown;
	}> = [
		{
			key: "clinic.brand.portal_accent_hex",
			scopeType: "org",
			scopeId: organizationId,
			value: nextPalette.primaryHex,
		},
	];

	if (input.logoUrl !== undefined) {
		settingsBatchItems.push({
			key: "clinic.brand.logo_url",
			scopeType: "org",
			scopeId: organizationId,
			value: input.logoUrl ?? "",
		});
	}
	if (input.clinicName !== undefined) {
		settingsBatchItems.push({
			key: "clinic.brand.display_name",
			scopeType: "org",
			scopeId: organizationId,
			value: input.clinicName,
		});
	}
	if (input.clinicPhone !== undefined) {
		settingsBatchItems.push({
			key: "clinic.brand.phone",
			scopeType: "org",
			scopeId: organizationId,
			value: input.clinicPhone ?? "",
		});
	}

	await applySettingsBatchUpdate({
		organizationId,
		items: settingsBatchItems,
		changeSource: "ui",
		actorUserId,
		reason: "Обновление фирменного стиля клиники",
		tx,
	});

	return resolveClinicBrandingInTx(tx, organizationId);
}
