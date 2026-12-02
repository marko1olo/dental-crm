import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ImportIntakeResponse, ImportPreview } from "@dental/shared";
import { useAppStore } from "../../store/appStore";
import { buildAppLogicCompatibilityBag } from "../appLogic/appLogicModules/compatibility/appLogicCompatibilityBag";
import {
	runImportCommitWorkflow,
	runImportPreviewWorkflow,
	type ImportStoreAccess,
} from "../appLogic/appLogicModules/importWorkflowHelpers";

function createTestStoreAccess(overrides: Partial<ImportStoreAccess> = {}): {
	getStore: () => ImportStoreAccess;
	state: {
		importText: string;
		importPreview: ImportPreview | null;
		importIntake: ImportIntakeResponse | null;
		importCommit: unknown;
		isImportLoading: boolean;
		isImportCommitting: boolean;
		loadingHistory: boolean[];
	};
} {
	const state = {
		importText: overrides.importText ?? "Пациент;Телефон\nИван;+79990001122",
		importPreview: overrides.importPreview ?? null,
		importIntake: null as ImportIntakeResponse | null,
		importCommit: null as unknown,
		isImportLoading: false,
		isImportCommitting: false,
		loadingHistory: [] as boolean[],
	};
	const access: ImportStoreAccess = {
		get importText() {
			return state.importText;
		},
		importSourceKind: overrides.importSourceKind ?? "custom_csv",
		get importPreview() {
			return state.importPreview;
		},
		setIsImportLoading(loading) {
			state.isImportLoading = loading;
			state.loadingHistory.push(loading);
		},
		setIsImportCommitting(committing) {
			state.isImportCommitting = committing;
		},
		setImportIntake(intake) {
			state.importIntake = intake;
		},
		setImportPreview(preview) {
			state.importPreview = preview;
		},
		setImportCommit(commit) {
			state.importCommit = commit;
		},
	};
	return { getStore: () => access, state };
}

describe("предпросмотр импорта: раскладка ответа intake", () => {
	it("preview из ответа intake доезжает до setImportPreview в store и не теряется", async () => {
		const preview = {
			totalRows: 12,
			readyRows: 9,
			warningRows: 2,
			blockedRows: 1,
			rows: [],
		} as unknown as ImportPreview;

		const { getStore, state } = createTestStoreAccess();
		await runImportPreviewWorkflow({
			getStore,
			migrationQueries: {
				previewImport: async () =>
					new Response(JSON.stringify({ data: { preview } }), {
						status: 200,
						headers: { "content-type": "application/json" },
					}),
			},
			setError: () => {},
		});

		assert.notEqual(
			state.importPreview,
			null,
			"importPreview осталась null: экран предпросмотра недостижим, кнопка коммита не отрисуется",
		);
		assert.deepEqual(state.importPreview, preview);
		assert.deepEqual(state.importIntake, { preview });
		assert.deepEqual(state.loadingHistory, [true, false]);

		// Проверяем живой Zustand-стор
		const store = useAppStore.getState();
		store.setImportPreview(preview);
		assert.deepEqual(useAppStore.getState().importPreview, preview);
		store.setImportPreview(null);
	});

	it("intake без preview гасит экран, а HTTP 500 фиксирует ошибку без записи превью", async () => {
		const { getStore, state } = createTestStoreAccess({
			importPreview: { totalRows: 1 } as unknown as ImportPreview,
		});
		await runImportPreviewWorkflow({
			getStore,
			migrationQueries: {
				previewImport: async () =>
					new Response(JSON.stringify({ data: {} }), {
						status: 200,
						headers: { "content-type": "application/json" },
					}),
			},
			setError: () => {},
		});
		assert.equal(state.importPreview, null);

		const errors: Array<string | null> = [];
		await runImportPreviewWorkflow({
			getStore,
			migrationQueries: {
				previewImport: async () => new Response("fail", { status: 500 }),
			},
			setError: (msg) => errors.push(msg),
		});
		assert.equal(errors.some((e) => e?.includes("500")), true);
	});
});

describe("предпросмотр импорта: обёртка не затирается спредом", () => {
	it("buildAppLogicCompatibilityBag сохраняет previewImport и commitImport из migrationQueries", () => {
		const previewSentinel = async () => new Response("ok");
		const commitSentinel = async () => new Response("ok");
		const bag = buildAppLogicCompatibilityBag({
			appStore: {},
			settingsStore: {},
			imagingStore: {},
			soundNotifications: {},
			auth: {},
			navigationState: {},
			patientSelection: {},
			scheduleLogic: {},
			clinicalSession: {},
			billingModal: {},
			modalController: {},
			offlineSync: {},
			settingsAndIntegrations: {},
			staffSettingsLogic: {},
			migrationQueries: {
				previewImport: previewSentinel,
				commitImport: commitSentinel,
			},
			imagingQueries: {},
			communicationsQueries: {},
			emergencyTriage: {},
			navigationSync: {},
			loadDashboard: async () => {},
		});

		assert.equal(bag.previewImport, previewSentinel);
		assert.equal(bag.commitImport, commitSentinel);
	});

	it("коммит не уходит в базу без показанного предпросмотра или без текста", async () => {
		let commitCalled = 0;
		const noPreview = createTestStoreAccess({ importPreview: null });
		await runImportCommitWorkflow({
			getStore: noPreview.getStore,
			migrationQueries: {
				commitImport: async () => {
					commitCalled += 1;
					return new Response("ok", { status: 200 });
				},
			},
			setError: () => {},
			loadDashboard: async () => {},
		});
		assert.equal(commitCalled, 0, "коммит без importPreview должен блокироваться");

		const emptyText = createTestStoreAccess({
			importText: "   ",
			importPreview: { totalRows: 1 } as unknown as ImportPreview,
		});
		await runImportCommitWorkflow({
			getStore: emptyText.getStore,
			migrationQueries: {
				commitImport: async () => {
					commitCalled += 1;
					return new Response("ok", { status: 200 });
				},
			},
			setError: () => {},
			loadDashboard: async () => {},
		});
		assert.equal(commitCalled, 0, "коммит с пустым текстом должен блокироваться");
	});
});
