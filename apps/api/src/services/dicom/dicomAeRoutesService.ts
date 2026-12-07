/**
 * dicomAeRoutesService.ts — Multi-station & branch DICOM AE routing (H2-Delta / GAP-03)
 * and charset encoding helpers (ISO_IR 192 UTF-8, ISO_IR 144 Cyrillic, Latin Translit).
 */

import type {
	DicomAeRouteDto,
	DicomAeRouteUpsertInput,
	DicomAutoBindPolicy,
	DicomCharsetProfile,
} from "@dental/shared";
import { and, asc, eq, isNull, or } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	deletePublicRouteIndex,
	resolvePublicRouteIndex,
	upsertPublicRouteIndex,
} from "../../security/publicRouteIndex.js";
import { resolveDicomScpOrganizationId } from "../../security/publicTokenResolver.js";

type SchemaTx = TenantDb;

const TRANSLIT_MAP: Readonly<Record<string, string>> = {
	А: "A", Б: "B", В: "V", Г: "G", Д: "D", Е: "E", Ё: "E", Ж: "Zh",
	З: "Z", И: "I", Й: "Y", К: "K", Л: "L", М: "M", Н: "N", О: "O",
	П: "P", Р: "R", С: "S", Т: "T", У: "U", Ф: "F", Х: "Kh", Ц: "Ts",
	Ч: "Ch", Ш: "Sh", Щ: "Shch", Ъ: "", Ы: "Y", Ь: "", Э: "E", Ю: "Yu", Я: "Ya",
	а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh",
	з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o",
	п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts",
	ч: "ch", ш: "sh", щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
	"№": "N",
};

export function transliterateCyrillicToLatin(text: string): string {
	let out = "";
	for (const ch of text) {
		const mapped = TRANSLIT_MAP[ch];
		out += mapped !== undefined ? mapped : ch;
	}
	return out;
}

export function encodeIso88595Buffer(text: string): Buffer {
	const bytes: number[] = [];
	for (let i = 0; i < text.length; i += 1) {
		const code = text.charCodeAt(i);
		if (code <= 0x7f) {
			bytes.push(code);
		} else if (code >= 0x0410 && code <= 0x044f) {
			// А..Я (0x0410..0x042F -> 0xB0..0xCF), а..я (0x0430..0x044F -> 0xD0..0xEF)
			bytes.push(code - 0x0410 + 0xb0);
		} else if (code === 0x0401) {
			bytes.push(0xa1); // Ё
		} else if (code === 0x0451) {
			bytes.push(0xf1); // ё
		} else if (code === 0x2116) {
			bytes.push(0xf0); // №
		} else {
			bytes.push(0x3f); // '?'
		}
	}
	return Buffer.from(bytes);
}

export function resolveSpecificCharacterSetTag(profile: DicomCharsetProfile): string {
	switch (profile) {
		case "cyrillic_iso":
			return "ISO_IR 144";
		case "latin_translit":
			return "ISO_IR 6";
		case "utf8":
		default:
			return "ISO_IR 192";
	}
}

export function encodeDicomTextByProfile(
	text: string,
	profile: DicomCharsetProfile,
): Buffer {
	switch (profile) {
		case "cyrillic_iso":
			return encodeIso88595Buffer(text);
		case "latin_translit":
			return Buffer.from(transliterateCyrillicToLatin(text), "ascii");
		case "utf8":
		default:
			return Buffer.from(text, "utf8");
	}
}

function toCharsetProfile(raw: string): DicomCharsetProfile {
	if (raw === "cyrillic_iso" || raw === "latin_translit" || raw === "utf8") {
		return raw;
	}
	return "utf8";
}

function toAutoBindPolicy(raw: string): DicomAutoBindPolicy {
	if (
		raw === "patient_id_only" ||
		raw === "patient_id_then_name_dob" ||
		raw === "unassigned_inbox"
	) {
		return raw;
	}
	return "patient_id_then_name_dob";
}

function mapRowToDto(
	row: typeof schema.dicomAeRoutes.$inferSelect,
): DicomAeRouteDto {
	return {
		id: row.id,
		organizationId: row.organizationId,
		clinicId: row.clinicId ?? null,
		defaultWorkstationId: row.defaultWorkstationId ?? null,
		calledAeTitle: row.calledAeTitle,
		callingAeTitle: row.callingAeTitle ?? null,
		displayLabel: row.displayLabel,
		charsetProfile: toCharsetProfile(row.charsetProfile),
		modalityOverride: row.modalityOverride ?? null,
		autoBindPolicy: toAutoBindPolicy(row.autoBindPolicy),
		isActive: row.isActive,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
}

export async function listDicomAeRoutes(
	tx: SchemaTx,
	organizationId: string,
): Promise<DicomAeRouteDto[]> {
	const rows = await tx
		.select()
		.from(schema.dicomAeRoutes)
		.where(eq(schema.dicomAeRoutes.organizationId, organizationId))
		.orderBy(asc(schema.dicomAeRoutes.calledAeTitle));
	return rows.map(mapRowToDto);
}

export async function upsertDicomAeRoutesInTx(
	tx: SchemaTx,
	organizationId: string,
	routes: readonly DicomAeRouteUpsertInput[],
): Promise<{
	readonly routes: DicomAeRouteDto[];
	readonly touchedAeTitles: readonly string[];
	readonly removedAeTitles: readonly string[];
}> {
	const existing = await tx
		.select()
		.from(schema.dicomAeRoutes)
		.where(eq(schema.dicomAeRoutes.organizationId, organizationId));

	const existingByKey = new Map<string, typeof schema.dicomAeRoutes.$inferSelect>();
	for (const row of existing) {
		existingByKey.set(`${row.calledAeTitle}::${row.callingAeTitle ?? "*"}`, row);
	}

	const keptIds = new Set<string>();
	const touchedAeTitles = new Set<string>();

	for (const item of routes) {
		const calledAe = item.calledAeTitle.trim();
		const callingAe = item.callingAeTitle?.trim() || null;
		const key = `${calledAe}::${callingAe ?? "*"}`;
		const prev =
			(item.id ? existing.find((r) => r.id === item.id) : undefined) ??
			existingByKey.get(key);

		touchedAeTitles.add(calledAe);

		if (prev) {
			keptIds.add(prev.id);
			await tx
				.update(schema.dicomAeRoutes)
				.set({
					clinicId: item.clinicId ?? null,
					defaultWorkstationId: item.defaultWorkstationId ?? null,
					calledAeTitle: calledAe,
					callingAeTitle: callingAe,
					displayLabel: item.displayLabel.trim(),
					charsetProfile: item.charsetProfile,
					modalityOverride: item.modalityOverride?.trim() || null,
					autoBindPolicy: item.autoBindPolicy,
					isActive: item.isActive,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(schema.dicomAeRoutes.id, prev.id),
						eq(schema.dicomAeRoutes.organizationId, organizationId),
					),
				);
		} else {
			const [inserted] = await tx
				.insert(schema.dicomAeRoutes)
				.values({
					organizationId,
					clinicId: item.clinicId ?? null,
					defaultWorkstationId: item.defaultWorkstationId ?? null,
					calledAeTitle: calledAe,
					callingAeTitle: callingAe,
					displayLabel: item.displayLabel.trim(),
					charsetProfile: item.charsetProfile,
					modalityOverride: item.modalityOverride?.trim() || null,
					autoBindPolicy: item.autoBindPolicy,
					isActive: item.isActive,
				})
				.returning();
			if (inserted) {
				keptIds.add(inserted.id);
			}
		}
	}

	const removedAeTitles: string[] = [];
	for (const row of existing) {
		if (!keptIds.has(row.id)) {
			await tx
				.delete(schema.dicomAeRoutes)
				.where(
					and(
						eq(schema.dicomAeRoutes.id, row.id),
						eq(schema.dicomAeRoutes.organizationId, organizationId),
					),
				);
			if (!touchedAeTitles.has(row.calledAeTitle)) {
				removedAeTitles.push(row.calledAeTitle);
			}
		}
	}

	const updated = await listDicomAeRoutes(tx, organizationId);
	return {
		routes: updated,
		touchedAeTitles: [...touchedAeTitles],
		removedAeTitles,
	};
}

export async function syncDicomAePublicIndexOffTx(params: {
	readonly organizationId: string;
	readonly routes: readonly DicomAeRouteDto[];
	readonly removedAeTitles: readonly string[];
}): Promise<void> {
	for (const ae of params.removedAeTitles) {
		await deletePublicRouteIndex("dicom_ae", ae, params.organizationId);
	}
	const activeByAe = new Map<string, DicomAeRouteDto[]>();
	for (const route of params.routes) {
		if (!route.isActive) continue;
		const list = activeByAe.get(route.calledAeTitle) ?? [];
		list.push(route);
		activeByAe.set(route.calledAeTitle, list);
	}
	for (const [calledAe, list] of activeByAe.entries()) {
		await upsertPublicRouteIndex({
			kind: "dicom_ae",
			rawToken: calledAe,
			organizationId: params.organizationId,
			resourceId: list[0]?.id ?? null,
			metadataJson: {
				calledAeTitle: calledAe,
				routeCount: list.length,
				charsetProfile: list[0]?.charsetProfile ?? "utf8",
			},
		});
	}
}

export async function resolveDicomAeRoutePolicy(params: {
	readonly calledAe: string;
	readonly callingAe?: string | undefined;
	readonly defaultOrganizationId?: string | null | undefined;
}): Promise<{
	readonly organizationId: string | null;
	readonly route: DicomAeRouteDto | null;
}> {
	const called = params.calledAe.trim();
	const calling = params.callingAe?.trim() || "";

	let orgId: string | null = params.defaultOrganizationId ?? null;
	if (!orgId && called) {
		const idx = await resolvePublicRouteIndex("dicom_ae", called);
		if (idx.status === "found") {
			orgId = idx.organizationId;
		} else {
			orgId = await resolveDicomScpOrganizationId(called);
		}
	}
	if (!orgId) {
		return { organizationId: null, route: null };
	}

	const matchedRows = await withTenantReadCtx(orgId, async (tx) => {
		return tx
			.select()
			.from(schema.dicomAeRoutes)
			.where(
				and(
					eq(schema.dicomAeRoutes.organizationId, orgId),
					eq(schema.dicomAeRoutes.isActive, true),
					eq(schema.dicomAeRoutes.calledAeTitle, called),
					calling
						? or(
								eq(schema.dicomAeRoutes.callingAeTitle, calling),
								isNull(schema.dicomAeRoutes.callingAeTitle),
							)
						: isNull(schema.dicomAeRoutes.callingAeTitle),
				),
			);
	});

	const exactMatch = calling
		? matchedRows.find((r) => r.callingAeTitle === calling)
		: undefined;
	const wildcardMatch = matchedRows.find((r) => r.callingAeTitle === null);
	const chosen = exactMatch ?? wildcardMatch ?? matchedRows[0] ?? null;

	return {
		organizationId: orgId,
		route: chosen ? mapRowToDto(chosen) : null,
	};
}
