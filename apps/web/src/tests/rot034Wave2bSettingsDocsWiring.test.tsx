import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BackupSnapshotList } from "../components/settings/backupVaultModules/BackupSnapshotList";
import { StaffAddForm } from "../components/settings/staff/StaffAddForm";
import { StaffMemberCard } from "../components/settings/staff/StaffMemberCard";
import { HardwareDeviceEditor } from "../components/settings/hardware/HardwareDeviceEditor";
import { DocumentSmsSigningPanel } from "../components/documents/studio/DocumentSmsSigningPanel";
import { DocumentTemplateLivePreviewPanel } from "../components/documents/studio/DocumentTemplateLivePreviewPanel";
import { ServiceBomEditorSection } from "../components/settings/pricesTab/ServiceBomEditorSection";
import { WaitlistCandidateCard } from "../components/schedule/waitlist/modules/WaitlistCandidateCard";
import { RadiologyArchiveStats } from "../components/radiology/archive/modules/RadiologyArchiveStats";
import { ClinicLaunchStep3TeamAndLaunch } from "../features/settings-onboarding/onboarding/ClinicLaunchStep3TeamAndLaunch";
import { StaffActionAuditService } from "../services/audit/staffActionAuditService";
import * as scheduleApiModule from "../services/scheduleApi";

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

function makeJsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

describe("ROT-034 Wave 2B — Settings, Documents, Pricelist, Schedule & Imaging UI Wiring", () => {
	it("renders server backups list with restore trigger and zero dev jargon", () => {
		const html = renderToStaticMarkup(
			React.createElement(BackupSnapshotList, {
				vaultSnapshots: [],
				handleRestoreSnapshot: () => {},
				handleDeleteSnapshot: () => {},
				serverBackups: [
					{
						id: "bk-1",
						filename: "org_01a00000-0000-0000-0000-000000000000_backup_2026-12-24T04-00-00Z.dentetb2",
						filePath: "/backups/org_01a00000-0000-0000-0000-000000000000_backup_2026-12-24T04-00-00Z.dentetb2",
						format: "DENTETB2",
						sizeBytes: 204800,
						createdAt: "2026-12-24T04:00:00Z",
						sha256: "abcdef1234567890",
					},
				],
				onRefreshServerBackups: () => {},
				onRestoreServerBackup: async () => {},
			}),
		);

		assert.ok(html.includes("Серверные резервные копии клиники"));
		assert.ok(html.includes("Серверная копия от"));
		assert.equal(html.includes("01a00000-0000-0000-0000-000000000000"), false);
		assert.ok(html.includes("Восстановить копию"));
		assert.equal(html.includes("1 клик"), false);
		assert.equal(html.includes("Vault"), false);
	});

	it("renders error banner with retry action when server backups fail to load", () => {
		const html = renderToStaticMarkup(
			React.createElement(BackupSnapshotList, {
				vaultSnapshots: [],
				handleRestoreSnapshot: () => {},
				handleDeleteSnapshot: () => {},
				serverBackups: [],
				serverBackupsError: "Не удалось загрузить список серверных резервных копий.",
				onRefreshServerBackups: () => {},
			}),
		);

		assert.ok(html.includes("server-backups-error"));
		assert.ok(html.includes("Повторить"));
	});

	it("pluralizes local backup copies cleanly for 0, 1, 2, 5, 11, 21 without слепков jargon", () => {
		const expected: ReadonlyArray<readonly [number, string]> = [
			[0, "В хранилище: 0 копий"],
			[1, "В хранилище: 1 копия"],
			[2, "В хранилище: 2 копии"],
			[5, "В хранилище: 5 копий"],
			[11, "В хранилище: 11 копий"],
			[21, "В хранилище: 21 копия"],
		];
		for (const [count, label] of expected) {
			const vaultSnapshots = Array.from({ length: count }, (_, idx) => ({
				id: `snap-${idx}`,
				organizationId: "org-1",
				filename: `backup-${idx}.dentalbackup`,
				timestamp: "2026-12-24T04:00:00Z",
				timestampMs: 1766548800000,
				sizeBytes: 2048,
				payloadSha256: "abcdef1234567890abcdef1234567890",
				autoSnapshot: idx % 2 === 1,
				itemsCount: {
					mutations: 0,
					drafts: 0,
					clinicalCache: 0,
					schedules: 0,
					patients: 0,
					odontograms: 0,
					pricelists: 0,
					icd10: 0,
					payments: 0,
				},
			}));
			const html = renderToStaticMarkup(
				React.createElement(BackupSnapshotList, {
					vaultSnapshots,
					handleRestoreSnapshot: () => {},
					handleDeleteSnapshot: () => {},
				}),
			);
			assert.ok(html.includes(label), `Expected "${label}" for count=${count}`);
			assert.equal(html.includes("слеп"), false, "Must not leak слепки/слепков jargon");
		}
	});

	it("renders StaffAddForm duplicate check control and StaffMemberCard", () => {
		const addHtml = renderToStaticMarkup(React.createElement(StaffAddForm, {}));
		assert.ok(addHtml.includes("Найти дубликаты"));
		assert.equal(addHtml.includes("Проверить на совпадения"), false);
		assert.ok(addHtml.includes("Создать сотрудника"));

		const cardHtml = renderToStaticMarkup(
			React.createElement(StaffMemberCard, {
				member: {
					id: "staff-1",
					organizationId: "org-1",
					fullName: "Смирнова Елена Игоревна",
					role: "doctor",
					specialties: ["general"],
					phone: "+7 999 111-22-33",
					active: true,
					color: "#3b82f6",
					assignedBranches: [],
					assignedCabinetRooms: [],
					assignedChairIds: [],
					priceCategory: "standard",
					baseSalaryRub: 0,
					baseSalaryKopecks: 0,
					commissionPct: 25,
					materialCostDeductionPct: 0,
					labCostDeductionPct: 0,
					canSignMedicalRecords: true,
					canManageMoney: false,
					canManageImports: false,
					hasPinCode: false,
					hasPassword: false,
					passwordEntropyBits: 0,
					isSessionActive: false,
					createdAt: "2026-12-24T00:00:00Z",
					updatedAt: "2026-12-24T00:00:00Z",
				},
				onOpenProfile: () => {},
				onUpdatePhone: async () => {},
				onUpdateCredential: async () => {},
				onDeleteStaff: async () => {},
				loading: false,
			}),
		);
		assert.ok(cardHtml.includes("Смирнова Елена Игоревна"));
		assert.ok(cardHtml.includes("Карточка"));
	});

	it("renders HardwareDeviceEditor TCP probe controls and remove button", () => {
		const html = renderToStaticMarkup(
			React.createElement(HardwareDeviceEditor, {
				dev: {
					id: "hw-1",
					presetId: "vatech_ezdent",
					name: "Vatech EzDent-i",
					vendor: "Vatech",
					category: "cbct",
					protocol: "hot_folder",
					executablePath: "C:\\Vatech\\EzDent.exe",
					hotFolderPath: "C:\\DentalImages\\Incoming",
					protocolTemplate: '"{exe}" -p "{patientId}"',
					supportedExtensions: [".dcm"],
					autoAttachToVisit: true,
					isActive: true,
					status: "untested",
					statusMessage: "Ожидает проверки",
					latencyMs: null,
					lastCheckedAt: null,
				},
				onUpdate: () => {},
				onProbeTcpDevice: async () => ({ ok: true, message: "Ок" }),
				onResetDefaults: () => {},
				onRemove: () => {},
			}),
		);

		assert.ok(html.includes("hardware-tcp-probe-hw-1"));
		assert.ok(html.includes("Проверить связь"));
		assert.ok(html.includes("Удалить аппарат"));
	});

	it("renders DocumentSmsSigningPanel without forbidden PEP abbreviation and DocumentTemplateLivePreviewPanel", () => {
		const smsHtml = renderToStaticMarkup(
			React.createElement(DocumentSmsSigningPanel, {
				patientId: "pat-1",
				initialPhone: "+7 999 555-44-33",
				hasSigned: false,
				onVerified: () => {},
			}),
		);

		assert.ok(smsHtml.includes("Подписание по SMS-коду"));
		assert.equal(smsHtml.includes("ПЭП"), false, "Visible UI must not contain ПЭП abbreviation");

		const tplHtml = renderToStaticMarkup(
			React.createElement(DocumentTemplateLivePreviewPanel, {
				templateAlias: "ids_therapy",
				patientId: "pat-1",
			}),
		);
		assert.ok(tplHtml.includes("Реквизиты и текст бланка"));
	});

	it("renders ServiceBomEditorSection without 804n or 1-click jargon", () => {
		const bomHtml = renderToStaticMarkup(
			React.createElement(ServiceBomEditorSection, {
				serviceId: "svc-1",
			}),
		);
		assert.ok(bomHtml.includes("Техкарта расходных материалов"));
		assert.equal(bomHtml.includes("804н"), false);
		assert.equal(bomHtml.includes("1 клик"), false);
	});

	it("renders WaitlistCandidateCard remove control and RadiologyArchiveStats without MINE-10 jargon", () => {
		const waitlistHtml = renderToStaticMarkup(
			React.createElement(WaitlistCandidateCard, {
				candidate: {
					id: "wl-1",
					patientId: "pat-1",
					patientName: "Петров Иван",
					patientPhone: "+7 999 000-11-22",
					status: "waiting",
				},
				scoring: {
					score: 90,
					urgency: "routine",
					urgencyLabel: "Планово",
					matchReasons: ["Тот же врач"],
				},
				clinicName: "Клиника Тест",
				copiedId: null,
				onCopyOfferMessage: () => {},
				onBookCandidate: () => {},
				onDeleteCandidate: async () => {},
			}),
		);
		assert.ok(waitlistHtml.includes("btn-delete-waitlist-wl-1"));
		assert.ok(waitlistHtml.includes("Убрать"));

		const statsHtml = renderToStaticMarkup(
			React.createElement(RadiologyArchiveStats, {
				studies: [],
				analysisJobsSummary: { total: 3, active: 1, completed: 2, failed: 0 },
			}),
		);
		assert.ok(statsHtml.includes("Анализ снимков"));
		assert.ok(statsHtml.includes("в работе 1"));
		assert.equal(statsHtml.includes("ИИ-диагностика"), false, "MINE-10 prohibits ИИ-диагностика");
	});

	it("renders ClinicLaunchStep3TeamAndLaunch with initial clinic setup trigger", () => {
		const html = renderToStaticMarkup(
			React.createElement(ClinicLaunchStep3TeamAndLaunch, {
				scaleMode: "solo_doctor",
				chairs: [{ id: "chair-1", name: "Кабинет 1", roomNumber: "1" }],
				onAddChair: () => {},
				onRenameChair: () => {},
				onRemoveChair: () => {},
				staff: [],
				onAddStaffMember: () => {},
				onRemoveStaffMember: () => {},
				detectedHardware: [],
				submitError: null,
				onRetrySubmit: () => {},
				onRunInitialClinicSetup: () => {},
			}),
		);
		assert.ok(html.includes("Первый вход и пароль администратора"));
		assert.ok(html.includes("clinic-launch-toggle-setup-init-btn"));
	});

	it("verifies StaffActionAuditService.ingestImmediate posts to /api/audit/events and handles failure safely", async () => {
		const urls: string[] = [];
		globalThis.fetch = async (input) => {
			urls.push(String(input));
			return makeJsonResponse({ success: true, count: 1, insertedIds: ["ev-1"] }, 201);
		};

		const ok = await StaffActionAuditService.ingestImmediate({
			id: "01945000-0000-7000-8000-000000000099",
			actionType: "payment_refund",
			entityType: "payment_refund",
			entityId: "bill-1",
			details: { amountKopecks: 150000 },
			clientTimestamp: new Date().toISOString(),
		});
		assert.equal(ok, true);
		assert.ok(urls.some((u) => u.includes("/api/audit/events")));

		// Negative case: server 500 returns false without throwing
		globalThis.fetch = async () => makeJsonResponse({ message: "Ошибка сервера" }, 500);
		const failed = await StaffActionAuditService.ingestImmediate({
			id: "01945000-0000-7000-8000-000000000100",
			actionType: "payment_refund",
			entityType: "payment_refund",
			entityId: "bill-2",
			details: { amountKopecks: 50000 },
			clientTimestamp: new Date().toISOString(),
		});
		assert.equal(failed, false);
	});

	it("confirms 2 deleted calendar 2FP duplicate exports no longer exist and wired scheduleApi exports exist", () => {
		assert.equal("fetchDoctorCalendarFeedUrl" in scheduleApiModule, false);
		assert.equal("rotateDoctorCalendarFeedToken" in scheduleApiModule, false);
		assert.equal(typeof scheduleApiModule.fetchScheduleAppointmentByIdApi, "function");
		assert.equal(typeof scheduleApiModule.fetchScheduleSlotsApi, "function");
		assert.equal(typeof scheduleApiModule.deleteWaitlistEntryApi, "function");
	});
});
