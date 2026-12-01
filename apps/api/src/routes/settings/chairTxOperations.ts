import type { CreateChairInput, UpdateChairWorkingHoursInput } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import type { UpdateChairProfileInput } from "../../db/settings/types.js";

function buildEquipmentSummary(
	hasXraySensor: boolean,
	hasMicroscope: boolean,
	hasSurgeryKit: boolean,
	notes: string | null | undefined,
): string | null {
	const parts: string[] = [];
	if (hasXraySensor) parts.push("рентген");
	if (hasMicroscope) parts.push("микроскоп");
	if (hasSurgeryKit) parts.push("хирургия");
	if (notes) parts.push(notes);
	return parts.length > 0 ? parts.join(", ") : null;
}

/**
 * Создаёт кресло клиники строго внутри переданной транзакции `tx`
 * без повторного захвата соединения из пула PG18.
 */
export async function createChairWithTx(
	tx: TenantDb,
	organizationId: string,
	input: CreateChairInput,
): Promise<string> {
	let clinic = input.clinicId
		? (
				await tx
					.select()
					.from(schema.clinics)
					.where(
						and(
							eq(schema.clinics.id, input.clinicId),
							eq(schema.clinics.organizationId, organizationId),
						),
					)
					.limit(1)
			)[0]
		: undefined;

	if (!clinic) {
		const [firstClinic] = await tx
			.select()
			.from(schema.clinics)
			.where(eq(schema.clinics.organizationId, organizationId))
			.limit(1);
		clinic = firstClinic;
	}

	if (!clinic) {
		const [org] = await tx
			.select({ name: schema.organizations.name })
			.from(schema.organizations)
			.where(eq(schema.organizations.id, organizationId))
			.limit(1);
		const [createdClinic] = await tx
			.insert(schema.clinics)
			.values({
				organizationId,
				name: org?.name || "Основное отделение",
			})
			.returning();
		clinic = createdClinic;
	}

	if (!clinic) {
		throw new Error("Не удалось инициализировать отделение клиники для добавления кресла.");
	}

	const [createdChair] = await tx
		.insert(schema.chairs)
		.values({
			organizationId,
			clinicId: clinic.id,
			name: input.name,
			room: input.room ?? null,
			color: input.color ?? null,
			defaultDoctorId: input.defaultDoctorId ?? null,
			specializations: input.specialization ?? null,
			equipment: buildEquipmentSummary(
				Boolean(input.hasXraySensor),
				Boolean(input.hasMicroscope),
				Boolean(input.hasSurgeryKit),
				input.notes,
			),
			isActive: true,
			workingHours: input.workingHours ?? null,
		})
		.returning({ id: schema.chairs.id });

	if (!createdChair) {
		throw new Error("Не удалось создать кресло в базе данных.");
	}
	return createdChair.id;
}

/**
 * Обновляет график работы кресла внутри переданной транзакции `tx`.
 */
export async function updateChairWorkingHoursWithTx(
	tx: TenantDb,
	organizationId: string,
	chairId: string,
	input: UpdateChairWorkingHoursInput | UpdateChairWorkingHoursInput["workingHours"],
): Promise<void> {
	const workingHours = Array.isArray(input) ? input : input.workingHours;
	await tx
		.update(schema.chairs)
		.set({ workingHours })
		.where(
			and(
				eq(schema.chairs.id, chairId),
				eq(schema.chairs.organizationId, organizationId),
			),
		);
}

/**
 * Обновляет профиль и оснащение кресла внутри переданной транзакции `tx`.
 */
export async function updateChairProfileWithTx(
	tx: TenantDb,
	organizationId: string,
	chairId: string,
	input: UpdateChairProfileInput,
): Promise<void> {
	const updateData: {
		clinicId?: string;
		name?: string;
		isActive?: boolean;
		specializations?: string | null;
		room?: string | null;
		color?: string | null;
		defaultDoctorId?: string | null;
		equipment?: string | null;
	} = {};

	if (input.clinicId) updateData.clinicId = input.clinicId;
	if (input.name !== undefined) updateData.name = input.name;
	if (input.active !== undefined) updateData.isActive = input.active;
	if (input.specialization !== undefined) updateData.specializations = input.specialization ?? null;
	if (input.room !== undefined) updateData.room = input.room ?? null;
	if (input.color !== undefined) updateData.color = input.color ?? null;
	if (input.defaultDoctorId !== undefined) updateData.defaultDoctorId = input.defaultDoctorId ?? null;

	const hasEquipmentField =
		input.hasXraySensor !== undefined ||
		input.hasMicroscope !== undefined ||
		input.hasSurgeryKit !== undefined ||
		input.notes !== undefined;

	if (hasEquipmentField) {
		const [existing] = await tx
			.select()
			.from(schema.chairs)
			.where(
				and(
					eq(schema.chairs.id, chairId),
					eq(schema.chairs.organizationId, organizationId),
				),
			)
			.limit(1);

		const eqStr = (existing?.equipment || "").toLowerCase();
		const currentHasXray = eqStr.includes("рентген") || eqStr.includes("xray");
		const currentHasMicroscope = eqStr.includes("микроскоп") || eqStr.includes("microscope");
		const currentHasSurgery = eqStr.includes("хирург") || eqStr.includes("surgery");

		const hasXray = input.hasXraySensor !== undefined ? input.hasXraySensor : currentHasXray;
		const hasMicroscope = input.hasMicroscope !== undefined ? input.hasMicroscope : currentHasMicroscope;
		const hasSurgery = input.hasSurgeryKit !== undefined ? input.hasSurgeryKit : currentHasSurgery;
		const notes = input.notes !== undefined ? input.notes : null;

		updateData.equipment = buildEquipmentSummary(hasXray, hasMicroscope, hasSurgery, notes);
	}

	if (Object.keys(updateData).length === 0) return;

	await tx
		.update(schema.chairs)
		.set(updateData)
		.where(
			and(
				eq(schema.chairs.id, chairId),
				eq(schema.chairs.organizationId, organizationId),
			),
		);
}

/**
 * Мягко отключает кресло внутри переданной транзакции `tx`.
 */
export async function deactivateChairWithTx(
	tx: TenantDb,
	organizationId: string,
	chairId: string,
): Promise<void> {
	await tx
		.update(schema.chairs)
		.set({ isActive: false })
		.where(
			and(
				eq(schema.chairs.id, chairId),
				eq(schema.chairs.organizationId, organizationId),
			),
		);
}
