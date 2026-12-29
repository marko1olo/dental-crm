import { createHash, randomBytes } from "node:crypto";
import {
	addDaysToDateKey,
	parseGs1ImplantUdi,
	type ScanInstallImplantBody,
	type UpdateImplantCheckpointBody,
} from "@dental/shared";
import {
	addCalendarMonthsInClinicTz,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import type {
	ImplantOsseointegrationCheckpoint,
	PatientImplantPassport,
} from "../../../db/schema.js";
import { ImplantOrthoDomainError } from "../implantOrthoErrors.js";
import type {
	ResolvedImplantUdiFields,
	WarrantyCertificateSpec,
} from "./implantPassport.types.js";

export function resolveImplantUdiFields(
	body: ScanInstallImplantBody,
	now: Date,
): ResolvedImplantUdiFields {
	const parsedUdi = body.rawGs1Datamatrix
		? parseGs1ImplantUdi(body.rawGs1Datamatrix, now)
		: null;

	if (parsedUdi && !parsedUdi.valid) {
		throw new ImplantOrthoDomainError(
			400,
			"InvalidGs1DataMatrix",
			`Некорректный код маркировки GS1 DataMatrix: ${parsedUdi.errors.join("; ")}`,
			{ errors: parsedUdi.errors },
		);
	}
	if (parsedUdi?.isExpired) {
		throw new ImplantOrthoDomainError(
			422,
			"ExpiredImplantLot",
			`Срок годности имплантата истёк (${parsedUdi.expiryDateIso ?? "неизвестно"}).`,
		);
	}

	const resolvedGtin = parsedUdi?.gtin ?? body.gtin ?? null;
	const resolvedLot = parsedUdi?.lotNumber ?? body.lotNumber ?? null;
	const resolvedSerial = parsedUdi?.serialNumber ?? body.serialNumber ?? null;
	const resolvedArticle = parsedUdi?.catalogArticle ?? body.catalogArticle ?? null;
	const resolvedExpiry = parsedUdi?.expiryDateIso ?? body.expiryDate ?? null;

	if (!resolvedGtin || !resolvedLot) {
		throw new ImplantOrthoDomainError(
			400,
			"MissingUdiFields",
			"Необходимо передать штрихкод GS1 UDI DataMatrix либо обязательные поля GTIN и LOT.",
		);
	}

	return {
		parsedUdi,
		resolvedGtin,
		resolvedLot,
		resolvedSerial,
		resolvedArticle,
		resolvedExpiry,
	};
}

export function buildWarrantyCertificateSpec(params: {
	organizationId: string;
	patientId: string;
	toothNumber: number;
	resolvedGtin: string;
	resolvedLot: string;
	resolvedSerial: string | null;
	warrantyMonths: number;
	now: Date;
	timeZone?: string | null | undefined;
}): WarrantyCertificateSpec {
	const tz = resolveClinicTimeZone(params.timeZone);
	const expiresAt = addCalendarMonthsInClinicTz(
		params.now,
		params.warrantyMonths,
		tz,
	);
	const certNum = `IMP-${params.resolvedLot.slice(0, 8)}-${randomBytes(3).toString("hex").toUpperCase()}`;
	const itemsJson = {
		kind: "implant_passport" as const,
		toothNumber: params.toothNumber,
		gtin: params.resolvedGtin,
		lotNumber: params.resolvedLot,
		serialNumber: params.resolvedSerial,
	};
	const integritySha256 = createHash("sha256")
		.update(
			JSON.stringify({
				org: params.organizationId,
				patient: params.patientId,
				certNum,
				itemsJson,
			}),
		)
		.digest("hex");

	return {
		certificateNumber: certNum,
		itemsJson,
		warrantyMonths: params.warrantyMonths,
		serviceLifeMonths: Math.max(params.warrantyMonths, 120),
		issuedAt: params.now,
		expiresAt,
		integritySha256,
	};
}

export function buildDefaultOsseointegrationMilestones(params: {
	organizationId: string;
	passportId: string;
	now: Date;
	expectedLoadingDate: string;
	timeZone: string;
}) {
	const loadingTimestamp = new Date(`${params.expectedLoadingDate}T09:00:00Z`);
	const isqReminderDate = addDaysToDateKey(loadingTimestamp, -14, params.timeZone);
	return {
		isqReminderDate,
		rows: [
			{
				organizationId: params.organizationId,
				passportId: params.passportId,
				milestoneType: "suture_removal" as const,
				dueDate: addDaysToDateKey(params.now, 10, params.timeZone),
				status: "pending" as const,
			},
			{
				organizationId: params.organizationId,
				passportId: params.passportId,
				milestoneType: "control_xray_1m" as const,
				dueDate: addDaysToDateKey(params.now, 30, params.timeZone),
				status: "pending" as const,
			},
			{
				organizationId: params.organizationId,
				passportId: params.passportId,
				milestoneType: "isq_healing_abutment" as const,
				dueDate: isqReminderDate,
				status: "pending" as const,
			},
			{
				organizationId: params.organizationId,
				passportId: params.passportId,
				milestoneType: "prosthetic_handoff" as const,
				dueDate: params.expectedLoadingDate,
				status: "pending" as const,
			},
		],
	};
}

export function computeCheckpointPassportTransition(params: {
	passport: PatientImplantPassport;
	checkpoint: ImplantOsseointegrationCheckpoint;
	body: UpdateImplantCheckpointBody;
	now: Date;
}): {
	nextPassportStatus: PatientImplantPassport["status"];
	nextLoadedAt: Date | null;
	nextSecondaryIsq: string | null;
} {
	const { passport, checkpoint, body, now } = params;
	let nextPassportStatus = passport.status;
	let nextLoadedAt = passport.loadedAt;
	let nextSecondaryIsq = passport.secondaryIsq;

	if (
		body.isqValue !== undefined &&
		body.isqValue !== null &&
		(checkpoint.milestoneType === "isq_healing_abutment" ||
			checkpoint.milestoneType === "prosthetic_handoff")
	) {
		nextSecondaryIsq = body.isqValue.toFixed(1);
	}

	if (
		body.status === "completed" &&
		checkpoint.milestoneType === "isq_healing_abutment" &&
		passport.status === "osseointegrating"
	) {
		nextPassportStatus = "ready_for_loading";
	}

	if (
		body.markPassportLoaded === true ||
		(body.status === "completed" && checkpoint.milestoneType === "prosthetic_handoff")
	) {
		nextPassportStatus = "loaded";
		nextLoadedAt = now;
	}

	return { nextPassportStatus, nextLoadedAt, nextSecondaryIsq };
}

export function buildToothImplantMerge(params: {
	existingSurfaces: unknown;
	existingNotes: string | null | undefined;
	systemName: string | null | undefined;
	resolvedLot: string;
	resolvedSerial: string | null;
}): { mergedSurfaces: string[]; mergedNotes: string } {
	const existingSurfaces = Array.isArray(params.existingSurfaces)
		? params.existingSurfaces.filter((s): s is string => typeof s === "string")
		: [];
	const mergedSurfaces = Array.from(new Set([...existingSurfaces, "implant_site"]));
	const summaryNote = `Имплантат ${params.systemName ?? "UDI"} (LOT: ${params.resolvedLot}${params.resolvedSerial ? `, SN: ${params.resolvedSerial}` : ""})`;
	const mergedNotes = params.existingNotes
		? `${params.existingNotes}; ${summaryNote}`
		: summaryNote;
	return { mergedSurfaces, mergedNotes };
}
