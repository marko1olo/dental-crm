import type {
	PublicImplantPassportDto,
	UpdateImplantCheckpointBody,
} from "@dental/shared";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import {
	type ImplantManufacturerClaimPayload,
	type ImplantOsseointegrationCheckpoint,
	implantOsseointegrationCheckpoints,
	organizations,
	type PatientImplantPassport,
	patientImplantPassports,
} from "../../../db/schema.js";
import { clinicTimeZone } from "../../reports/managerReports/timezone.js";
import { ImplantOrthoDomainError } from "../implantOrthoErrors.js";
import {
	serializeCheckpoint,
	serializePassport,
	serializePublicImplantPassport,
} from "./implantPassportSerializer.pure.js";

export async function findPatientPassportsWithCheckpointsInTx(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
) {
	const passports = await tx
		.select()
		.from(patientImplantPassports)
		.where(
			and(
				eq(patientImplantPassports.organizationId, organizationId),
				eq(patientImplantPassports.patientId, patientId),
			),
		)
		.orderBy(desc(patientImplantPassports.installedAt));

	if (passports.length === 0) {
		return [];
	}

	const passportIds = passports.map((p) => p.id);
	const checkpoints = await tx
		.select()
		.from(implantOsseointegrationCheckpoints)
		.where(
			and(
				eq(implantOsseointegrationCheckpoints.organizationId, organizationId),
				inArray(implantOsseointegrationCheckpoints.passportId, passportIds),
			),
		)
		.orderBy(asc(implantOsseointegrationCheckpoints.dueDate));

	const checkpointsByPassport = new Map<
		string,
		ReturnType<typeof serializeCheckpoint>[]
	>();
	for (const cp of checkpoints) {
		const list = checkpointsByPassport.get(cp.passportId) ?? [];
		list.push(serializeCheckpoint(cp));
		checkpointsByPassport.set(cp.passportId, list);
	}

	return passports.map((p) => ({
		...serializePassport(p),
		checkpoints: checkpointsByPassport.get(p.id) ?? [],
	}));
}

export async function lockCheckpointAndPassportInTx(
	tx: TenantDb,
	organizationId: string,
	checkpointId: string,
): Promise<{
	checkpoint: ImplantOsseointegrationCheckpoint;
	passport: PatientImplantPassport;
}> {
	const [checkpoint] = await tx
		.select()
		.from(implantOsseointegrationCheckpoints)
		.where(
			and(
				eq(implantOsseointegrationCheckpoints.organizationId, organizationId),
				eq(implantOsseointegrationCheckpoints.id, checkpointId),
			),
		)
		.orderBy(asc(implantOsseointegrationCheckpoints.id))
		.for("update")
		.limit(1);

	if (!checkpoint) {
		throw new ImplantOrthoDomainError(
			404,
			"CheckpointNotFound",
			"Веха остеоинтеграции не найдена.",
		);
	}

	const [passport] = await tx
		.select()
		.from(patientImplantPassports)
		.where(
			and(
				eq(patientImplantPassports.organizationId, organizationId),
				eq(patientImplantPassports.id, checkpoint.passportId),
			),
		)
		.orderBy(asc(patientImplantPassports.id))
		.for("update")
		.limit(1);

	if (!passport) {
		throw new ImplantOrthoDomainError(
			404,
			"PassportNotFound",
			"Паспорт имплантата не найден.",
		);
	}

	return { checkpoint, passport };
}

export async function persistCheckpointAndPassportUpdateInTx(
	tx: TenantDb,
	params: {
		checkpoint: ImplantOsseointegrationCheckpoint;
		passportId: string;
		actorUserId: string | null;
		body: UpdateImplantCheckpointBody;
		nextPassportStatus: PatientImplantPassport["status"];
		nextLoadedAt: Date | null;
		nextSecondaryIsq: string | null;
		now: Date;
	},
): Promise<{
	updatedCheckpoint: ImplantOsseointegrationCheckpoint;
	updatedPassport: PatientImplantPassport;
}> {
	const { checkpoint, body, actorUserId, now } = params;
	const [updatedCheckpoint] = await tx
		.update(implantOsseointegrationCheckpoints)
		.set({
			status: body.status,
			completedAt: body.status === "completed" ? now : null,
			isqValue:
				body.isqValue !== undefined
					? body.isqValue !== null
						? body.isqValue.toFixed(1)
						: null
					: checkpoint.isqValue,
			torqueNcm:
				body.torqueNcm !== undefined
					? body.torqueNcm !== null
						? body.torqueNcm.toFixed(1)
						: null
					: checkpoint.torqueNcm,
			clinicalNotes:
				body.clinicalNotes !== undefined
					? body.clinicalNotes
					: checkpoint.clinicalNotes,
			completedByUserId: body.status === "completed" ? actorUserId : null,
			updatedAt: now,
		})
		.where(eq(implantOsseointegrationCheckpoints.id, checkpoint.id))
		.returning();

	const [updatedPassport] = await tx
		.update(patientImplantPassports)
		.set({
			status: params.nextPassportStatus,
			loadedAt: params.nextLoadedAt,
			secondaryIsq: params.nextSecondaryIsq,
			updatedAt: now,
		})
		.where(eq(patientImplantPassports.id, params.passportId))
		.returning();

	if (!updatedCheckpoint || !updatedPassport) {
		throw new ImplantOrthoDomainError(
			500,
			"CheckpointUpdateFailed",
			"Не удалось обновить веху остеоинтеграции.",
		);
	}

	return { updatedCheckpoint, updatedPassport };
}

export async function lockPassportForClaimInTx(
	tx: TenantDb,
	organizationId: string,
	passportId: string,
): Promise<PatientImplantPassport> {
	const [passport] = await tx
		.select()
		.from(patientImplantPassports)
		.where(
			and(
				eq(patientImplantPassports.organizationId, organizationId),
				eq(patientImplantPassports.id, passportId),
			),
		)
		.orderBy(asc(patientImplantPassports.id))
		.for("update")
		.limit(1);

	if (!passport) {
		throw new ImplantOrthoDomainError(
			404,
			"PassportNotFound",
			"Паспорт имплантата не найден.",
		);
	}
	return passport;
}

export async function persistManufacturerClaimInTx(
	tx: TenantDb,
	params: {
		passport: PatientImplantPassport;
		explantationReason: string;
		claimPayload: ImplantManufacturerClaimPayload;
		now: Date;
	},
): Promise<PatientImplantPassport> {
	const [updatedPassport] = await tx
		.update(patientImplantPassports)
		.set({
			status: "explanted",
			explantedAt: params.passport.explantedAt ?? params.now,
			explantationReason: params.explantationReason,
			manufacturerClaimJson: params.claimPayload,
			updatedAt: params.now,
		})
		.where(eq(patientImplantPassports.id, params.passport.id))
		.returning();

	if (!updatedPassport) {
		throw new ImplantOrthoDomainError(
			500,
			"ManufacturerClaimFailed",
			"Не удалось сформировать пакет рекламации производителю.",
		);
	}
	return updatedPassport;
}

export async function loadPublicPassportBundleInTx(
	tx: TenantDb,
	orgId: string,
	passportId: string,
	tokenHash: string,
): Promise<PublicImplantPassportDto | null> {
	const [passport] = await tx
		.select({
			id: patientImplantPassports.id,
			toothNumber: patientImplantPassports.toothNumber,
			gtin: patientImplantPassports.gtin,
			lotNumber: patientImplantPassports.lotNumber,
			serialNumber: patientImplantPassports.serialNumber,
			catalogArticle: patientImplantPassports.catalogArticle,
			expiryDate: patientImplantPassports.expiryDate,
			manufacturerName: patientImplantPassports.manufacturerName,
			systemName: patientImplantPassports.systemName,
			diameterMm: patientImplantPassports.diameterMm,
			lengthMm: patientImplantPassports.lengthMm,
			installedAt: patientImplantPassports.installedAt,
			expectedLoadingDate: patientImplantPassports.expectedLoadingDate,
			loadedAt: patientImplantPassports.loadedAt,
			explantedAt: patientImplantPassports.explantedAt,
			status: patientImplantPassports.status,
		})
		.from(patientImplantPassports)
		.where(
			and(
				eq(patientImplantPassports.organizationId, orgId),
				eq(patientImplantPassports.id, passportId),
				eq(patientImplantPassports.passportPublicTokenHash, tokenHash),
			),
		)
		.limit(1);

	if (!passport) {
		return null;
	}

	const [orgRow] = await tx
		.select({ name: organizations.name })
		.from(organizations)
		.where(eq(organizations.id, orgId))
		.limit(1);

	const resolvedClinicTimezone = await clinicTimeZone(orgId, tx);

	const checkpoints = await tx
		.select({
			milestoneType: implantOsseointegrationCheckpoints.milestoneType,
			dueDate: implantOsseointegrationCheckpoints.dueDate,
			completedAt: implantOsseointegrationCheckpoints.completedAt,
			status: implantOsseointegrationCheckpoints.status,
		})
		.from(implantOsseointegrationCheckpoints)
		.where(
			and(
				eq(implantOsseointegrationCheckpoints.organizationId, orgId),
				eq(implantOsseointegrationCheckpoints.passportId, passport.id),
			),
		)
		.orderBy(asc(implantOsseointegrationCheckpoints.dueDate));

	return {
		...serializePublicImplantPassport({
			passport,
			clinicDisplayName: orgRow?.name?.trim() ?? "",
			checkpoints,
		}),
		clinicTimezone: resolvedClinicTimezone ?? undefined,
	};
}
