import { createHash, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import {
	buildSurgicalGuideLabBundle,
	resolveValidIanaTimeZone,
	scrubStlOrPlyHeaderBytes,
	surgicalGuideSendToLabSchema,
	type SurgicalGuideSendToLabInput,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import { and, eq } from "drizzle-orm";
import type { TenantTxRunner } from "../../core/routeFactories.js";
import {
	cbctMultiImplantPlans,
	cbctStlRegistrations,
	cbctSurgicalGuideExports,
	dentalLabPartners,
	imagingStudies,
	labOrders,
	patientImplantPassports,
	patients,
} from "../../db/schema.js";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import { toSafeKopecksNumber } from "../../core/safeJson.js";
import { streamCadUploadToOrder } from "../labExchange/labCadStreamService.js";
import { clinicTimeZone } from "../reports/managerReports/timezone.js";
import { Radiology3dDomainError } from "./radiology3dErrors.js";

function serializeSurgicalGuideExportRow<
	T extends { guideFeeKopecks: bigint | number },
>(row: T) {
	return {
		...row,
		guideFeeKopecks: toSafeKopecksNumber(row.guideFeeKopecks),
	};
}

export interface SendSurgicalGuideToLabDeps {
	readonly cadStorageRootDir?: string | undefined;
}

export async function sendSurgicalGuideToLab(params: {
	readonly organizationId: string;
	readonly doctorId: string | null;
	readonly studyId: string;
	readonly idempotencyKey: string;
	readonly rawInput: SurgicalGuideSendToLabInput;
	readonly runReadTx: TenantTxRunner;
	readonly runWriteTx: TenantTxRunner;
	readonly deps?: SendSurgicalGuideToLabDeps | undefined;
}) {
	const input = surgicalGuideSendToLabSchema.parse(params.rawInput);
	const key = params.idempotencyKey.trim();
	if (!key || key.length < 8) {
		throw new Radiology3dDomainError(
			400,
			"IdempotencyKeyRequired",
			"Требуется заголовок X-Idempotency-Key для отправки шаблона в ЗТЛ.",
		);
	}

	// 1. READ ONLY transaction: check idempotency replay & tenant entity ownership
	const preflight = await params.runReadTx(async (tx) => {
		const [existingExport] = await tx
			.select()
			.from(cbctSurgicalGuideExports)
			.where(
				and(
					eq(cbctSurgicalGuideExports.organizationId, params.organizationId),
					eq(cbctSurgicalGuideExports.idempotencyKey, key),
				),
			)
			.limit(1);
		if (existingExport) {
			return { replay: existingExport } as const;
		}

		const [study] = await tx
			.select({
				id: imagingStudies.id,
				patientId: imagingStudies.patientId,
			})
			.from(imagingStudies)
			.where(
				and(
					eq(imagingStudies.id, params.studyId),
					eq(imagingStudies.organizationId, params.organizationId),
				),
			)
			.limit(1);
		if (!study) {
			throw new Radiology3dDomainError(
				404,
				"ImagingStudyNotFound",
				"КЛКТ-исследование не найдено в текущей клинике.",
			);
		}

		const effectivePatientId = input.patientId ?? study.patientId ?? null;
		if (!effectivePatientId) {
			throw new Radiology3dDomainError(
				400,
				"PatientRequiredForLabOrder",
				"Для отправки хирургического шаблона в ЗТЛ привяжите исследование к карте пациента.",
			);
		}
		const [patientRow] = await tx
			.select({ id: patients.id })
			.from(patients)
			.where(
				and(
					eq(patients.id, effectivePatientId),
					eq(patients.organizationId, params.organizationId),
				),
			)
			.limit(1);
		if (!patientRow) {
			throw new Radiology3dDomainError(
				404,
				"PatientNotFound",
				"Пациент не найден в текущей клинике.",
			);
		}

		let partnerName = "ЗТЛ-партнёр";
		if (input.labPartnerId) {
			const [partner] = await tx
				.select({
					id: dentalLabPartners.id,
					name: dentalLabPartners.name,
				})
				.from(dentalLabPartners)
				.where(
					and(
						eq(dentalLabPartners.id, input.labPartnerId),
						eq(dentalLabPartners.organizationId, params.organizationId),
					),
				)
				.limit(1);
			if (!partner) {
				throw new Radiology3dDomainError(
					404,
					"LabPartnerNotFound",
					"Выбранная зуботехническая лаборатория не найдена.",
				);
			}
			partnerName = partner.name;
		}

		let regMatrix: readonly number[] | undefined = input.registrationMatrix4x4;
		if (input.stlRegistrationId) {
			const [reg] = await tx
				.select({
					id: cbctStlRegistrations.id,
					rigidMatrix4x4: cbctStlRegistrations.rigidMatrix4x4,
				})
				.from(cbctStlRegistrations)
				.where(
					and(
						eq(cbctStlRegistrations.id, input.stlRegistrationId),
						eq(cbctStlRegistrations.organizationId, params.organizationId),
					),
				)
				.limit(1);
			if (!reg) {
				throw new Radiology3dDomainError(
					404,
					"StlRegistrationNotFound",
					"Указанная регистрация STL не найдена.",
				);
			}
			if (!regMatrix) regMatrix = reg.rigidMatrix4x4;
		}

		let planJaw: "maxilla" | "mandible" = "mandible";
		if (input.multiImplantPlanId) {
			const [plan] = await tx
				.select({
					id: cbctMultiImplantPlans.id,
					jaw: cbctMultiImplantPlans.jaw,
				})
				.from(cbctMultiImplantPlans)
				.where(
					and(
						eq(cbctMultiImplantPlans.id, input.multiImplantPlanId),
						eq(cbctMultiImplantPlans.organizationId, params.organizationId),
					),
				)
				.limit(1);
			if (!plan) {
				throw new Radiology3dDomainError(
					404,
					"MultiImplantPlanNotFound",
					"Мультиимплантатный план не найден.",
				);
			}
			planJaw = plan.jaw;
		}

		if (input.implantPassportId) {
			const [passport] = await tx
				.select({ id: patientImplantPassports.id })
				.from(patientImplantPassports)
				.where(
					and(
						eq(patientImplantPassports.id, input.implantPassportId),
						eq(patientImplantPassports.organizationId, params.organizationId),
					),
				)
				.limit(1);
			if (!passport) {
				throw new Radiology3dDomainError(
					404,
					"ImplantPassportNotFound",
					"Паспорт имплантата не найден в текущей клинике.",
				);
			}
		}

		return {
			replay: null,
			patientId: effectivePatientId,
			partnerName,
			regMatrix,
			planJaw,
		} as const;
	});

	if (preflight.replay) {
		return {
			idempotentReplay: true,
			exportRecord: serializeSurgicalGuideExportRow(preflight.replay),
			labOrderId: preflight.replay.labOrderId,
			cadFileAssetId: null,
			manifest: preflight.replay.manifestJson,
		};
	}

	// 2. Build 152-FZ anonymized DENTE-GUIDE-v1 bundle in memory (NO PG TX held!)
	const bundle = buildSurgicalGuideLabBundle({
		studyId: params.studyId,
		sleeveSystem: input.sleeveSystem,
		implants: input.implants,
		registrationMatrixStlToCbct4x4: preflight.regMatrix,
		jaw: preflight.planJaw,
	});
	const scrubbedStl = scrubStlOrPlyHeaderBytes(
		bundle.stlBytes,
		"guide_sleeves_and_axes.stl",
	);
	const manifestBytes = new TextEncoder().encode(
		JSON.stringify(bundle.manifest),
	);
	const bundleSha256 = createHash("sha256")
		.update(scrubbedStl.bytes)
		.update(manifestBytes)
		.digest("hex");

	const toothFdiList = bundle.manifest.toothFdiList;
	const dueDate = input.preferredDueDateIso
		? new Date(input.preferredDueDateIso)
		: null;

	// 3. Short WRITE transaction creating anonymized lab_order (0 patient PII)
	const createdOrder = await params.runWriteTx(async (tx) => {
		const token = randomUUID();
		const shortId = token.replace(/-/g, "").slice(0, 4).toUpperCase();
		const now = new Date();
		const resolvedTz = resolveValidIanaTimeZone(
			await clinicTimeZone(params.organizationId, tx),
			DEFAULT_CLINIC_TIMEZONE,
		);
		const wallNow = getClinicWallClockParts(now, resolvedTz);
		const yy = String(wallNow.year).slice(-2);
		const mm = String(wallNow.month).padStart(2, "0");

		const [order] = await tx
			.insert(labOrders)
			.values({
				organizationId: params.organizationId,
				patientId: preflight.patientId,
				doctorId: params.doctorId,
				labPartnerId: input.labPartnerId ?? null,
				laboratoryName: preflight.partnerName,
				orderNumber: `GUIDE-${yy}${mm}-${shortId}`,
				secureToken: token,
				toothFdi: toothFdiList.join(","),
				material: "surgical_guide_resin",
				status: "sent",
				stage: "modeling",
				dueDate:
					dueDate && !Number.isNaN(dueDate.getTime()) ? dueDate : null,
				clinicalNotes: [
					`Пакет: DENTE-GUIDE-v1; втулки: ${input.sleeveSystem}`,
					`Мин. зазор втулок: ${bundle.minSleeveClearanceMm.toFixed(2)} мм`,
					input.clinicalNotes ? input.clinicalNotes.trim() : "",
				]
					.filter(Boolean)
					.join(" | "),
				priceKopecks: BigInt(input.guideFeeKopecks),
				labCostKopecks: BigInt(input.guideFeeKopecks),
				sentAt: now,
			})
			.returning({ id: labOrders.id, orderNumber: labOrders.orderNumber });

		if (!order) {
			throw new Radiology3dDomainError(
				500,
				"LabOrderCreationFailed",
				"Не удалось создать наряд-заказ для хирургического шаблона.",
			);
		}
		return order;
	});

	// 4. Stream scrubbed STL directly into Lab Exchange CAD vault (0318) outside TX
	const cadUpload = await streamCadUploadToOrder({
		organizationId: params.organizationId,
		orderId: createdOrder.id,
		partnerFilterId: input.labPartnerId ?? null,
		actorKind: "clinic_staff",
		actorId: params.doctorId ?? params.organizationId,
		fileName: "guide_sleeves_and_axes.stl",
		stage: "initial",
		comment: `DENTE-GUIDE-v1 (${toothFdiList.join(",")})`,
		sourceStream: Readable.from([Buffer.from(scrubbedStl.bytes)]),
		...(params.deps?.cadStorageRootDir !== undefined
			? { storageRootDir: params.deps.cadStorageRootDir }
			: {}),
	});

	// 5. Short WRITE transaction persisting cbct_surgical_guide_exports + linking order
	const exportRecord = await params.runWriteTx(async (tx) => {
		const manifestPayload: Record<string, unknown> = {
			...bundle.manifest,
			cadFileAssetId: cadUpload.cadFileAssetId,
			cadStorageKey: cadUpload.cadStorageKey,
			cadSha256: cadUpload.cadSha256,
		};

		const [inserted] = await tx
			.insert(cbctSurgicalGuideExports)
			.values({
				organizationId: params.organizationId,
				imagingStudyId: params.studyId,
				patientId: preflight.patientId,
				multiImplantPlanId: input.multiImplantPlanId ?? null,
				stlRegistrationId: input.stlRegistrationId ?? null,
				labPartnerId: input.labPartnerId ?? null,
				labOrderId: createdOrder.id,
				implantPassportId: input.implantPassportId ?? null,
				toothFdiList: [...toothFdiList],
				bundleFormat: "DENTE-GUIDE-v1",
				sleeveSystem: input.sleeveSystem,
				minSleeveClearanceMm: bundle.minSleeveClearanceMm.toFixed(2),
				manifestJson: manifestPayload,
				bundleSha256,
				scrubbedPiiVerified: true,
				guideFeeKopecks: BigInt(input.guideFeeKopecks),
				idempotencyKey: key,
				status: "sent_to_lab",
				createdByUserId: params.doctorId,
			})
			.returning();

		if (!inserted) {
			throw new Radiology3dDomainError(
				500,
				"SurgicalGuideExportFailed",
				"Не удалось сохранить реестр экспорта хирургического шаблона.",
			);
		}

		await recordAuditEventInDb(
			params.organizationId,
			{
				entityType: "cbct_surgical_guide_export",
				entityId: inserted.id,
				action: "send_to_lab",
				actorUserId: params.doctorId,
				reason: `order=${createdOrder.id};sha256=${cadUpload.cadSha256.slice(0, 12)}`,
			},
			tx,
		);

		return inserted;
	});

	return {
		idempotentReplay: false,
		exportRecord: serializeSurgicalGuideExportRow(exportRecord),
		labOrderId: createdOrder.id,
		labOrderNumber: createdOrder.orderNumber,
		cadFileAssetId: cadUpload.cadFileAssetId,
		cadSha256: cadUpload.cadSha256,
		manifest: bundle.manifest,
	};
}
