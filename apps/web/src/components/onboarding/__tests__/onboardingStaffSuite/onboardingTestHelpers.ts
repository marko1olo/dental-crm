import { mock } from "node:test";
import type { ClinicMode } from "@dental/shared";

const noopSpy = () => mock.fn<(...args: unknown[]) => unknown>(() => undefined);

export function findElement(tree: any, predicate: (node: any) => boolean): any {
	if (!tree) return null;
	if (predicate(tree)) return tree;
	if (Array.isArray(tree)) {
		for (const child of tree) {
			const found = findElement(child, predicate);
			if (found) return found;
		}
	}
	if (typeof tree.type === "function") {
		try {
			const rendered = tree.type(tree.props);
			const found = findElement(rendered, predicate);
			if (found) return found;
		} catch {
			// ignore non-fiber render errors
		}
	}
	if (tree.props && tree.props.children) {
		return findElement(tree.props.children, predicate);
	}
	return null;
}

export const staffRoleLabels: Record<string, string> = {
	doctor: "Врач",
	administrator: "Администратор",
	assistant: "Ассистент",
	manager: "Управляющий",
};

export const specialtyLabels: Record<string, string> = {
	therapist: "Терапевт",
	surgeon: "Хирург",
	orthopedist: "Ортопед",
	orthodontist: "Ортодонт",
	pediatric: "Детский",
	periodontist: "Пародонтолог",
	hygienist: "Гигиенист",
	universal: "Универсал",
};

export const clinicModeLabels: Record<ClinicMode, { title: string; detail: string }> = {
	solo_doctor: { title: "Соло-врач", detail: "Один кабинет" },
	one_chair: { title: "1 кабинет", detail: "Один поток" },
	small_clinic: { title: "Малая клиника", detail: "2-3 кресла" },
	network_clinic: { title: "Стандарт", detail: "Сеть" },
};

export interface LegacySettingsTestShape {
	readonly [key: string]: unknown;
}

export function createTestSettingsProps(overrides: Record<string, any> = {}) {
	return {
		dashboard: {
			clinicSettings: {
				profile: {
					clinicName: "Клиника Д-ра Иванова",
					phone: "+7 900 123-45-67",
					timezone: "Europe/Moscow",
					mode: "solo_doctor",
					address: "Москва",
					inn: "7701234567",
					updatedAt: new Date().toISOString(),
				},
				chairs: [],
				staff: [],
			},
		},
		staffRoleLabels,
		specialtyLabels,
		clinicProfileDraft: {
			clinicName: "Клиника Д-ра Иванова",
			phone: "+7 900 123-45-67",
			timezone: "Europe/Moscow",
			workingDays: [1, 2, 3, 4, 5],
			workdayStart: "09:00",
			workdayEnd: "18:00",
		},
		updateClinicProfileDraft: noopSpy(),
		saveClinicProfileFromDraft: noopSpy(),
		toggleClinicWorkingDay: noopSpy(),
		newChairName: "",
		setNewChairName: noopSpy(),
		addChair: noopSpy(),
		newChairReadyToCreate: false,
		newStaffName: "",
		setNewStaffName: noopSpy(),
		newStaffRole: "doctor",
		setNewStaffRole: noopSpy(),
		newStaffSpecialty: "therapist",
		setNewStaffSpecialty: noopSpy(),
		addStaffMember: noopSpy(),
		newStaffReadyToCreate: false,
		staffScheduleDrafts: {},
		staffScheduleDraftFromWorkingHours: () => ({
			start: "09:00",
			end: "21:00",
			workingDays: [1, 2, 3, 4, 5],
		}),
		staffScheduleSaveStates: {},
		staffScheduleDirtyIds: new Set(),
		staffScheduleSavingId: null,
		updateStaffScheduleDraft: noopSpy(),
		toggleStaffWorkingDay: noopSpy(),
		saveStaffSchedule: noopSpy(),
		chairScheduleDrafts: {},
		chairScheduleSaveStates: {},
		chairScheduleDirtyIds: new Set(),
		chairScheduleSavingId: null,
		updateChairScheduleDraft: noopSpy(),
		toggleChairWorkingDay: noopSpy(),
		saveChairSchedule: noopSpy(),
		...overrides,
	};
}
