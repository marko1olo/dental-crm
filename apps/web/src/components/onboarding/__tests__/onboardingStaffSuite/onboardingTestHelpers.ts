import assert from "node:assert/strict";
import type { ClinicMode } from "@dental/shared";

export type MockFn = {
	(...args: any[]): any;
	calls: any[][];
	mockReturnValue: (val: any) => MockFn;
};

export function createMockFn(impl?: (...args: any[]) => any): MockFn {
	const calls: any[][] = [];
	const fn = ((...args: any[]) => {
		calls.push(args);
		return impl ? impl(...args) : undefined;
	}) as MockFn;
	fn.calls = calls;
	fn.mockReturnValue = (val: any) => createMockFn(() => val);
	return fn;
}

export const vi = {
	fn: (impl?: any) => createMockFn(impl),
	mock: () => {},
};

export function expect(actual: any) {
	return {
		toBe: (expected: any) => assert.strictEqual(actual, expected),
		toBeFalsy: () => assert.ok(!actual, `Expected falsy, but got ${actual}`),
		toBeTruthy: () => assert.ok(Boolean(actual), `Expected truthy, but got ${actual}`),
		toBeNull: () => assert.strictEqual(actual, null),
		not: {
			toBeNull: () => assert.ok(actual !== null && actual !== undefined),
		},
		toHaveBeenCalledWith: (...expectedArgs: any[]) => {
			const calls = actual?.calls || [];
			const match = calls.some((callArgs: any[]) =>
				expectedArgs.every((arg, i) => callArgs[i] === arg),
			);
			assert.ok(
				match,
				`Expected call with ${JSON.stringify(expectedArgs)}, but calls were: ${JSON.stringify(calls)}`,
			);
		},
		toBeGreaterThanOrEqual: (expected: number) => {
			assert.ok(
				actual >= expected,
				`Expected ${actual} >= ${expected}`,
			);
		},
	};
}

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
		updateClinicProfileDraft: vi.fn(),
		saveClinicProfileFromDraft: vi.fn(),
		toggleClinicWorkingDay: vi.fn(),
		newChairName: "",
		setNewChairName: vi.fn(),
		addChair: vi.fn(),
		newChairReadyToCreate: false,
		newStaffName: "",
		setNewStaffName: vi.fn(),
		newStaffRole: "doctor",
		setNewStaffRole: vi.fn(),
		newStaffSpecialty: "therapist",
		setNewStaffSpecialty: vi.fn(),
		addStaffMember: vi.fn(),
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
		updateStaffScheduleDraft: vi.fn(),
		toggleStaffWorkingDay: vi.fn(),
		saveStaffSchedule: vi.fn(),
		chairScheduleDrafts: {},
		chairScheduleSaveStates: {},
		chairScheduleDirtyIds: new Set(),
		chairScheduleSavingId: null,
		updateChairScheduleDraft: vi.fn(),
		toggleChairWorkingDay: vi.fn(),
		saveChairSchedule: vi.fn(),
		...overrides,
	};
}
