import { fdiToothNumberSchema } from "@dental/shared";
import { and, desc, eq, ne, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { definePublicRoute } from "../../core/routeFactories.js";
import { type TenantDb, withTenantReadCtx } from "../../db/rls.js";
import {
	imagingStudies,
	patientImplantInstallations,
	serviceCatalogItems,
	toothStates,
	treatmentItems,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
	warrantyCertificates,
	xrayScans,
} from "../../db/schema.js";
import {
	extractExternalWorkFlag,
	isToothReferenced,
	resolvePlanItemServiceTitle,
} from "../odontogram/toothConnectionsBuilder.js";
import { verifyPortalProfileRequest } from "./profile/portalProfileQueries.js";

const ADULT_PERMANENT_FDI: readonly number[] = [
	18, 17, 16, 15, 14, 13, 12, 11,
	21, 22, 23, 24, 25, 26, 27, 28,
	48, 47, 46, 45, 44, 43, 42, 41,
	31, 32, 33, 34, 35, 36, 37, 38,
];

const PORTAL_TOOTH_STATUS_LABELS_RU: Record<string, string> = {
	healthy: "Здоров",
	idle: "Здоров",
	caries: "Требуется лечение (кариес)",
	pulpitis: "Требуется лечение (пульпит)",
	periodontitis: "Требуется лечение (периодонтит)",
	filled: "Пролечен (пломба)",
	done: "Пролечен (пломба)",
	root_canal_treated: "Пролечены корневые каналы",
	treatment: "Пролечены корневые каналы",
	crown: "Установлена коронка",
	planned_crown: "Запланирована коронка",
	temporary_crown: "Временная коронка",
	bridge: "Мостовидный протез",
	bridge_abutment: "Опора мостовидного протеза",
	implant: "Установлен имплантат",
	planned_implant: "Запланирован имплантат",
	veneer: "Установлен винир",
	inlay: "Восстановлен вкладкой",
	onlay: "Восстановлен накладкой",
	missing: "Зуб отсутствует",
	extracted: "Зуб удалён",
	root: "Требуется консультация (корень)",
	retained: "Ретинированный зуб",
	impacted: "Ретинированный зуб",
	defective_restoration: "Рекомендуется замена пломбы",
	calculus: "Рекомендуется гигиена",
	crack: "Требуется осмотр (трещина эмали)",
	fracture: "Требуется восстановление",
	wedge: "Клиновидный дефект",
	attrition: "Повышенная стираемость",
	gingivitis: "Воспаление десны",
	recession: "Рецессия десны",
	resorption: "Наблюдение корня",
};

const PORTAL_SURFACE_LABELS_RU: Record<string, string> = {
	m: "Медиальная",
	mesial: "Медиальная",
	o: "Жевательная",
	occlusal: "Жевательная",
	i: "Режущий край",
	d: "Дистальная",
	distal: "Дистальная",
	v: "Щёчная",
	b: "Щёчная",
	buccal: "Щёчная",
	vestibular: "Щёчная",
	l: "Язычная / нёбная",
	lingual: "Язычная / нёбная",
	palatal: "Нёбная",
	c: "Пришеечная",
	cervical: "Пришеечная",
};

const NEEDS_TREATMENT_STATES = new Set<string>([
	"caries",
	"pulpitis",
	"periodontitis",
	"root",
	"defective_restoration",
	"calculus",
	"crack",
	"fracture",
	"planned_crown",
	"planned_implant",
]);

const TREATED_STATES = new Set<string>([
	"filled",
	"done",
	"crown",
	"temporary_crown",
	"bridge",
	"bridge_abutment",
	"implant",
	"veneer",
	"inlay",
	"onlay",
	"root_canal_treated",
	"treatment",
]);

const MISSING_STATES = new Set<string>(["missing", "extracted"]);

export function formatPortalToothStatusRu(state: string | null | undefined): string {
	if (!state) return "Здоров";
	const parts = state
		.split("+")
		.map((part) => part.trim().toLowerCase())
		.filter(Boolean);
	if (parts.length === 0) return "Здоров";
	const labels = parts.map((p) => PORTAL_TOOTH_STATUS_LABELS_RU[p] ?? "Требует наблюдения");
	return [...new Set(labels)].join(" · ");
}

function formatPortalSurfacesRu(surfaces: unknown): string[] {
	if (!Array.isArray(surfaces)) return [];
	const out: string[] = [];
	for (const s of surfaces) {
		if (typeof s !== "string") continue;
		const key = s.trim().toLowerCase();
		const label = PORTAL_SURFACE_LABELS_RU[key];
		if (label && !out.includes(label)) {
			out.push(label);
		}
	}
	return out;
}

/**
 * 152-ФЗ санитация клинического текста для пациента:
 * вырезает шифры МКБ-10, UUID, внутренние служебные коды и ссылки на номенклатуру.
 */
export function sanitizeClinicalTextForPatient(raw: string | null | undefined): string | null {
	if (!raw || typeof raw !== "string") return null;
	const cleaned = raw
		.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "")
		.replace(/\b[A-ZА-Я]\d{2}(?:\.\d{1,2})?\b/g, "")
		.replace(/\bA\d{2}\.\d{2}\.\d{3}(?:\.\d{3})?\b/gi, "")
		.replace(/\(\s*\)/g, "")
		.replace(/\s{2,}/g, " ")
		.trim();
	return cleaned.length > 0 ? cleaned : null;
}

function formatPortalModalityRu(modality: string | null | undefined, kind: string | null | undefined): string {
	const raw = (modality || kind || "").trim().toLowerCase();
	if (raw.includes("cbct") || raw.includes("ct") || raw.includes("3d") || raw.includes("клкт")) {
		return "3D-снимок (КТ)";
	}
	if (raw.includes("optg") || raw.includes("opg") || raw.includes("panoram")) {
		return "Панорамный снимок";
	}
	if (raw.includes("photo") || raw.includes("intraoral")) {
		return "Фотография зуба";
	}
	return "Прицельный снимок";
}

function buildSqlToothMatch(column: AnyPgColumn, toothNum: number): SQL<unknown> {
	const toothStr = String(toothNum);
	const boundaryRegex = `(^|[^0-9])${toothNum}([^0-9]|$)`;
	return sql`(${column} IS NOT NULL AND (${column} = ${toothStr} OR ${column} ~ ${boundaryRegex} OR ${column} ~ '[-–—]'))`;
}

function resolveWarrantyToothNumbers(itemsJson: unknown): number[] {
	if (!Array.isArray(itemsJson)) return [];
	const out: number[] = [];
	for (const entry of itemsJson) {
		if (!entry || typeof entry !== "object") continue;
		const rawVal =
			Reflect.get(entry, "toothNumber") ??
			Reflect.get(entry, "tooth") ??
			Reflect.get(entry, "toothFdi");
		if (typeof rawVal === "number" && Number.isInteger(rawVal)) {
			out.push(rawVal);
		} else if (typeof rawVal === "string") {
			for (const candidate of ADULT_PERMANENT_FDI) {
				if (isToothReferenced(rawVal, candidate)) {
					out.push(candidate);
				}
			}
		}
	}
	return out;
}

const portalToothParamsSchema = z.object({
	toothNumber: z.coerce.number().int().pipe(fdiToothNumberSchema),
});

async function loadPortalOdontogramSummary(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
) {
	const [stateRows, planItemRows, studyRows, scanRows, certRows, implantRows] = await Promise.all([
		tx
			.select({
				toothNumber: toothStates.toothNumber,
				state: toothStates.state,
				surfaces: toothStates.surfaces,
				clinicalData: toothStates.clinicalData,
				updatedAt: toothStates.updatedAt,
			})
			.from(toothStates)
			.where(
				and(
					eq(toothStates.organizationId, organizationId),
					eq(toothStates.patientId, patientId),
				),
			),
		tx
			.select({
				toothNumber: treatmentPlanItemsNew.toothNumber,
				planStatus: treatmentPlans.status,
				alternativeStatus: treatmentPlans.alternativeStatus,
			})
			.from(treatmentPlanItemsNew)
			.innerJoin(treatmentPlans, eq(treatmentPlans.id, treatmentPlanItemsNew.planId))
			.where(
				and(
					eq(treatmentPlans.organizationId, organizationId),
					eq(treatmentPlans.patientId, patientId),
					ne(treatmentPlans.status, "Rejected"),
					ne(treatmentPlans.alternativeStatus, "declined"),
				),
			),
		tx
			.select({ toothCode: imagingStudies.toothCode })
			.from(imagingStudies)
			.where(
				and(
					eq(imagingStudies.organizationId, organizationId),
					eq(imagingStudies.patientId, patientId),
				),
			),
		tx
			.select({ toothCode: xrayScans.toothCode })
			.from(xrayScans)
			.where(
				and(
					eq(xrayScans.organizationId, organizationId),
					eq(xrayScans.patientId, patientId),
				),
			),
		tx
			.select({
				status: warrantyCertificates.status,
				isPrognosticNoWarranty: warrantyCertificates.isPrognosticNoWarranty,
				itemsJson: warrantyCertificates.itemsJson,
				expiresAt: warrantyCertificates.expiresAt,
			})
			.from(warrantyCertificates)
			.where(
				and(
					eq(warrantyCertificates.organizationId, organizationId),
					eq(warrantyCertificates.patientId, patientId),
				),
			),
		tx
			.select({
				toothNumberFdi: patientImplantInstallations.toothNumberFdi,
				installedAt: patientImplantInstallations.installedAt,
			})
			.from(patientImplantInstallations)
			.where(
				and(
					eq(patientImplantInstallations.organizationId, organizationId),
					eq(patientImplantInstallations.patientId, patientId),
					eq(patientImplantInstallations.isArchived, false),
				),
			),
	]);

	const stateMap = new Map<number, (typeof stateRows)[number]>();
	for (const row of stateRows) {
		stateMap.set(row.toothNumber, row);
	}

	const plannedCountByTooth = new Map<number, number>();
	for (const item of planItemRows) {
		if (item.toothNumber !== null && item.planStatus !== "Completed") {
			plannedCountByTooth.set(
				item.toothNumber,
				(plannedCountByTooth.get(item.toothNumber) ?? 0) + 1,
			);
		}
	}

	const nowMs = Date.now();
	const warrantyByTooth = new Map<number, string>();
	for (const cert of certRows) {
		if (
			cert.isPrognosticNoWarranty ||
			cert.status === "voided" ||
			cert.expiresAt.getTime() < nowMs
		) {
			continue;
		}
		const expIso = cert.expiresAt.toISOString();
		for (const tNum of resolveWarrantyToothNumbers(cert.itemsJson)) {
			const existing = warrantyByTooth.get(tNum);
			if (!existing || expIso > existing) {
				warrantyByTooth.set(tNum, expIso);
			}
		}
	}
	for (const imp of implantRows) {
		const exp = new Date(imp.installedAt.getTime());
		exp.setFullYear(exp.getFullYear() + 10);
		if (exp.getTime() >= nowMs) {
			const expIso = exp.toISOString();
			const existing = warrantyByTooth.get(imp.toothNumberFdi);
			if (!existing || expIso > existing) {
				warrantyByTooth.set(imp.toothNumberFdi, expIso);
			}
		}
	}

	const allToothNumbers = new Set<number>(ADULT_PERMANENT_FDI);
	for (const row of stateRows) {
		if (row.toothNumber >= 11 && row.toothNumber <= 85) {
			allToothNumbers.add(row.toothNumber);
		}
	}

	let healthyCount = 0;
	let treatedCount = 0;
	let needsTreatmentCount = 0;
	let missingCount = 0;

	const teeth = [...allToothNumbers]
		.sort((a, b) => a - b)
		.map((toothNumber) => {
			const row = stateMap.get(toothNumber);
			const rawState = row?.state ?? "Healthy";
			const lower = rawState.toLowerCase();
			const isExternalWork = row
				? extractExternalWorkFlag(row.clinicalData, null)
				: false;

			const isPermanent = toothNumber >= 11 && toothNumber <= 48;
			if (isPermanent) {
				const parts = lower.split("+").map((p) => p.trim());
				if (parts.some((p) => MISSING_STATES.has(p))) {
					missingCount += 1;
				} else if (parts.some((p) => NEEDS_TREATMENT_STATES.has(p))) {
					needsTreatmentCount += 1;
				} else if (parts.some((p) => TREATED_STATES.has(p))) {
					treatedCount += 1;
				} else {
					healthyCount += 1;
				}
			}

			let scansCount = 0;
			for (const st of studyRows) {
				if (isToothReferenced(st.toothCode, toothNumber)) scansCount += 1;
			}
			for (const sc of scanRows) {
				if (isToothReferenced(sc.toothCode, toothNumber)) scansCount += 1;
			}

			const warrantyExpiresAtIso = isExternalWork
				? null
				: (warrantyByTooth.get(toothNumber) ?? null);
			const plannedItemsCount = plannedCountByTooth.get(toothNumber) ?? 0;

			return {
				toothNumber,
				status: rawState,
				statusLabelRu: formatPortalToothStatusRu(rawState),
				surfacesRu: formatPortalSurfacesRu(row?.surfaces),
				hasActivePlanItem: plannedItemsCount > 0,
				plannedItemsCount,
				hasActiveWarranty: Boolean(warrantyExpiresAtIso),
				warrantyExpiresAtIso,
				scansCount,
				isExternalWork,
				updatedAtIso: row?.updatedAt ? row.updatedAt.toISOString() : null,
			};
		});

	const presentTeethCount = Math.max(1, ADULT_PERMANENT_FDI.length - missingCount);
	const sanationPercent = Math.min(
		100,
		Math.max(0, Math.round(((healthyCount + treatedCount) / presentTeethCount) * 100)),
	);

	return {
		success: true,
		sanationSummary: {
			totalTeeth: ADULT_PERMANENT_FDI.length,
			presentTeethCount: ADULT_PERMANENT_FDI.length - missingCount,
			healthyCount,
			treatedCount,
			needsTreatmentCount,
			missingCount,
			sanationPercent,
			isSanated: needsTreatmentCount === 0,
			statusLabelRu:
				needsTreatmentCount === 0
					? "Полость рта санирована"
					: "Требуется плановое лечение",
		},
		teeth,
	};
}

export async function registerPortalOdontogramRoutes(
	server: FastifyInstance,
): Promise<void> {
	/**
	 * GET /api/portal/odontogram
	 * Санированная зубная формула пациента и индекс санации (152-ФЗ).
	 */
	definePublicRoute(server, {
		method: "GET",
		path: "/odontogram",
		handler: async ({ request, reply }) => {
			const auth = await verifyPortalProfileRequest(request, reply);
			if (!auth) return reply;

			return withTenantReadCtx(auth.organizationId, (tx) =>
				loadPortalOdontogramSummary(tx, auth.organizationId, auth.patientId),
			);
		},
	});

	/**
	 * GET /api/portal/odontogram/tooth/:toothNumber
	 * Санированная история зуба для личного кабинета пациента (152-ФЗ):
	 * без внутренних заметок, без ревизий дневников, без маржи/комиссий и сырых кодов.
	 */
	definePublicRoute(server, {
		method: "GET",
		path: "/odontogram/tooth/:toothNumber",
		paramsSchema: portalToothParamsSchema,
		validationErrorCode: "InvalidToothNumber",
		validationErrorMessage: "Укажите корректный номер зуба по системе FDI.",
		handler: async ({ params, request, reply }) => {
			const auth = await verifyPortalProfileRequest(request, reply);
			if (!auth) return reply;

			const { toothNumber } = params;
			const toothBoundaryRegex = `(^|[^0-9])${toothNumber}([^0-9]|$)`;
			const toothStr = String(toothNumber);

			return withTenantReadCtx(auth.organizationId, async (tx) => {
				const [
					[stateRow],
					performedRows,
					planRows,
					certRows,
					implantRows,
					studyRows,
					scanRows,
				] = await Promise.all([
					tx
						.select({
							toothNumber: toothStates.toothNumber,
							state: toothStates.state,
							surfaces: toothStates.surfaces,
							clinicalData: toothStates.clinicalData,
							updatedAt: toothStates.updatedAt,
						})
						.from(toothStates)
						.where(
							and(
								eq(toothStates.organizationId, auth.organizationId),
								eq(toothStates.patientId, auth.patientId),
								eq(toothStates.toothNumber, toothNumber),
							),
						)
						.limit(1),
					tx
						.select({
							id: treatmentItems.id,
							title: treatmentItems.title,
							status: treatmentItems.status,
							toothCode: treatmentItems.toothCode,
							doctorName: users.fullName,
						})
						.from(treatmentItems)
						.leftJoin(users, eq(users.id, treatmentItems.plannedDoctorUserId))
						.where(
							and(
								eq(treatmentItems.organizationId, auth.organizationId),
								eq(treatmentItems.patientId, auth.patientId),
								eq(treatmentItems.status, "completed"),
								buildSqlToothMatch(treatmentItems.toothCode, toothNumber),
							),
						)
						.limit(100),
					tx
						.select({
							itemId: treatmentPlanItemsNew.id,
							planName: treatmentPlans.name,
							planStatus: treatmentPlans.status,
							itemName: treatmentPlanItemsNew.name,
							priceId: treatmentPlanItemsNew.priceId,
							catalogTitle: serviceCatalogItems.title,
							phase: treatmentPlanItemsNew.phase,
							quantity: treatmentPlanItemsNew.quantity,
							doctorName: users.fullName,
							createdAt: treatmentPlans.createdAt,
						})
						.from(treatmentPlanItemsNew)
						.innerJoin(
							treatmentPlans,
							eq(treatmentPlans.id, treatmentPlanItemsNew.planId),
						)
						.leftJoin(
							serviceCatalogItems,
							and(
								eq(serviceCatalogItems.organizationId, auth.organizationId),
								or(
									eq(
										sql`${serviceCatalogItems.id}::text`,
										sql`split_part(${treatmentPlanItemsNew.priceId}, '::', 1)`,
									),
									eq(
										serviceCatalogItems.code,
										sql`split_part(${treatmentPlanItemsNew.priceId}, '::', 1)`,
									),
								),
							),
						)
						.leftJoin(users, eq(users.id, treatmentPlanItemsNew.doctorId))
						.where(
							and(
								eq(treatmentPlans.organizationId, auth.organizationId),
								eq(treatmentPlans.patientId, auth.patientId),
								eq(treatmentPlanItemsNew.toothNumber, toothNumber),
								ne(treatmentPlans.status, "Rejected"),
								ne(treatmentPlans.alternativeStatus, "declined"),
							),
						)
						.orderBy(desc(treatmentPlans.createdAt))
						.limit(100),
					tx
						.select({
							id: warrantyCertificates.id,
							certificateNumber: warrantyCertificates.certificateNumber,
							status: warrantyCertificates.status,
							isPrognosticNoWarranty: warrantyCertificates.isPrognosticNoWarranty,
							itemsJson: warrantyCertificates.itemsJson,
							warrantyMonths: warrantyCertificates.warrantyMonths,
							serviceLifeMonths: warrantyCertificates.serviceLifeMonths,
							issuedAt: warrantyCertificates.issuedAt,
							expiresAt: warrantyCertificates.expiresAt,
							nextRecallDate: warrantyCertificates.nextRecallDate,
						})
						.from(warrantyCertificates)
						.where(
							and(
								eq(warrantyCertificates.organizationId, auth.organizationId),
								eq(warrantyCertificates.patientId, auth.patientId),
								sql`jsonb_typeof(${warrantyCertificates.itemsJson}) = 'array'`,
								sql`EXISTS (
									SELECT 1 FROM jsonb_array_elements(${warrantyCertificates.itemsJson}) AS elem
									WHERE COALESCE(elem->>'toothNumber', elem->>'tooth', elem->>'toothFdi', '') = ${toothStr}
									   OR COALESCE(elem->>'toothNumber', elem->>'tooth', elem->>'toothFdi', '') ~ ${toothBoundaryRegex}
									   OR COALESCE(elem->>'toothNumber', elem->>'tooth', elem->>'toothFdi', '') ~ '[-–—]'
								)`,
							),
						)
						.orderBy(desc(warrantyCertificates.issuedAt))
						.limit(50),
					tx
						.select({
							id: patientImplantInstallations.id,
							toothNumberFdi: patientImplantInstallations.toothNumberFdi,
							implantBrand: patientImplantInstallations.implantBrand,
							installedAt: patientImplantInstallations.installedAt,
						})
						.from(patientImplantInstallations)
						.where(
							and(
								eq(patientImplantInstallations.organizationId, auth.organizationId),
								eq(patientImplantInstallations.patientId, auth.patientId),
								eq(patientImplantInstallations.toothNumberFdi, toothNumber),
								eq(patientImplantInstallations.isArchived, false),
							),
						)
						.orderBy(desc(patientImplantInstallations.installedAt))
						.limit(20),
					tx
						.select({
							id: imagingStudies.id,
							title: imagingStudies.title,
							kind: imagingStudies.kind,
							modality: imagingStudies.modality,
							toothCode: imagingStudies.toothCode,
							capturedAt: imagingStudies.capturedAt,
							aiSummary: imagingStudies.aiSummary,
						})
						.from(imagingStudies)
						.where(
							and(
								eq(imagingStudies.organizationId, auth.organizationId),
								eq(imagingStudies.patientId, auth.patientId),
								buildSqlToothMatch(imagingStudies.toothCode, toothNumber),
							),
						)
						.orderBy(desc(imagingStudies.capturedAt))
						.limit(50),
					tx
						.select({
							id: xrayScans.id,
							originalFilename: xrayScans.originalFilename,
							kind: xrayScans.kind,
							toothCode: xrayScans.toothCode,
							capturedAt: xrayScans.capturedAt,
							aiSummary: xrayScans.aiSummary,
						})
						.from(xrayScans)
						.where(
							and(
								eq(xrayScans.organizationId, auth.organizationId),
								eq(xrayScans.patientId, auth.patientId),
								buildSqlToothMatch(xrayScans.toothCode, toothNumber),
							),
						)
						.orderBy(desc(xrayScans.capturedAt))
						.limit(50),
				]);

				const rawState = stateRow?.state ?? "Healthy";
				const isExternalWork = stateRow
					? extractExternalWorkFlag(stateRow.clinicalData, null)
					: false;

				const performedWorks = performedRows
					.filter((r) => isToothReferenced(r.toothCode, toothNumber))
					.map((r) => ({
						id: r.id,
						title: sanitizeClinicalTextForPatient(r.title) ?? "Проведённое лечение",
						statusRu: "Выполнено",
						doctorName: r.doctorName?.trim() || "Врач клиники",
					}));

				const seenPlanItems = new Set<string>();
				const plannedStages: Array<{
					id: string;
					planName: string;
					serviceTitle: string;
					phase: number;
					quantity: number;
					statusRu: string;
					doctorName: string | null;
					createdAtIso: string;
				}> = [];
				for (const p of planRows) {
					if (seenPlanItems.has(p.itemId)) continue;
					seenPlanItems.add(p.itemId);
					const resolvedTitle = resolvePlanItemServiceTitle({
						itemName: p.itemName,
						catalogTitle: p.catalogTitle,
						priceId: p.priceId,
					});
					plannedStages.push({
						id: p.itemId,
						planName: sanitizeClinicalTextForPatient(p.planName) ?? "План лечения",
						serviceTitle: sanitizeClinicalTextForPatient(resolvedTitle) ?? "Услуга по плану лечения",
						phase: p.phase,
						quantity: p.quantity,
						statusRu:
							p.planStatus === "Completed"
								? "Выполнено"
								: p.planStatus === "Approved"
									? "Согласовано"
									: "Запланировано",
						doctorName: p.doctorName?.trim() || null,
						createdAtIso: p.createdAt.toISOString(),
					});
				}

				const nowMs = Date.now();
				const warranties: Array<{
					certificateNumber: string;
					status: string;
					statusRu: string;
					warrantyMonths: number;
					issuedAtIso: string;
					expiresAtIso: string;
					nextRecallDateIso: string | null;
				}> = [];

				if (!isExternalWork) {
					for (const cert of certRows) {
						if (!resolveWarrantyToothNumbers(cert.itemsJson).includes(toothNumber)) continue;
						const isExpired = cert.expiresAt.getTime() < nowMs;
						const status = cert.isPrognosticNoWarranty
							? "prognostic_none"
							: cert.status === "voided"
								? "voided"
								: isExpired
									? "expired"
									: "active";
						if (status === "voided") continue;
						warranties.push({
							certificateNumber: cert.certificateNumber,
							status,
							statusRu:
								status === "prognostic_none"
									? "Без гарантии (особый клинический случай)"
									: status === "expired"
										? "Срок гарантии завершён"
										: "Действует",
							warrantyMonths: cert.warrantyMonths,
							issuedAtIso: cert.issuedAt.toISOString(),
							expiresAtIso: cert.expiresAt.toISOString(),
							nextRecallDateIso: cert.nextRecallDate
								? cert.nextRecallDate.toISOString()
								: null,
						});
					}
					for (const imp of implantRows) {
						const exp = new Date(imp.installedAt.getTime());
						exp.setFullYear(exp.getFullYear() + 10);
						const isExpired = exp.getTime() < nowMs;
						warranties.push({
							certificateNumber: `IMP-PASSPORT-${imp.toothNumberFdi}-${imp.id.slice(0, 8).toUpperCase()}`,
							status: isExpired ? "expired" : "active",
							statusRu: isExpired
								? "Срок гарантии завершён"
								: "Действует (паспорт имплантата)",
							warrantyMonths: 120,
							issuedAtIso: imp.installedAt.toISOString(),
							expiresAtIso: exp.toISOString(),
							nextRecallDateIso: null,
						});
					}
				}

				const scans: Array<{
					id: string;
					title: string;
					modalityRu: string;
					capturedAtIso: string;
					viewUrl: string;
					downloadUrl: string;
					patientSummary: string | null;
				}> = [];

				for (const st of studyRows) {
					if (!isToothReferenced(st.toothCode, toothNumber)) continue;
					scans.push({
						id: st.id,
						title: sanitizeClinicalTextForPatient(st.title) ?? `Снимок зуба ${toothNumber}`,
						modalityRu: formatPortalModalityRu(st.modality, st.kind),
						capturedAtIso: st.capturedAt.toISOString(),
						viewUrl: `/api/portal/scans/${st.id}/view`,
						downloadUrl: `/api/portal/scans/${st.id}/download`,
						patientSummary: sanitizeClinicalTextForPatient(st.aiSummary),
					});
				}
				for (const sc of scanRows) {
					if (!isToothReferenced(sc.toothCode, toothNumber)) continue;
					scans.push({
						id: sc.id,
						title:
							sanitizeClinicalTextForPatient(sc.originalFilename) ??
							`Прицельный снимок зуба ${toothNumber}`,
						modalityRu: formatPortalModalityRu(sc.kind, sc.kind),
						capturedAtIso: sc.capturedAt.toISOString(),
						viewUrl: `/api/portal/scans/${sc.id}/view`,
						downloadUrl: `/api/portal/scans/${sc.id}/download`,
						patientSummary: sanitizeClinicalTextForPatient(sc.aiSummary),
					});
				}

				return {
					success: true,
					toothNumber,
					status: rawState,
					statusLabelRu: formatPortalToothStatusRu(rawState),
					surfacesRu: formatPortalSurfacesRu(stateRow?.surfaces),
					isExternalWork,
					warrantyNoticeRu: isExternalWork
						? "Работа выполнена вне клиники — гарантия клиники не распространяется."
						: null,
					updatedAtIso: stateRow?.updatedAt ? stateRow.updatedAt.toISOString() : null,
					performedWorks,
					plannedStages,
					warranties,
					scans,
				};
			});
		},
	});
}
