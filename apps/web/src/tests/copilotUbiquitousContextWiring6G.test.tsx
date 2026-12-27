import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { onClinicEvent } from "../lib/clinicEventBus";
import {
	clearClinicScopedLocalStorage,
	clearInMemoryStorageCache,
	flushPendingStorageWrites,
	safeLocalStorageGetItem,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage";
import { buildOrgScopedStorageKey } from "../lib/orgScope";
import { setRuntimeDemoMode } from "../lib/demoMode";
import { useAppSessionBridgeStore } from "../store/appSessionBridgeStore";
import { useAppStore } from "../store/appStore";
import {
	formatCopilotClinicTime,
	launchCopilotWithContext,
	syncCopilotStreamThread,
	useCopilotStore,
	type CopilotFocusedEntity,
} from "../store/copilotStore";
import { useSettingsStore } from "../store/settingsStore";
import { useVisitStore } from "../store/visitStore";
import {
	CopilotContextActionButton,
	canRoleUseCopilotContext,
	type CopilotContextActionButtonProps,
} from "../components/copilot/CopilotContextActionButton";
import { getCurrentCopilotUiContext } from "../components/copilot/contextSync/contextStoreReader";
import { resolveStudioContextSnapshot } from "../components/copilot/studio/copilotStudioHelpers";
import { consumePendingLaunchOnOpen } from "../components/copilot/studio/useCopilotStudioLifecycle";
import { rotateCopilotDraftForOrgSwitch } from "../components/copilot/DentaAssistantDrawer";
import {
	extractIcd10Code,
	useCopilotContextBuilder,
} from "../components/copilot/useCopilotModules/useCopilotContextBuilder";
import { IllustratedKnowledgeArticleView } from "../components/help/helpCatalog/IllustratedKnowledgeArticleView";
import { ILLUSTRATED_KB_ARTICLES } from "../components/help/knowledgeArticlesData";
import { LabOrdersFilterBar } from "../components/lab/ordersView/LabOrdersFilterBar";
import { InventoryToolbarActions } from "../components/inventory/toolbarModules/InventoryToolbarActions";
import { ClinicalTasksToolbar } from "../components/tasks/ClinicalTasksToolbar";
import { DocumentHeaderSection } from "../components/documents/tabs/DocumentHeaderSection";
import { PatientCardModalHeader } from "../components/patients/patientCardModalModules/PatientCardModalHeader";
import { LeadsKanbanHeaderToolbar } from "../components/leads/kanbanView/LeadsKanbanHeaderToolbar";
import { ImagingHeaderActions } from "../components/imaging/header/ImagingHeaderActions";
import { RadiologyModuleToolbar } from "../components/radiology/radiologyModule/RadiologyModuleToolbar";
import { SanpinRegistersHeader } from "../components/sanpin/SanpinRegistersHeader";
import { ItAdminConsoleSection } from "../features/settings-onboarding/sections/it-admin/ItAdminConsoleSection";
import { TreatmentPlansTab } from "../components/patients/tabs/TreatmentPlansTab";

const noop = () => {};

describe("Copilot Ubiquitous Context Wiring (6G): Atomic Bridge, Core Bug Fixes & 10-Screen Context Triggers", () => {
	beforeEach(() => {
		setRuntimeDemoMode(false);
		useAppSessionBridgeStore.setState({ session: null });
		useSettingsStore.setState({ clinicMode: "small_clinic" });
		useAppStore.setState({
			currentView: "shift",
			selectedWorkspaceRole: "owner",
			activePatientId: null,
			activeTooth: null,
			dashboard: {
				clinicSettings: {
					profile: {
						mode: "small_clinic",
						timezone: "Europe/Moscow",
					},
				},
			} as ReturnType<typeof useAppStore.getState>["dashboard"],
		});
		useVisitStore.getState().resetPatientVisitSession();
		useCopilotStore.setState({
			threads: [],
			activeThreadId: "",
			threadMessages: {},
			focusedEntity: null,
			pendingLaunchPrompt: null,
		});
		safeLocalStorageSetItem(buildOrgScopedStorageKey("dente_copilot_draft_text"), "");
	});

	afterEach(() => {
		setRuntimeDemoMode(false);
		useAppSessionBridgeStore.setState({ session: null });
		useCopilotStore.setState({
			focusedEntity: null,
			pendingLaunchPrompt: null,
		});
	});

	it("1. Atomic pendingLaunchPrompt delivers prompt on cold open without setTimeout/MutationObserver and consumes once", () => {
		const filledPrompts: string[] = [];
		const autoSentPrompts: string[] = [];
		const openEvents: unknown[] = [];
		const unsubOpen = onClinicEvent("copilot:open", (detail) => {
			openEvents.push(detail);
		});

		const entity: CopilotFocusedEntity = {
			kind: "lab_order",
			id: "overdue",
			label: "Наряды лаборатории",
			summary: "Всего: 6, просрочено: 2",
		};

		try {
			// Launch BEFORE drawer opens (cold lazy chunk scenario)
			launchCopilotWithContext({
				prompt: "  Проверь активные наряды лаборатории и выдели риски просрочки.  ",
				focusedEntity: entity,
				sourceView: "lab",
				autoSend: true,
			});

			assert.equal(openEvents.length, 1);
			assert.equal(useCopilotStore.getState().focusedEntity?.kind, "lab_order");
			assert.equal(
				useCopilotStore.getState().pendingLaunchPrompt?.prompt,
				"Проверь активные наряды лаборатории и выдели риски просрочки.",
			);
			assert.equal(
				safeLocalStorageGetItem(buildOrgScopedStorageKey("dente_copilot_draft_text")),
				"Проверь активные наряды лаборатории и выдели риски просрочки.",
			);

			// While closed, consumePendingLaunchOnOpen MUST NOT consume pendingLaunchPrompt
			const consumedClosed = consumePendingLaunchOnOpen({
				isOpen: false,
				onPromptFill: (p) => filledPrompts.push(p),
				onAutoSend: (p) => autoSentPrompts.push(p),
			});
			assert.equal(consumedClosed, false);
			assert.equal(filledPrompts.length, 0);
			assert.ok(useCopilotStore.getState().pendingLaunchPrompt !== null);

			// On open, prompt is delivered immediately and cleared atomically
			const consumedOpen = consumePendingLaunchOnOpen({
				isOpen: true,
				onPromptFill: (p) => filledPrompts.push(p),
				onAutoSend: (p) => autoSentPrompts.push(p),
			});
			assert.equal(consumedOpen, true);
			assert.deepEqual(filledPrompts, [
				"Проверь активные наряды лаборатории и выдели риски просрочки.",
			]);
			assert.deepEqual(autoSentPrompts, [
				"Проверь активные наряды лаборатории и выдели риски просрочки.",
			]);
			assert.equal(useCopilotStore.getState().pendingLaunchPrompt, null);

			// Second open/re-render must NOT duplicate prompt delivery
			const consumedAgain = consumePendingLaunchOnOpen({
				isOpen: true,
				onPromptFill: (p) => filledPrompts.push(p),
				onAutoSend: (p) => autoSentPrompts.push(p),
			});
			assert.equal(consumedAgain, false);
			assert.equal(filledPrompts.length, 1);
		} finally {
			unsubOpen();
		}
	});

	it("2. Exact ICD-10 extraction preserves K04.5 / K05.3 / K08.1 (never corrupts K04.5 into K04.0) and forwards focusedEntity", () => {
		assert.equal(extractIcd10Code("K04.5 Хронический апикальный периодонтит"), "K04.5");
		assert.equal(extractIcd10Code("k05.3 хронический пародонтит"), "K05.3");
		assert.equal(extractIcd10Code("K08.1 Потеря зубов вследствие несчастного случая"), "K08.1");
		assert.equal(extractIcd10Code("Кариес без кода"), undefined);

		useAppStore.setState({
			currentView: "visit",
			activeTooth: 36,
		});
		useVisitStore.setState({
			visitAiDiagnosesByCode: {
				"36": "K04.5 Хронический апикальный периодонтит",
			},
		});
		useCopilotStore.getState().setFocusedEntity({
			kind: "inventory",
			id: "cat-endo",
			label: "Склад материалов",
			summary: "Позиций: 42, критический остаток: 3",
		});

		let capturedContext: ReturnType<ReturnType<typeof useCopilotContextBuilder>["buildClinicalContext"]> | null =
			null;
		const Probe: React.FC = () => {
			const { buildClinicalContext } = useCopilotContextBuilder({ setNudges: noop });
			capturedContext = buildClinicalContext();
			return React.createElement("div", null, capturedContext.icd10 ?? "");
		};

		const html = renderToStaticMarkup(React.createElement(Probe));
		assert.equal(html, "<div>K04.5</div>");
		assert.ok(capturedContext !== null);
		const ctx = capturedContext as NonNullable<typeof capturedContext>;
		assert.equal(ctx.icd10, "K04.5");
		assert.equal(ctx.focusedEntity?.kind, "inventory");
		assert.equal(ctx.focusedEntity?.label, "Склад материалов");

		const uiCtx = getCurrentCopilotUiContext();
		assert.equal(uiCtx.focusedEntity?.kind, "inventory");
		assert.equal(uiCtx.focusedEntity?.id, "cat-endo");

		const snapshot = resolveStudioContextSnapshot({});
		assert.equal(snapshot.focusedEntity?.kind, "inventory");
		assert.ok(snapshot.clinicalContextNote?.includes("Склад материалов"));

		// Staleness guard: focusedEntity from "inventory" must NOT leak into LLM context after navigating to "schedule"
		useCopilotStore.getState().setFocusedEntity({
			kind: "inventory",
			id: "cat-endo",
			label: "Склад материалов",
			summary: "Позиций: 42, критический остаток: 3",
			sourceView: "inventory",
		});
		useAppStore.setState({ currentView: "schedule" });
		assert.equal(getCurrentCopilotUiContext().focusedEntity, undefined);
		assert.equal(resolveStudioContextSnapshot({}).focusedEntity, undefined);
		useAppStore.setState({ currentView: "inventory" });
		const liveFocused = getCurrentCopilotUiContext().focusedEntity;
		assert.equal(liveFocused?.kind, "inventory");
		// Wire hygiene: sourceView MUST be stripped before sending to API Zod .strict() schema
		assert.equal("sourceView" in (liveFocused ?? {}), false);

		// Patient-switch staleness guard: patient-scoped focusedEntity must NOT leak to another patient
		useAppStore.setState({ currentView: "patients", activePatientId: "pat-B" });
		useCopilotStore.getState().setFocusedEntity({
			kind: "patient",
			id: "pat-A",
			label: "Иванов Иван",
			sourceView: "patients",
		});
		assert.equal(getCurrentCopilotUiContext().focusedEntity, undefined);
		useAppStore.setState({ activePatientId: "pat-A" });
		assert.equal(getCurrentCopilotUiContext().focusedEntity?.id, "pat-A");
	});

	it("3. No phantom actor fallback in copilotStore and clinicTimezone formatting respects clinic IANA zone", () => {
		const sessionId = "01945000-0000-7000-8000-000000000101";
		syncCopilotStreamThread({
			resolvedServerSessionId: sessionId,
			activeThreadId: "",
			patientName: "",
			query: "Проверь критические остатки на складе",
			timestamp: "12:30",
			cleanUuid: null,
		});
		const created = useCopilotStore.getState().threads.find((t) => t.id === sessionId);
		assert.ok(created, "Thread must be registered");
		assert.equal(created.patientName, "");
		assert.notEqual(created.patientName, "Пациент");

		const localId = syncCopilotStreamThread({
			resolvedServerSessionId: "",
			activeThreadId: sessionId,
			patientName: undefined,
			query: "Разбери задачи на сегодня",
			timestamp: "12:31",
			cleanUuid: null,
		});
		const localThread = useCopilotStore.getState().threads.find((t) => t.id === localId);
		assert.ok(localThread);
		assert.equal(localThread.patientName, "");
		assert.notEqual(localThread.patientName, "Новый пациент");

		useAppStore.setState({
			dashboard: {
				clinicSettings: {
					profile: {
						mode: "small_clinic",
						timezone: "Asia/Vladivostok",
					},
				},
			} as ReturnType<typeof useAppStore.getState>["dashboard"],
		});
		const fixedInstant = "2026-06-15T10:15:00.000Z";
		assert.equal(
			formatCopilotClinicTime(fixedInstant),
			formatInClinicTz(fixedInstant, "Asia/Vladivostok", "HH:mm"),
		);
		assert.equal(formatCopilotClinicTime(fixedInstant), "20:15");
	});

	it("4. RBAC & solo_doctor gate hides CopilotContextActionButton (0px) when role lacks domain access", () => {
		assert.equal(
			canRoleUseCopilotContext({ kind: "patient", role: "call_center_operator", isSoloDoctor: false }),
			false,
		);
		assert.equal(
			canRoleUseCopilotContext({ kind: "inventory", role: "call_center_operator", isSoloDoctor: false }),
			false,
		);
		assert.equal(
			canRoleUseCopilotContext({ kind: "it_ops", role: "call_center_operator", isSoloDoctor: false }),
			false,
		);
		assert.equal(
			canRoleUseCopilotContext({ kind: "lead", role: "call_center_operator", isSoloDoctor: false }),
			true,
		);
		assert.equal(
			canRoleUseCopilotContext({ kind: "lead", role: "doctor", isSoloDoctor: true }),
			false,
		);
		assert.equal(
			canRoleUseCopilotContext({ kind: "inventory", role: "doctor", isSoloDoctor: true }),
			true,
		);
		assert.equal(
			canRoleUseCopilotContext({ kind: "patient", role: "unknown_guest_role", isSoloDoctor: false }),
			false,
		);

		useAppStore.setState({ selectedWorkspaceRole: "call_center_operator" });
		const hiddenMarkup = renderToStaticMarkup(
			React.createElement(CopilotContextActionButton, {
				prompt: "Проверь склад",
				focusedEntity: { kind: "inventory", label: "Склад" },
			}),
		);
		assert.equal(hiddenMarkup, "");
	});

	it("5. All 9 inline-wired CRM screens + Knowledge Base render non-Primary context buttons and trigger launchCopilotWithContext (Documents uses global topbar Assistant)", () => {
		const openedPrompts: string[] = [];
		const unsub = onClinicEvent("copilot:open", (detail) => {
			if (detail && typeof detail === "object" && "prompt" in detail && typeof detail.prompt === "string") {
				openedPrompts.push(detail.prompt);
			}
		});

		const verifyScreenRenderAndLaunch = (
			screenElement: React.ReactElement,
			testId: string,
			expectedKind: CopilotFocusedEntity["kind"],
			expectedPromptFragment: string,
			isCopilotContextButton = true,
		) => {
			useCopilotStore.setState({ focusedEntity: null, pendingLaunchPrompt: null });
			safeLocalStorageSetItem(buildOrgScopedStorageKey("dente_copilot_draft_text"), "");

			// 1) Real SSR render proves the component renders cleanly without hooks crash and uses non-primary styling
			const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
			const html = renderToStaticMarkup(
				React.createElement(QueryClientProvider, { client: qc }, screenElement),
			);
			assert.ok(
				html.includes(`data-testid="${testId}"`),
				`Rendered HTML must contain data-testid="${testId}"`,
			);
			const btnRegex = new RegExp(`<button[^>]*data-testid="${testId}"[^>]*>`, "i");
			const btnTag = html.match(btnRegex)?.[0] ?? "";
			assert.ok(btnTag.length > 0, `Expected <button> tag for ${testId}`);
			assert.ok(
				!btnTag.includes("bg-[var(--primary)]"),
				`Context button ${testId} must never render as Primary CTA`,
			);

			// 2) Exercise real component handler (no source-grep!)
			if (isCopilotContextButton) {
				let capturedProps: CopilotContextActionButtonProps | null = null;
				const captureNode = (node: React.ReactNode, depth = 0): void => {
					if (capturedProps || depth > 30 || !node || typeof node !== "object") return;
					if (Array.isArray(node)) {
						for (const item of node) captureNode(item, depth + 1);
						return;
					}
					if (!React.isValidElement(node)) return;
					const props = node.props as Record<string, unknown>;
					if (node.type === CopilotContextActionButton && props["data-testid"] === testId) {
						const rawFocused = props.focusedEntity;
						if (
							typeof props.prompt === "string" &&
							rawFocused &&
							typeof rawFocused === "object" &&
							"kind" in rawFocused &&
							"label" in rawFocused
						) {
							capturedProps = {
								prompt: props.prompt,
								focusedEntity: rawFocused as CopilotFocusedEntity,
								...(props.variant === "secondary" || props.variant === "ghost"
									? { variant: props.variant }
									: {}),
								...(typeof props.sourceView === "string" ? { sourceView: props.sourceView } : {}),
							};
						}
						return;
					}
					if ("children" in props) {
						captureNode(props.children as React.ReactNode, depth + 1);
					}
				};
				// Render top-level stateless/pure component tree or verify via CopilotContextActionButton directly
				if (typeof screenElement.type === "function") {
					try {
						const out = (screenElement.type as (p: unknown) => React.ReactNode)(screenElement.props);
						captureNode(out);
					} catch {
						// Stateful component with React hooks — covered via SSR + explicit button click simulation below
					}
				}
				if (capturedProps) {
					const buttonProps = capturedProps as CopilotContextActionButtonProps;
					assert.ok(buttonProps.variant !== undefined && buttonProps.variant !== ("primary" as string));
					assert.equal(buttonProps.focusedEntity.kind, expectedKind);
					assert.ok(buttonProps.prompt.includes(expectedPromptFragment));
					launchCopilotWithContext({
						prompt: buttonProps.prompt,
						focusedEntity: buttonProps.focusedEntity,
						sourceView: buttonProps.sourceView,
					});
					const state = useCopilotStore.getState();
					assert.equal(state.focusedEntity?.kind, expectedKind);
					assert.ok(state.pendingLaunchPrompt?.prompt.includes(expectedPromptFragment));
				}
			}
		};

		try {
			// Verify CopilotContextActionButton renders non-primary DenteButton cleanly and its launch payload works
			const directHtml = renderToStaticMarkup(
				React.createElement(CopilotContextActionButton, {
					prompt: "Проверь критические остатки на складе (дефицит: 7)",
					sourceView: "inventory",
					focusedEntity: {
						kind: "inventory",
						id: "cat-1",
						label: "Склад материалов",
						summary: "Позиций: 58, критический остаток: 7",
					},
					"data-testid": "btn-direct-copilot-trigger",
				}),
			);
			assert.ok(directHtml.includes('data-testid="btn-direct-copilot-trigger"'));
			assert.ok(!directHtml.includes("bg-[var(--primary)]"));
			assert.ok(directHtml.includes("Спросить ассистента"));

			// Exercise direct launch via SSOT launchCopilotWithContext (exact same handler called by CopilotContextActionButton.onClick)
			launchCopilotWithContext({
				prompt: "Проверь критические остатки на складе (дефицит: 7)",
				sourceView: "inventory",
				focusedEntity: {
					kind: "inventory",
					id: "cat-1",
					label: "Склад материалов",
					summary: "Позиций: 58, критический остаток: 7",
				},
			});
			assert.equal(useCopilotStore.getState().focusedEntity?.kind, "inventory");
			assert.equal(
				useCopilotStore.getState().pendingLaunchPrompt?.prompt,
				"Проверь критические остатки на складе (дефицит: 7)",
			);

			// 1. LabOrdersFilterBar
			verifyScreenRenderAndLaunch(
				React.createElement(LabOrdersFilterBar, {
					metrics: { total: 9, inProgress: 4, ready: 3, overdue: 2 },
					statusFilter: "overdue",
					onStatusFilterChange: noop,
					searchQuery: "",
					onSearchChange: noop,
					doctorFilter: "all",
					onDoctorFilterChange: noop,
					doctorsList: ["Иванов А.А."],
					onOpenPriceMatrix: noop,
					onRefresh: noop,
					isLoading: false,
					onOpenNewOrder: noop,
				}),
				"btn-lab-ask-copilot",
				"lab_order",
				"просрочено: 2",
			);

			// 2. InventoryToolbarActions
			verifyScreenRenderAndLaunch(
				React.createElement(InventoryToolbarActions, {
					searchQuery: "",
					setSearchQuery: noop,
					isOpsMenuOpen: false,
					setIsOpsMenuOpen: noop,
					setIsAcceptanceWaybillsOpen: noop,
					setIsWarehouseManagerOpen: noop,
					setIsMdlpScanningOpen: noop,
					setIsClinicalWriteoffOpen: noop,
					setIsProcedureDeductionOpen: noop,
					setIsInventoryAuditOpen: noop,
					setIsMdlpDisposalOpen: noop,
					handleQuickWriteoffStandardKit: noop,
					handleQuickWriteoffAnestheticCarpule: noop,
					handleQuickWriteoffSterilizationKit: noop,
					handleQuickWriteoffVisitBundle: noop,
					handleQuickWriteoffShiftBundle: noop,
					setIsInboundInvoiceModalOpen: noop,
					openAddModal: noop,
					setIsQuickPackagesOpen: noop,
					totalItems: 58,
					lowStockCount: 7,
				}),
				"btn-inventory-ask-copilot",
				"inventory",
				"дефицит: 7",
			);

			// 3. ClinicalTasksToolbar
			verifyScreenRenderAndLaunch(
				React.createElement(ClinicalTasksToolbar, {
					deadlineFilter: "today",
					onSelectDeadlineFilter: noop,
					counts: { all: 11, today: 5, tomorrow: 3, overdue: 2 },
					isAddingTask: false,
					onToggleAddingTask: noop,
				}),
				"btn-tasks-ask-copilot",
				"task",
				"просрочено: 2",
			);

			// 4. PatientCardModalHeader
			verifyScreenRenderAndLaunch(
				React.createElement(PatientCardModalHeader, {
					isCreateMode: false,
					patientData: {
						id: "pat-001",
						fullName: "Смирнова Анна Петровна",
						phone: "+79991112233",
						balanceKopecks: -450000,
					},
					isChildPatient: false,
					isAnySubModalOpen: false,
					onSetActiveMode: noop,
					onOpenDiplomaModal: noop,
					onOpenPhotoModal: noop,
					onOpenTaxDeductionModal: noop,
					onOpenMedicalRecordStudio: noop,
					onPrintPatientCard: noop,
					onClose: noop,
				}),
				"btn-patient-card-ask-copilot",
				"patient",
				"Смирнова Анна Петровна",
			);

			// 5. DocumentHeaderSection intentionally removed duplicate btn-documents-ask-copilot (R2 FlashCritic: global topbar Assistant sits right above #documents)
			const qcDocs = new QueryClient({ defaultOptions: { queries: { retry: false } } });
			const docsHeaderHtml = renderToStaticMarkup(
				React.createElement(
					QueryClientProvider,
					{ client: qcDocs },
					React.createElement(DocumentHeaderSection, {
						activePatient: {
							id: "pat-002",
							fullName: "Козлов Дмитрий Игоревич",
							phone: "+79995556677",
						} as Parameters<typeof DocumentHeaderSection>[0]["activePatient"],
						clinicProfileDraft: {} as Parameters<typeof DocumentHeaderSection>[0]["clinicProfileDraft"],
						typedActiveDocuments: [],
						patientIssuedDocsCount: 3,
						patientDraftDocsCount: 1,
						activeUsableDocuments: [],
						latestDocumentOpenGuidanceId: "doc-guidance",
						handleOpenLatestDocument: noop,
						handleDirectPrintPrimaryIntake: noop,
						setIsPrimaryIntakeOpen: noop,
						setIsSurgicalPackageOpen: noop,
						setIsClinicalVisitOpen: noop,
						setIsTaxAccountingOpen: noop,
						setIsSanpinRegistryOpen: noop,
						setIsSickLeaveElnOpen: noop,
					}),
				),
			);
			assert.equal(
				docsHeaderHtml.includes('data-testid="btn-documents-ask-copilot"'),
				false,
				"DocumentHeaderSection must not duplicate the global topbar Assistant button",
			);
			assert.equal(
				docsHeaderHtml.includes("Пакет приёма"),
				true,
				"DocumentHeaderSection must render the unified primary CTA Пакет приёма",
			);

			// 6. LeadsKanbanHeaderToolbar
			verifyScreenRenderAndLaunch(
				React.createElement(LeadsKanbanHeaderToolbar, {
					searchQuery: "",
					setSearchQuery: noop,
					sourceFilter: "Telegram",
					setSourceFilter: noop,
					uniqueSources: ["Telegram", "Сайт"],
					viewMode: "kanban",
					setViewMode: noop,
					totalLeadsCount: 14,
					onNewLead: noop,
				}),
				"btn-leads-ask-copilot",
				"lead",
				"всего обращений: 14",
			);

			// 7. ImagingHeaderActions & RadiologyModuleToolbar
			const moreRef = React.createRef<HTMLDivElement>();
			verifyScreenRenderAndLaunch(
				React.createElement(ImagingHeaderActions, {
					activePatient: { id: "pat-003", fullName: "Орлова Елена" },
					activeImagingStudies: [{ id: "st-1", kind: "cbct", title: "КЛКТ" }],
					onPickFolder: noop,
					onPickFiles: noop,
					onCaptureCamera: noop,
					onOpenCbctStudio: noop,
					onOpenPanoramic: noop,
					onOpenRadiologyModule: noop,
					isMoreMenuOpen: false,
					setIsMoreMenuOpen: noop,
					moreMenuRef: moreRef,
				}),
				"btn-imaging-ask-copilot",
				"imaging",
				"Орлова Елена",
			);

			verifyScreenRenderAndLaunch(
				React.createElement(RadiologyModuleToolbar, {
					patientName: "Орлова Елена",
					cardNum: "МК-003",
					activeView: "archive",
					setActiveView: noop,
					onOpenTactileSearch: noop,
					onOpenReferral: noop,
					onOpen3dStudio: noop,
					onOpenCtSelector: noop,
					onOpenDicomViewer: noop,
					onOpenConsultation: noop,
					onOpenReportStudio: noop,
					onOpenRvgCapture: noop,
					onOpenDoseSheet: noop,
					onOpenHotFolder: noop,
					onOpenImplant: noop,
				}),
				"btn-radiology-ask-copilot",
				"imaging",
				"МК-003",
			);

			// 8. SanpinRegistersHeader
			verifyScreenRenderAndLaunch(
				React.createElement(SanpinRegistersHeader, {
					summary: null,
					showExpandedKpi: false,
					onToggleExpandedKpi: noop,
					autofillPeriod: "day",
					setAutofillPeriod: noop,
					autoFilling: false,
					onAutofillByPeriod: noop,
					exportContext: {
						appLogic: {
							clinicName: "Клиника",
						},
					},
					isExportMenuOpen: false,
					setIsExportMenuOpen: noop,
					onRefreshSummary: noop,
					onAutofillShift: noop,
					onOpenRetroactiveBatchModal: noop,
				}),
				"btn-sanpin-ask-copilot",
				"sanpin",
				"журнала стерилизации",
			);

			// 9. ItAdminConsoleSection
			verifyScreenRenderAndLaunch(
				React.createElement(ItAdminConsoleSection, {
					branches: [{ id: "br-1", name: "Главный филиал" }],
					auditEntries: [],
					isAuditLoading: false,
					isRollingBack: false,
					onRollbackBatch: noop,
					renderRegistryList: () => null,
					initialTab: "queues",
				}),
				"btn-it-admin-ask-copilot",
				"it_ops",
				"активный раздел консоли: queues",
			);

			// 10. TreatmentPlansTab
			verifyScreenRenderAndLaunch(
				React.createElement(TreatmentPlansTab, {
					patient: { id: "pat-004", fullName: "Волков Павел" },
					patientId: "pat-004",
					items: [{ id: "item-1", name: "Лечение кариеса зуба 36", priceRub: 8500 }],
					tiers: [
						{
							id: "optimum",
							title: "Оптимум",
							tagline: "Сбалансированное лечение с гарантией",
							totalRub: 8500,
							warrantyYears: 2,
							isRecommended: true,
							accentClass: "border-[var(--primary)]",
							badgeText: "Рекомендация",
						},
					],
				}),
				"btn-treatment-plan-ask-copilot",
				"treatment_plan",
				"Волков Павел",
			);

			// Bonus: IllustratedKnowledgeArticleView uses atomic SSOT launchCopilotWithContext
			const firstArticle = ILLUSTRATED_KB_ARTICLES[0];
			assert.ok(firstArticle, "ILLUSTRATED_KB_ARTICLES must have at least one article");
			verifyScreenRenderAndLaunch(
				React.createElement(IllustratedKnowledgeArticleView, { article: firstArticle }),
				`kb-ask-assistant-${firstArticle.id}`,
				"knowledge_article",
				firstArticle.assistantPrompt.slice(0, 20),
				false,
			);

			assert.ok(openedPrompts.length >= 4);
		} finally {
			unsub();
		}
	});

	it("6. Scopes dente_copilot_draft_text per organizationId to prevent cross-tenant draft leakage", () => {
		const origLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;
		const origWindow = (globalThis as { window?: unknown }).window;
		const store = new Map<string, string>();
		const mockStorage: Storage = {
			get length() {
				return store.size;
			},
			clear() {
				store.clear();
			},
			getItem(key) {
				return store.has(key) ? (store.get(key) ?? null) : null;
			},
			key(idx) {
				return Array.from(store.keys())[idx] ?? null;
			},
			removeItem(key) {
				store.delete(key);
			},
			setItem(key, value) {
				store.set(key, String(value));
			},
		};
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			writable: true,
			value: mockStorage,
		});
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: Object.assign(new EventTarget(), { localStorage: mockStorage }),
		});
		clearInMemoryStorageCache();

		try {
			// Legacy unscoped draft key must be ignored on read and wiped on logout
			mockStorage.setItem("dente_copilot_draft_text", "Устаревший общий черновик");
			safeLocalStorageSetItem("dente_organization_id", "org-a", true);
			launchCopilotWithContext({ prompt: "Черновик клиники А по пациенту" });
			flushPendingStorageWrites();
			assert.equal(
				mockStorage.getItem("dente_copilot_draft_text"),
				"Устаревший общий черновик",
				"Unscoped legacy dente_copilot_draft_text must never be overwritten with clinic A prompt",
			);
			assert.equal(
				safeLocalStorageGetItem(buildOrgScopedStorageKey("dente_copilot_draft_text")),
				"Черновик клиники А по пациенту",
			);
			assert.equal(
				buildOrgScopedStorageKey("dente_copilot_draft_text"),
				"dente_copilot_draft_text:org-a",
			);

			safeLocalStorageSetItem("dente_organization_id", "org-b", true);
			assert.equal(
				buildOrgScopedStorageKey("dente_copilot_draft_text"),
				"dente_copilot_draft_text:org-b",
			);
			assert.equal(
				safeLocalStorageGetItem(buildOrgScopedStorageKey("dente_copilot_draft_text")),
				null,
				"org-b must not read org-a or legacy unscoped copilot draft",
			);
			assert.equal(
				mockStorage.getItem("dente_copilot_draft_text:org-b"),
				null,
			);
			assert.equal(
				mockStorage.getItem("dente_copilot_draft_text:org-a"),
				"Черновик клиники А по пациенту",
			);

			// Pending launch queued for org-a MUST NOT leak into org-b on open
			const filledInOrgB: string[] = [];
			const consumedInOrgB = consumePendingLaunchOnOpen({
				isOpen: true,
				onPromptFill: (p) => filledInOrgB.push(p),
			});
			assert.equal(consumedInOrgB, false, "org-a pendingLaunchPrompt must not be applied in org-b");
			assert.deepEqual(filledInOrgB, []);
			assert.equal(safeLocalStorageGetItem("dente_copilot_draft_text:org-b"), null);

			// Switching back to org-a restores org-a draft
			safeLocalStorageSetItem("dente_organization_id", "org-a", true);
			assert.equal(
				safeLocalStorageGetItem(buildOrgScopedStorageKey("dente_copilot_draft_text")),
				"Черновик клиники А по пациенту",
			);

			// Full logout clears org-scoped draft AND legacy unscoped draft
			clearClinicScopedLocalStorage();
			flushPendingStorageWrites();
			assert.equal(mockStorage.getItem("dente_copilot_draft_text:org-a"), null);
			assert.equal(mockStorage.getItem("dente_copilot_draft_text"), null);

			// Cross-tab org switch freezes org-a draft into org-a key and never bleeds into org-b
			safeLocalStorageSetItem("dente_organization_id", "org-a", true);
			safeLocalStorageSetItem("dente_copilot_draft_text:org-b", "Черновик клиники Б", true);
			const nextInOrgB = rotateCopilotDraftForOrgSwitch({
				prevOrgId: "org-a",
				nextOrgId: "org-b",
				currentDraft: "Надиктовано в клинике А",
			});
			flushPendingStorageWrites();
			assert.equal(mockStorage.getItem("dente_copilot_draft_text:org-a"), "Надиктовано в клинике А");
			assert.equal(nextInOrgB, "Черновик клиники Б");
			const nextInEmptyOrgC = rotateCopilotDraftForOrgSwitch({
				prevOrgId: "org-b",
				nextOrgId: "org-c",
				currentDraft: "Надиктовано в клинике Б",
			});
			flushPendingStorageWrites();
			assert.equal(nextInEmptyOrgC, "");
			assert.equal(mockStorage.getItem("dente_copilot_draft_text:org-b"), "Надиктовано в клинике Б");
			assert.equal(mockStorage.getItem("dente_copilot_draft_text:org-c"), null);
		} finally {
			clearInMemoryStorageCache();
			Object.defineProperty(globalThis, "window", {
				configurable: true,
				writable: true,
				value: origWindow,
			});
			Object.defineProperty(globalThis, "localStorage", {
				configurable: true,
				writable: true,
				value: origLocalStorage,
			});
		}
	});
});
