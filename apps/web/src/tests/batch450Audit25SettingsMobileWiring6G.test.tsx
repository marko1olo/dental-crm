import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClientProvider } from "@tanstack/react-query";
import { denteQueryClient } from "../lib/queryClient";
import { AppLogicProvider } from "../contexts/AppLogicContext";
import { SettingsMarketingTab } from "../components/settings/SettingsMarketingTab";
import {
	DEFAULT_TELEGRAM_PREVIEW_PATIENT,
	SettingsTelegramTab,
	buildDefaultTelegramPreview,
} from "../components/settings/SettingsTelegramTab";
import { TaxationCardHeader } from "../components/settings/clinic/taxationModules/TaxationCardHeader";
import { KktConnectionCard } from "../components/settings/clinic/taxationModules/KktConnectionCard";
import { CloudKktSection } from "../components/settings/hardware/kkt/CloudKktSection";
import { SettingsPricesCategoryGroup } from "../components/settings/SettingsPricesCategoryGroup";
import { ClinicLicenseInputs } from "../components/settings/clinic/legalModules/ClinicLicenseInputs";
import { ClinicRequisitesCard } from "../components/settings/clinic/legalModules/ClinicRequisitesCard";
import { resolveLicenseBadgeState } from "../components/settings/clinicTabModules/ClinicMobileAppAndLicenseCard";
import {
	MobileChairsideVisitWorkspace,
	executeChairsideDiarySave,
} from "../components/visit/MobileChairsideVisitWorkspace";
import { ChairsidePatientHeaderActions } from "../components/visit/mobileChairside/ChairsidePatientHeaderActions";
import { ChairsideBottomStickyActions } from "../components/visit/mobileChairside/ChairsideBottomStickyActions";
import { MobilePatientsGroupedList } from "../components/patients/mobile/MobilePatientsGroupedList";
import { ScheduleMobileBottomBar } from "../components/schedule/mobile/ScheduleMobileBottomBar";
import { ScheduleMobileFilterChips } from "../components/schedule/mobile/ScheduleMobileFilterChips";
import { ScheduleMobileGridMode } from "../components/schedule/mobile/ScheduleMobileGridMode";
import { ScheduleViewBody } from "../components/schedule/view/ScheduleViewBody";
import { CopilotSettingsModelRouting } from "../components/copilot/settings/CopilotSettingsModelRouting";
import { SyncEngine } from "../services/sync/syncEngine";
import {
	cachePatientCard,
	getCachedPatientCard,
} from "../services/offline/storage/idbClinicalCache";
import {
	putClinicFiscal,
} from "../components/settings/clinic/taxationModules/fiscalApiService";

function countPrimaryButtons(html: string): number {
	const matches = html.match(/<button\b[^>]*>/g) ?? [];
	return matches.filter(
		(tag) =>
			tag.includes("bg-[var(--primary)]") &&
			!tag.includes("border-[var(--primary)]"),
	).length;
}

describe("Batch450 Audit25: Settings Honesty, pCTA=1, MobileChairside, Patients, Schedule & Sync FullSnapshot", () => {
	it("1. fiscalApiService putClinicFiscal preserves agentSign roundtrip in request and response", async () => {
		const originalFetch = globalThis.fetch;
		let capturedBody = "";
		globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
			capturedBody = typeof init?.body === "string" ? init.body : "";
			return new Response(
				JSON.stringify({
					taxationSystem: "usn_income",
					agentSign: "commission_agent",
					kkmActive: true,
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;
		try {
			const dto = await putClinicFiscal(
				{ taxationSystem: "usn_income", agentSign: "commission_agent" },
				{},
			);
			assert.ok(capturedBody.includes('"agentSign":"commission_agent"'));
			assert.equal(dto.agentSign, "commission_agent");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("2. SettingsMarketingTab has at most 1 Primary CTA and TaxationCardHeader uses secondary + semantic --ok-fg", () => {
		const marketingHtml = renderToStaticMarkup(
			<QueryClientProvider client={denteQueryClient}>
				<AppLogicProvider
					value={{
						dashboard: {
							clinicSettings: {
								profile: { organizationId: "org-1", clinicName: "Тест", mode: "small_clinic" },
							},
						},
					} as never}
				>
					<SettingsMarketingTab />
				</AppLogicProvider>
			</QueryClientProvider>,
		);
		assert.equal(countPrimaryButtons(marketingHtml), 1, "SettingsMarketingTab must have exactly 1 Primary CTA");

		const headerHtml = renderToStaticMarkup(
			<TaxationCardHeader
				ffdVersion="1.2"
				kkmModel="АТОЛ-55Ф"
				saveStatus="saved"
				isLoading={false}
				isSaving={false}
				onSave={() => {}}
			/>,
		);
		assert.equal(countPrimaryButtons(headerHtml), 0, "TaxationCardHeader must be secondary (not duplicate Primary CTA)");
		assert.equal(headerHtml.includes("text-emerald-800"), false);
		assert.ok(headerHtml.includes("text-[var(--ok-fg)]"));
		assert.ok(headerHtml.includes("Налоги и касса"));
		assert.ok(headerHtml.includes("Сохранить"));
	});

	it("3. SettingsTelegramTab removes hardcoded 4 500 ₽ and shares root QueryClient", () => {
		assert.equal(DEFAULT_TELEGRAM_PREVIEW_PATIENT.amountRub, 0);
		assert.equal(DEFAULT_TELEGRAM_PREVIEW_PATIENT.amountFormatted, "");
		const preview = buildDefaultTelegramPreview();
		assert.equal(preview.text.includes("4 500"), false);
		assert.equal(preview.text.includes("₽"), false);

		const html = renderToStaticMarkup(
			<QueryClientProvider client={denteQueryClient}>
				<SettingsTelegramTab settingsTab="telegram" props={{ clinicSettings: { name: "Клиника" } }} />
			</QueryClientProvider>,
		);
		assert.ok(html.includes('data-testid="telegram-integration-hub"'));
	});

	it("4. KktConnectionCard hides branch selector in solo_doctor, renders real branches, and hides simulator in prod", () => {
		const soloHtml = renderToStaticMarkup(
			<KktConnectionCard
				kkmActive={true}
				kkmModel=""
				kkmSerialNumber=""
				branchId="main"
				cashBoxName="Основная"
				isSoloDoctor={true}
				onToggleKkmActive={() => {}}
				onChangeKkmModel={() => {}}
				onChangeSerialNumber={() => {}}
				onChangeBranch={() => {}}
				onChangeCashBoxName={() => {}}
			/>,
		);
		assert.equal(soloHtml.includes('data-testid="select-kkm-branch"'), false);
		assert.equal(soloHtml.includes("Симулятор ККТ"), false);

		const multiHtml = renderToStaticMarkup(
			<KktConnectionCard
				kkmActive={true}
				kkmModel=""
				kkmSerialNumber=""
				branchId="br-1"
				cashBoxName="Основная"
				branches={[{ value: "br-1", label: "Центральный филиал" }]}
				isSoloDoctor={false}
				onToggleKkmActive={() => {}}
				onChangeKkmModel={() => {}}
				onChangeSerialNumber={() => {}}
				onChangeBranch={() => {}}
				onChangeCashBoxName={() => {}}
			/>,
		);
		assert.ok(multiHtml.includes('data-testid="select-kkm-branch"'));
	});

	it("5. CloudKktSection empty contact, SettingsPricesCategoryGroup honest art.149, ClinicLicenseInputs DenteDateInput, Requisites & License badge", () => {
		const cloudHtml = renderToStaticMarkup(<CloudKktSection />);
		assert.equal(cloudHtml.includes("patient@clinic.local"), false);

		const defaultVatHtml = renderToStaticMarkup(
			<SettingsPricesCategoryGroup
				category="therapy"
				items={[{ id: "s1", title: "Услуга", specialty: "therapist", vatRate: "vat_none" } as never]}
				categoryLimits={{}}
				setCategoryLimits={() => {}}
				serviceCategoryLabels={{}}
				specialtyLabels={{}}
				deletingServiceId={null}
				onEditService={() => {}}
				onDeleteService={() => {}}
			/>,
		);
		assert.ok(defaultVatHtml.includes("Без НДС"));
		assert.equal(defaultVatHtml.includes("ст.149"), false);

		const osnMedicalHtml = renderToStaticMarkup(
			<SettingsPricesCategoryGroup
				category="therapy"
				taxationSystem="osn"
				items={[{ id: "s2", title: "Осмотр", specialty: "therapist", vatRate: "vat_none", isMedicalArt149: true } as never]}
				categoryLimits={{}}
				setCategoryLimits={() => {}}
				serviceCategoryLabels={{}}
				specialtyLabels={{}}
				deletingServiceId={null}
				onEditService={() => {}}
				onDeleteService={() => {}}
			/>,
		);
		assert.ok(osnMedicalHtml.includes("Без НДС (ст. 149)"));

		const licenseInputsHtml = renderToStaticMarkup(
			<ClinicLicenseInputs
				licenseNumber=""
				licenseValidation={{ isValid: true }}
				medicalLicenseIssuedAt="12.05.2021"
				medicalLicenseIssuer=""
				updateClinicProfileDraft={() => {}}
			/>,
		);
		assert.ok(licenseInputsHtml.includes('type="date"'));
		assert.ok(licenseInputsHtml.includes('value="2021-05-12"'));
		assert.equal(licenseInputsHtml.includes("формат Л041-..."), false);

		const reqHtml = renderToStaticMarkup(
			<ClinicRequisitesCard
				clinicProfileDraft={{ inn: "770000000156" }}
				updateClinicProfileDraft={() => {}}
			/>,
		);
		assert.ok(reqHtml.includes("Форма: ИП"));
		assert.equal(reqHtml.includes("Соло-врач"), false);

		const expiredBadge = resolveLicenseBadgeState({
			status: "expired_soft_warning",
			planTier: null,
			signatureValid: false,
			licenseId: null,
			isOfflineVerified: false,
			softBannerRequired: true,
			daysRemaining: 0,
			graceDaysRemaining: 0,
			maxChairs: null,
			bannerMessageRu: "Истекла",
		});
		assert.equal(expiredBadge.label.includes("Лицензия активна"), false);
		assert.ok(expiredBadge.label.includes("Тариф не указан"));
	});

	it("6. MobileChairsideVisitWorkspace collapses tasks, safe-area padding, clean More menu & CTA copy", () => {
		const html = renderToStaticMarkup(
			<MobileChairsideVisitWorkspace
				activePatient={{ id: "p-1", fullName: "Тест Пациент" }}
				activeAppointment={{ id: "a-1", startsAt: "2026-12-31T10:00:00.000Z" }}
				visitNoteForm={{}}
				updateVisitNoteField={() => {}}
				handleOpenLabOrder={() => {}}
				handleOpenPrescription={() => {}}
				onOpenWarrantyModal={() => {}}
				handlePrintMedicalCardFast={() => {}}
				onClose={() => {}}
			/>,
		);
		assert.equal(html.includes('<details class="ops-panel" open=""'), false);
		assert.ok(html.includes("env(safe-area-inset-bottom,0px)"));
		assert.ok(html.includes("Задачи по пациенту"));
		assert.equal(html.includes("Клинические задачи и назначения передачи"), false);
		assert.ok(html.includes("Далее: осмотр"));

		const headerHtml = renderToStaticMarkup(
			<ChairsidePatientHeaderActions
				onOpenDiarySheet={() => {}}
				handleOpenPrescription={() => {}}
				handleOpenLabOrder={() => {}}
				onOpenWarrantyModal={() => {}}
				handlePrintMedicalCardFast={() => {}}
				onClose={() => {}}
			/>,
		);
		assert.ok(headerHtml.includes('data-testid="mobile-chairside-workspace-more-btn"'));
		assert.equal(headerHtml.includes('data-testid="mobile-chairside-workspace-warranty-btn"'), false);

		const footerHtml = renderToStaticMarkup(
			<ChairsideBottomStickyActions
				currentStep="checkout"
				loadedTreatmentPlan={null}
				isStageTaken={false}
				onPrevStep={() => {}}
				onNextStep={() => {}}
				onTakeActivePlanStage={() => {}}
			/>,
		);
		assert.ok(footerHtml.includes("К оплате"));
		assert.equal(footerHtml.includes("•"), false);
	});

	it("7. MobilePatientsGroupedList uses --bottom-nav-height, ScheduleMobile hides doctor in solo_doctor, filter chips are secondary", () => {
		const patientsHtml = renderToStaticMarkup(
			<MobilePatientsGroupedList
				patients={[{ id: "p-1", fullName: "Тест", phone: "+79001112233", balanceRub: 0 } as never]}
				selectedPatientId={null}
				onSelectPatient={() => {}}
				onCreatePatient={() => {}}
				onOpenTactileSearch={() => {}}
				onOpenRecallsHub={() => {}}
				query=""
				onQueryChange={() => {}}
				onClearQuery={() => {}}
				money={(v) => `${v} ₽`}
			/>,
		);
		assert.ok(patientsHtml.includes("--bottom-nav-height"));
		assert.equal(patientsHtml.includes("--mobile-bottom-nav-h"), false);

		const bottomBarHtml = renderToStaticMarkup(
			<ScheduleMobileBottomBar isVisible={true} onAction={() => {}} />,
		);
		assert.ok(bottomBarHtml.includes("Новая запись"));
		assert.equal(bottomBarHtml.includes("+ Записать визит"), false);

		const loadingHtml = renderToStaticMarkup(
			<ScheduleViewBody dashboard={null} scheduleViewMode="grid" scheduleDateFilter="2026-12-31" clinicToday="2026-12-31" todayScheduleDate={() => "2026-12-31"} scheduleGridStep={30} setScheduleGridStep={() => {}} computedChairDoctorAssignments={{}} savedDoctorShifts={[]} handleAddChairFromSchedule={async () => {}} handleAddDoctorFromSchedule={async () => {}} handleEditChairFromSchedule={() => {}} handleOpenWaitlistForSlot={() => {}} setIsRosterModalOpen={() => {}} setScheduleChairFilterId={() => {}} scheduleChairFilterId={null} scheduleDoctorFilterId={null} setScheduleDoctorFilterId={() => {}} setQuickBookingSlot={() => {}} setQuickBookingOpen={() => {}} setModalAppointment={() => {}} updateAppointmentScheduleDraft={() => {}} saveAppointmentSchedule={async () => true} patientName={() => ""} formatTime={() => ""} toDateTimeLocalValue={() => ""} fromDateTimeLocalValue={() => ""} appointmentLabels={{} as never} showToast={() => {}} setEditingChairData={() => {}} setIsQuickAddChairOpen={() => {}} visibleDayGroups={[]} visibleScheduleSuggestions={[]} appointmentReadinessById={new Map()} appointmentScheduleDrafts={{}} appointmentScheduleSaveStates={{}} appointmentScheduleErrors={{}} appointmentScheduleDirtyIds={new Set()} editingAppointmentId={null} appointmentScheduleDraftFromAppointment={() => ({} as never)} appointmentDraftMissingSteps={() => []} activeVisitLockedAppointmentStatuses={new Set()} openScheduleSuggestion={() => {}} openAppointmentEditor={() => {}} repeatAppointment={() => {}} copyAppointmentToBuffer={() => {}} closeAppointmentEditor={() => {}} normalizedAppointmentStatus={() => "planned"} useManualSelects={false} stepScheduleDay={() => {}} activeScheduleFilterCount={0} resetScheduleFilters={() => {}} setScheduleDateFilter={() => {}} />,
		);
		assert.ok(loadingHtml.includes("Загружаем расписание"));
		assert.equal(loadingHtml.includes("..."), false);

		const chipsHtml = renderToStaticMarkup(
			<ScheduleMobileFilterChips
				selectedDoctorId="d-1"
				selectedChairId={null}
				doctors={[{ id: "d-1", fullName: "Доктор Первый" }, { id: "d-2", fullName: "Доктор Второй" }]}
				chairs={[{ id: "c-1", name: "Кресло 1" }]}
				isSoloDoctor={false}
			/>,
		);
		assert.equal(countPrimaryButtons(chipsHtml), 0, "Filter chips must use secondary variant, not primary");

		const soloGridHtml = renderToStaticMarkup(
			<ScheduleMobileGridMode
				chairs={[{ id: "c-1", name: "Кресло 1" }]}
				appointments={[{ id: "a-1", patientId: "p-1", chairId: "c-1", doctorUserId: "d-1", startsAt: "2026-12-31T09:00:00Z", endsAt: "2026-12-31T09:30:00Z", status: "planned" } as never]}
				effectiveDateKey="2026-12-31"
				selectedDoctorId={null}
				dashboard={{ patients: [{ id: "p-1", fullName: "Пациент" }], clinicSettings: { staff: [{ id: "d-1", fullName: "Единственный Врач" }] } } as never}
				patientName={() => "Пациент"}
				appointmentLabels={{ planned: "Запланирован" }}
				onSelectMobileAppt={() => {}}
				isSoloDoctor={true}
			/>,
		);
		assert.equal(soloGridHtml.includes("Единственный"), false);
	});

	it("8. SyncEngine handles requiresFullSnapshot across >10 pages and purges stale IDB entries only after completion", async () => {
		const orgId = "00000000-0000-4000-8000-00000000b450";
		await cachePatientCard({
			patientId: "stale-pat-b450",
			organizationId: orgId,
			personalInfo: { fullName: "Удалённый Пациент", phone: "" },
		});
		const engine = new SyncEngine({
			organizationId: orgId,
			autoSyncIntervalMs: 0,
		});
		engine.resetCursors(orgId);
		// Seed a cursor > 0 to simulate stale client
		const pullUrls: string[] = [];
		let callCount = 0;
		const totalSnapshotPages = 12;

		const fakeFetch = (async (input: RequestInfo | URL) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.startsWith("/api/sync/pull")) {
				pullUrls.push(url);
				callCount++;
				if (callCount === 1) {
					return new Response(
						JSON.stringify({
							requiresFullSnapshot: true,
							hasMore: false,
							serverTime: "2026-12-31T12:00:00.000Z",
							latestSeqId: 0,
							patients: [],
						}),
						{ status: 200, headers: { "Content-Type": "application/json" } },
					);
				}
				const snapPage = callCount - 1;
				const hasMore = snapPage < totalSnapshotPages;
				return new Response(
					JSON.stringify({
						serverTime: "2026-12-31T12:00:05.000Z",
						latestSeqId: 500,
						hasMore,
						nextCursor: hasMore ? `cur-${snapPage}` : null,
						patients: [
							{
								id: `fresh-pat-${snapPage}`,
								organizationId: orgId,
								fullName: `Пациент ${snapPage}`,
								phone: "",
							},
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ results: [] }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;

		try {
			const res = await engine.syncBidirectional({
				organizationId: orgId,
				fetchImpl: fakeFetch,
			});
			assert.equal(res.pulledChanges.requiresFullSnapshot, true);
			assert.equal(res.pulledChanges.receivedCount, totalSnapshotPages, "Must pull all 12 snapshot pages without truncating at 10");
			assert.equal(res.pulledChanges.latestSeqId, 500);
			assert.equal(pullUrls.length, 13);
			assert.equal(await getCachedPatientCard("stale-pat-b450", orgId), null, "Stale card must be purged after full snapshot completes");
			assert.ok(await getCachedPatientCard("fresh-pat-12", orgId), "Fresh page-12 card must remain cached");
		} finally {
			engine.destroy();
		}
	});

	it("9. CopilotSettingsModelRouting renders availability summary slot cleanly", () => {
		const html = renderToStaticMarkup(
			<CopilotSettingsModelRouting
				modelRoutingMode="server_managed"
				setModelRoutingMode={() => {}}
				byokProvider="gemini"
				setByokProvider={() => {}}
				byokApiKey=""
				setByokApiKey={() => {}}
				byokModel=""
				setByokModel={() => {}}
				skipRemoteFetch={true}
			/>,
		);
		assert.ok(html.includes('data-testid="copilot-model-availability-summary"'));
	});

	it("10. executeChairsideDiarySave awaits flushPendingVisitSaves and keeps sheet open on false or rejection", async () => {
		let closedCount = 0;
		const toasts: Array<{ msg: string; tone: string }> = [];
		const logged: unknown[] = [];

		const rejectedOk = await executeChairsideDiarySave({
			flushPendingVisitSaves: async () => {
				throw new Error("Нет связи");
			},
			closeSheet: () => {
				closedCount += 1;
			},
			notify: (msg, tone) => toasts.push({ msg, tone }),
			logError: (err) => logged.push(err),
		});
		assert.equal(rejectedOk, false);
		assert.equal(closedCount, 0, "Sheet must stay open when save rejects");
		assert.equal(logged.length, 1);
		assert.equal(toasts[0]?.tone, "error");
		assert.ok(toasts[0]?.msg.includes("Нет связи"));

		const falseOk = await executeChairsideDiarySave({
			flushPendingVisitSaves: async () => false,
			closeSheet: () => {
				closedCount += 1;
			},
			notify: (msg, tone) => toasts.push({ msg, tone }),
		});
		assert.equal(falseOk, false);
		assert.equal(closedCount, 0, "Sheet must stay open when save returns false");
		assert.equal(toasts[1]?.tone, "error");

		const successOk = await executeChairsideDiarySave({
			flushPendingVisitSaves: async () => undefined,
			closeSheet: () => {
				closedCount += 1;
			},
			notify: (msg, tone) => toasts.push({ msg, tone }),
		});
		assert.equal(successOk, true);
		assert.equal(closedCount, 1);
		assert.equal(toasts[2]?.tone, "success");
		assert.equal(toasts[2]?.msg, "Дневник приёма сохранён");
	});
});
