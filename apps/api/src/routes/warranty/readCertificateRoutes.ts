import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { and, desc, eq, or, sql } from "drizzle-orm";
import { definePublicRoute, defineTenantQuery, type TenantQueryContext } from "../../core/routeFactories.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { resolveWarrantyCertificateTenant } from "../../security/publicTokenResolver.js";
import {
	clinics,
	labItems,
	labOrders,
	organizations,
	patientImplantInstallations,
	warrantyCertificates,
} from "../../db/schema.js";
import { formatShortEntityCode, isValidUuid, LAB_WORK_TYPE_LABELS_RU, resolveValidIanaTimeZone } from "@dental/shared";
import {
	addCalendarMonthsInClinicTz,
	DEFAULT_CLINIC_TIMEZONE,
	getClinicWallClockParts,
} from "@dental/shared/time/clinicTime";
import { clinicTimeZone } from "../../services/reports/managerReports/timezone.js";

const LAB_WORK_TYPE_LABEL_MAP = new Map<string, string>(
	Object.entries(LAB_WORK_TYPE_LABELS_RU),
);

function resolveLabWorkTypeLabel(rawType: string): string {
	return LAB_WORK_TYPE_LABEL_MAP.get(rawType) ?? rawType;
}

interface PublicCertificateResolution {
	organizationId: string;
	certificateNumber: string;
	status: string;
	warrantyMonths: number;
	serviceLifeMonths: number;
	issuedAt: Date;
	expiresAt: Date;
	nextRecallDate: Date | null;
	itemsJson: unknown;
	integritySha256: string;
	notes: string | null;
}

async function resolvePublicCertificate(certNum: string): Promise<PublicCertificateResolution | null> {
	const resolved = await resolveWarrantyCertificateTenant(certNum);
	if (!resolved) return null;

	return withTenantReadCtx(resolved.organizationId, async (tx) => {
		// 1. Поиск в реестре оформленных гарантийных сертификатов
		const [existingCert] = await tx
			.select()
			.from(warrantyCertificates)
			.where(
				and(
					eq(warrantyCertificates.certificateNumber, certNum),
					eq(warrantyCertificates.organizationId, resolved.organizationId),
				),
			)
			.limit(1);

		if (existingCert) {
			return existingCert;
		}

		// 2. Сквозной фоллбек по паспортам имплантатов (patientImplantInstallations) — строго read-only!
		const isUuid = isValidUuid(certNum);
		const [inst] = await tx
			.select()
			.from(patientImplantInstallations)
			.where(
				and(
					eq(patientImplantInstallations.organizationId, resolved.organizationId),
					or(
						isUuid ? eq(patientImplantInstallations.id, certNum) : sql`false`,
						sql`('IMP-PASSPORT-' || ${patientImplantInstallations.toothNumberFdi} || '-' || upper(substring(${patientImplantInstallations.id}::text, 1, 8))) = ${certNum}`,
						eq(patientImplantInstallations.serialNumber, certNum),
						eq(patientImplantInstallations.lotNumber, certNum),
					),
				),
			)
			.limit(1);

		if (inst) {
			const canonicalPassportId = `IMP-PASSPORT-${inst.toothNumberFdi}-${inst.id.slice(0, 8).toUpperCase()}`;
			const instTz = resolveValidIanaTimeZone(
				await clinicTimeZone(inst.organizationId, tx),
				DEFAULT_CLINIC_TIMEZONE,
			);
			const expDate = addCalendarMonthsInClinicTz(inst.installedAt, 120, instTz);
			const recallDate = addCalendarMonthsInClinicTz(inst.installedAt, 6, instTz);
			const integritySha256 = createHash("sha256")
				.update(
					JSON.stringify({
						orgId: inst.organizationId,
						patientId: inst.patientId,
						canonicalPassportId,
						brand: inst.implantBrand,
						lot: inst.lotNumber,
						sn: inst.serialNumber,
						installedAt: inst.installedAt,
					}),
				)
				.digest("hex");

			const implantItemsPayload = [
				{
					toothNumber: String(inst.toothNumberFdi),
					clinicalWorkTitle: `Дентальный имплантат ${inst.implantBrand} Ø${inst.implantDiameterMm}×${inst.implantLengthMm} мм`,
					materialName: "Медицинский титан Grade 4 / Ti-Zr сплав",
					manufacturer: inst.implantBrand,
					vitaShade: "—",
					lotNumber: inst.lotNumber || null,
					serviceCode804n: "A16.07.054",
				},
			];

			return {
				organizationId: inst.organizationId,
				certificateNumber: canonicalPassportId,
				status: "active",
				warrantyMonths: 120,
				serviceLifeMonths: 240,
				issuedAt: inst.installedAt,
				expiresAt: expDate,
				nextRecallDate: recallDate,
				itemsJson: implantItemsPayload,
				integritySha256,
				notes: `Гарантийный паспорт имплантата ${canonicalPassportId} (${inst.implantBrand} #${inst.toothNumberFdi}).`,
			};
		}

		// 3. Сквозной фоллбек по ортопедическим нарядам ЗТЛ (labOrders) — строго read-only!
		const [order] = await tx
			.select()
			.from(labOrders)
			.where(
				and(
					eq(labOrders.organizationId, resolved.organizationId),
					or(
						isUuid ? eq(labOrders.id, certNum) : sql`false`,
						eq(labOrders.orderNumber, certNum),
						sql`('WP-' || upper(substring(replace(${labOrders.organizationId}::text, '-', ''), 1, 6)) || '-' || ${labOrders.orderNumber}) = ${certNum}`,
					),
				),
			)
			.limit(1);

		if (order && order.patientId) {
			const items = await tx
				.select()
				.from(labItems)
				.where(and(eq(labItems.labOrderId, order.id), eq(labItems.organizationId, order.organizationId)));

			const now = new Date();
			const resolvedTz = resolveValidIanaTimeZone(
				await clinicTimeZone(order.organizationId, tx),
				DEFAULT_CLINIC_TIMEZONE,
			);
			const baseDate = order.completedAt ?? order.createdAt;
			const baseYear = getClinicWallClockParts(
				baseDate ? new Date(baseDate) : now,
				resolvedTz,
			).year;
			const formattedOrderNum = order.orderNumber && (order.orderNumber.startsWith("ЛАБ-") || order.orderNumber.startsWith("ЗТЛ-") || order.orderNumber.startsWith("ЛО-"))
				? order.orderNumber
				: (order.orderNumber ? `ЛО-${baseYear}-${order.orderNumber}` : `ЗТЛ-${baseYear}-${formatShortEntityCode(order.id, 6)}`);
			const orgShortHash = order.organizationId.replace(/-/g, "").slice(0, 6).toUpperCase();
			const certificateNumber = certNum.startsWith("WP-") ? certNum : `WP-${orgShortHash}-${formattedOrderNum}`;
			const batchCode: string | null = null;

			const restorationType = items[0]?.restorationType
				? resolveLabWorkTypeLabel(items[0].restorationType)
				: "Анатомическая коронка / мостовидный протез";
			const frameworkMaterial = order.material?.trim() || null;
			const shade = order.colorVita?.trim() || null;

			const itemsPayload = items.length > 0
				? items.map((it) => {
						const toothVal = it.toothFdi ? String(it.toothFdi) : (order.toothFdi || "—");
						const matVal = it.material?.trim() || frameworkMaterial;
						const shadeVal = it.shadeFinal?.trim() || shade;
						const workType = it.restorationType
							? resolveLabWorkTypeLabel(it.restorationType)
							: restorationType;
						return {
							toothNumber: toothVal,
							clinicalWorkTitle: workType,
							materialName: matVal,
							manufacturer: order.laboratoryName || null,
							vitaShade: shadeVal,
							lotNumber: batchCode,
							labOrderNumber: formattedOrderNum,
						};
					})
				: [
						{
							toothNumber: order.toothFdi || "—",
							clinicalWorkTitle: restorationType,
							materialName: frameworkMaterial,
							manufacturer: order.laboratoryName || null,
							vitaShade: shade,
							lotNumber: batchCode,
							labOrderNumber: formattedOrderNum,
						},
					];

			const expDate = addCalendarMonthsInClinicTz(now, 24, resolvedTz);
			const recallDate = addCalendarMonthsInClinicTz(now, 6, resolvedTz);

			const integritySha256 = createHash("sha256")
				.update(
					JSON.stringify({
						orgId: order.organizationId,
						patientId: order.patientId,
						certificateNumber,
						items: itemsPayload,
						batchCode,
					}),
				)
				.digest("hex");

			return {
				organizationId: order.organizationId,
				certificateNumber,
				status: "active",
				warrantyMonths: 24,
				serviceLifeMonths: 60,
				issuedAt: order.installedAt || order.completedAt || now,
				expiresAt: expDate,
				nextRecallDate: recallDate,
				itemsJson: itemsPayload,
				integritySha256,
				notes: `Гарантийный паспорт ортопедической конструкции ${certificateNumber}. Наряд ЗТЛ: ${formattedOrderNum}.`,
			};
		}

		return null;
	});
}

async function fetchPublicClinicInfo(organizationId: string) {
	return withTenantReadCtx(organizationId, async (tx) => {
		const [clinicOrg] = await tx
			.select({
				name: organizations.name,
				legalAddress: organizations.legalAddress,
				medicalLicenseNumber: organizations.medicalLicenseNumber,
				email: organizations.email,
				website: organizations.website,
			})
			.from(organizations)
			.where(eq(organizations.id, organizationId))
			.limit(1);
		const [clinicRow] = await tx
			.select({
				phone: clinics.phone,
			})
			.from(clinics)
			.where(eq(clinics.organizationId, organizationId))
			.limit(1);
		const resolvedClinicTimezone = resolveValidIanaTimeZone(
			await clinicTimeZone(organizationId, tx),
			DEFAULT_CLINIC_TIMEZONE,
		);
		return { clinicOrg, clinicRow, clinicTimezone: resolvedClinicTimezone };
	});
}

export function registerReadCertificateRoutes(app: FastifyInstance) {
	const handleGetPatientCertificates = async ({
		organizationId,
		req,
		reply,
		tx,
	}: TenantQueryContext) => {
		const rawParams = req.params;
		const rawPatientId =
			typeof rawParams === "object" && rawParams !== null && "patientId" in rawParams && typeof rawParams.patientId === "string"
				? rawParams.patientId
				: "";
		const patientId = rawPatientId.trim();
		if (!patientId || !isValidUuid(patientId)) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Идентификатор пациента должен быть валидным UUID",
			});
		}

		const list = await tx
			.select()
			.from(warrantyCertificates)
			.where(
				and(
					eq(warrantyCertificates.organizationId, organizationId),
					eq(warrantyCertificates.patientId, patientId),
				),
			)
			.orderBy(desc(warrantyCertificates.issuedAt));

		return reply.send({
			success: true,
			certificates: list,
		});
	};

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/warranty/certificates/:patientId",
		permission: "clinical.read",
		authOptions: { requireStaffToken: true, allowClinicTokenWithoutStaff: false },
		handler: async (ctx) => handleGetPatientCertificates(ctx),
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/warranty/patient/:patientId",
		permission: "clinical.read",
		authOptions: { requireStaffToken: true, allowClinicTokenWithoutStaff: false },
		handler: async (ctx) => handleGetPatientCertificates(ctx),
	});

	definePublicRoute(app, {
		method: "GET",
		path: "/api/public/warranty/check",
		handler: async ({ request, reply }) => {
			const rawQuery = request.query;
			const queryObj = typeof rawQuery === "object" && rawQuery !== null ? rawQuery : {};
			const rawCertNumber = "certNumber" in queryObj && typeof queryObj.certNumber === "string" ? queryObj.certNumber : undefined;
			const rawCert = "cert" in queryObj && typeof queryObj.cert === "string" ? queryObj.cert : undefined;
			const certNum = (rawCertNumber || rawCert || "").trim();
			if (!certNum) {
				return reply.code(400).send({
					error: "MissingCertificateNumber",
					message: "Укажите номер гарантийного сертификата",
				});
			}
			// F41 (R21): публичный вход ограничен тем же пределом, что и запись (64) —
			// гигантские строки не доходят до запросов к БД.
			if (certNum.length > 64) {
				return reply.code(400).send({
					error: "InvalidCertificateNumber",
					message: "Номер гарантийного сертификата слишком длинный.",
				});
			}

			const cert = await resolvePublicCertificate(certNum);

			if (!cert) {
				return reply.code(404).send({
					error: "CertificateNotFound",
					message: `Гарантийный паспорт ${certNum} не найден в реестре клиники.`,
				});
			}

			const { clinicOrg, clinicRow, clinicTimezone } = await fetchPublicClinicInfo(cert.organizationId);

			return reply.code(200).send({
				success: true,
				certificate: {
					certificateNumber: cert.certificateNumber,
					status: cert.status,
					clinicName: clinicOrg?.name?.trim() || "",
					clinicLegalName: clinicOrg?.name?.trim() || "",
					clinicPhone: clinicRow?.phone || "",
					clinicAddress: clinicOrg?.legalAddress || "",
					clinicWebsite: clinicOrg?.website || "",
					clinicLicenseNumber: clinicOrg?.medicalLicenseNumber || "",
					clinicTimezone,
					warrantyMonths: cert.warrantyMonths,
					serviceLifeMonths: cert.serviceLifeMonths,
					issuedAt: cert.issuedAt,
					expiresAt: cert.expiresAt,
					nextRecallDate: cert.nextRecallDate,
					items: cert.itemsJson,
					integritySha256: cert.integritySha256,
					notes: cert.notes,
				},
			});
		},
	});

	definePublicRoute(app, {
		method: "GET",
		path: "/api/public/warranty/:certificateNumber",
		handler: async ({ request, reply }) => {
			const rawParams = request.params;
			const rawCertNumber =
				typeof rawParams === "object" && rawParams !== null && "certificateNumber" in rawParams && typeof rawParams.certificateNumber === "string"
					? rawParams.certificateNumber
					: undefined;
			const certNum = rawCertNumber?.trim();
			if (!certNum) {
				return reply.code(400).send({
					error: "MissingCertificateNumber",
					message: "Укажите номер гарантийного сертификата",
				});
			}
			// F41 (R21): публичный вход ограничен тем же пределом, что и запись (64) —
			// гигантские строки не доходят до запросов к БД.
			if (certNum.length > 64) {
				return reply.code(400).send({
					error: "InvalidCertificateNumber",
					message: "Номер гарантийного сертификата слишком длинный.",
				});
			}

			const cert = await resolvePublicCertificate(certNum);

			if (!cert) {
				return reply.code(404).send({
					error: "CertificateNotFound",
					message: `Гарантийный паспорт ${certNum} не найден в реестре клиники. Проверьте правильность введенного номера или отсканируйте актуальный QR-код.`,
				});
			}

			const { clinicOrg, clinicRow, clinicTimezone } = await fetchPublicClinicInfo(cert.organizationId);

			return reply.code(200).send({
				success: true,
				certificate: {
					certificateNumber: cert.certificateNumber,
					status: cert.status,
					clinicName: clinicOrg?.name?.trim() || "",
					clinicLegalName: clinicOrg?.name?.trim() || "",
					clinicPhone: clinicRow?.phone || "",
					clinicAddress: clinicOrg?.legalAddress || "",
					clinicWebsite: clinicOrg?.website || "",
					clinicLicenseNumber: clinicOrg?.medicalLicenseNumber || "",
					clinicTimezone,
					warrantyMonths: cert.warrantyMonths,
					serviceLifeMonths: cert.serviceLifeMonths,
					issuedAt: cert.issuedAt,
					expiresAt: cert.expiresAt,
					nextRecallDate: cert.nextRecallDate,
					items: cert.itemsJson,
					integritySha256: cert.integritySha256,
					notes: cert.notes,
				},
			});
		},
	});
}
