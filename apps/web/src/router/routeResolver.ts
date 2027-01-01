/**
 * apps/web/src/router/routeResolver.ts
 *
 * Единственный источник правды (SSOT) маршрутизации DENTE CRM.
 * Заменяет 18 веток `else if` в main.tsx и legacy standalone-токены маршрутизации в appRoutingHelpers.ts.
 * Обеспечивает работу единого каркаса `ClinicWorkspaceShell` + наложенных студий глубины depth = 1.
 */

import {
	parseStrictRublesToKopecks,
	type PrimaryWorkspaceView,
	type ResolvedClinicRoute,
	type TopLevelSurface,
	type WorkspaceOverlayStudio,
} from "@dental/shared";
import {
	publicPortalRouteFromHash,
	resolvePublicPortalCandidateHash,
} from "../lib/publicPortalRoute.js";
import { clientLogger } from "../services/logging/clientLogger.js";
import type { AppView } from "../utils/routeUtils.js";

interface LocationInput {
	readonly pathname?: string | undefined;
	readonly search?: string | undefined;
	readonly hash?: string | undefined;
}

const TRUTH_FLAGS = new Set(["1", "true", "yes", "studio", "direct", "open"]);

function safeDecodeSegment(raw: string): string {
	if (!raw.includes("%")) return raw;
	try {
		return decodeURIComponent(raw);
	} catch (err: unknown) {
		clientLogger.warn("[routeResolver] Malformed URI encoding in hash segment", {
			segment: raw.slice(0, 64),
			error: err instanceof Error ? err.message : String(err),
		});
		return raw;
	}
}

const KNOWN_PATIENT_SUBTABS = new Set([
	"overview",
	"card",
	"profile",
	"emk",
	"visits",
	"plans",
	"finance",
	"imaging",
	"documents",
	"files",
	"recalls",
	"settings",
]);

function extractTokenAndParams(rawSearch: string, rawHash: string): {
	token: string;
	params: URLSearchParams;
	hashRaw: string;
} {
	const cleanedHash = rawHash.startsWith("#") ? rawHash.slice(1) : rawHash;
	const qIndex = cleanedHash.indexOf("?");
	const aIndex = cleanedHash.indexOf("&");
	const splitAt = qIndex >= 0 ? qIndex : aIndex;

	const rawTokenPart = (splitAt >= 0 ? cleanedHash.slice(0, splitAt) : cleanedHash).replace(
		/^\/+/,
		"",
	);
	const slashIndex = rawTokenPart.indexOf("/");
	const token = (slashIndex >= 0 ? rawTokenPart.slice(0, slashIndex) : rawTokenPart).toLowerCase();
	const rawSubFromPath = slashIndex >= 0 ? rawTokenPart.slice(slashIndex + 1).replace(/\/+$/, "") : "";
	const decodedSubFromPath = rawSubFromPath ? safeDecodeSegment(rawSubFromPath) : "";
	const subFromPathLower = decodedSubFromPath.toLowerCase();

	const params = new URLSearchParams(rawSearch.startsWith("?") ? rawSearch.slice(1) : rawSearch);
	if (splitAt >= 0) {
		const hashQuery = cleanedHash.slice(splitAt + 1);
		const hp = new URLSearchParams(hashQuery);
		hp.forEach((value, key) => {
			params.set(key, value);
		});
	}
	if (decodedSubFromPath) {
		const isPatientsToken = token === "patients" || token === "patients-list";
		if (isPatientsToken) {
			const segments = decodedSubFromPath.split("/").filter(Boolean);
			const firstSeg = segments[0] ?? "";
			const firstLower = firstSeg.toLowerCase();
			if (segments.length >= 2 && !KNOWN_PATIENT_SUBTABS.has(firstLower)) {
				if (!params.has("patientId") && !params.has("patient_id") && !params.has("id")) {
					params.set("patientId", firstSeg);
				}
				if (!params.has("subTab")) {
					params.set("subTab", segments.slice(1).join("/").toLowerCase());
				}
			} else if (segments.length === 1 && !KNOWN_PATIENT_SUBTABS.has(firstLower)) {
				if (!params.has("patientId") && !params.has("patient_id") && !params.has("id")) {
					params.set("patientId", firstSeg);
				}
			} else if (!params.has("subTab")) {
				params.set("subTab", subFromPathLower);
			}
		} else if (!params.has("subTab")) {
			params.set("subTab", subFromPathLower);
		}
	}
	if (!params.has("appointmentId")) {
		const legacyAppointmentId = params.get("appointment_id")?.trim();
		if (legacyAppointmentId) {
			params.set("appointmentId", legacyAppointmentId);
		}
	}

	return { token, params, hashRaw: cleanedHash.toLowerCase() };
}

function isTruthyParam(params: URLSearchParams, ...keys: readonly string[]): boolean {
	for (const key of keys) {
		const val = params.get(key)?.trim().toLowerCase();
		if (val && TRUTH_FLAGS.has(val)) return true;
	}
	return false;
}

function getOptionalParam(params: URLSearchParams, ...keys: readonly string[]): string | undefined {
	for (const key of keys) {
		const val = params.get(key)?.trim();
		if (val) return val;
	}
	return undefined;
}

function parseOptionalInt(value: string | undefined): number | undefined {
	if (!value) return undefined;
	const parsed = Number.parseInt(value, 10);
	return Number.isFinite(parsed) ? parsed : undefined;
}

function resolvePrimaryViewFromToken(
	token: string,
	params: URLSearchParams,
): { view: PrimaryWorkspaceView; subTab?: string | undefined; entityId?: string | undefined } | null {
	const explicitTab = params.get("tab")?.trim().toLowerCase();
	const explicitView = params.get("view")?.trim().toLowerCase();
	const explicitStudio = params.get("studio")?.trim().toLowerCase();
	const stand = params.get("stand")?.trim().toLowerCase() || params.get("standalone")?.trim().toLowerCase();
	const labFlag = isTruthyParam(params, "lab", "dental_lab") ? "lab" : "";
	const execFlag = isTruthyParam(params, "executive_studio") ? "executive-studio" : "";
	const key = token || stand || explicitView || explicitTab || explicitStudio || labFlag || execFlag || "";
	const subTab = getOptionalParam(params, "subTab", "section");
	const entityId = getOptionalParam(params, "patientId", "patient_id", "id");

	switch (key) {
		case "":
		case "shift":
		case "today":
		case "smena":
		case "queue":
		case "shift-studio":
			return { view: "shift", subTab, entityId };
		case "schedule":
		case "calendar":
		case "appointments":
			return { view: "schedule", subTab, entityId };
		case "visit":
		case "visits":
		case "emk":
		case "chart":
		case "diary":
		case "soap":
		case "chairside":
			return { view: "visit", subTab, entityId };
		case "patients":
		case "patients-list":
			return { view: "patients", subTab, entityId };
		case "treatment-plans":
		case "treatment_plans":
		case "treatmentplans":
		case "treatment-plan":
		case "plans":
		case "pipeline":
		case "estimates":
		case "presenter":
		case "plan-presenter":
		case "treatment-studio":
			return { view: "treatment_plans", subTab, entityId };
		case "finance":
		case "billing":
		case "invoices":
		case "payments":
		case "reports":
			return { view: "finance", subTab, entityId };
		case "warehouse":
		case "inventory":
		case "stock":
		case "warehouse-studio":
		case "inventory-hub":
		case "warehouse-hub":
		case "mdlp":
			return { view: "warehouse", subTab: key === "mdlp" ? "mdlp" : subTab, entityId };
		// ROT-028: журналы стерилизации — AppView scanner под Primary warehouse;
		// App.tsx синк по subTab переводит его в AppView scanner (не inventory).
		case "scanner":
			return { view: "warehouse", subTab: "sterilization", entityId };
		case "lab":
		case "dental-lab":
		case "dental_lab":
		case "lab-orders":
		case "lab_orders":
		case "lab_order":
		case "lab_hub":
		case "ztl":
		case "lab-studio":
			return { view: "lab", subTab: subTab ?? (key === "lab_order" ? "new_order" : undefined), entityId };
		case "imaging":
		case "radiology":
		case "radiology-standalone":
		case "ct":
		case "cbct":
		case "visiograph":
		case "xray-viewer":
		case "study-viewer":
		case "3d-viewer":
			return { view: "imaging", subTab, entityId };
		case "documents":
		case "docs":
		case "docs-studio":
		case "documents-studio":
		case "contract":
		case "tax-certificate":
			return {
				view: "documents",
				subTab:
					key === "tax-certificate"
						? "tax_certificate"
						: key === "contract"
							? "contract"
							: subTab,
				entityId,
			};
		case "communications":
		case "chat":
		case "whatsapp":
		case "telegram":
		case "omnichannel":
			return { view: "communications", subTab, entityId };
		case "leads":
		case "crm":
		case "funnel":
			return { view: "leads", subTab, entityId };
		case "analytics":
		case "cmo":
		case "report":
		case "executive":
		case "executive-studio":
		case "clinic-analytics-studio":
		case "romi":
		case "roi":
		case "campaigns":
		case "cohorts":
		case "marketing-cohorts":
			return {
				view: "analytics",
				subTab:
					key === "cohorts" || key === "marketing-cohorts"
						? "cohorts"
						: key === "romi" || key === "roi"
							? "romi"
							: key === "campaigns"
								? "marketing"
								: key === "report"
									? (subTab ?? "reports")
									: subTab,
				entityId,
			};
		// ROT-028: точный #marketing — отдельный экран MarketingView (App.tsx синк
		// по subTab marketing_view или marketing:*); аналитика-секция marketing живёт на #analytics/marketing и #campaigns.
		case "marketing": {
			const cleanSubTab = subTab?.trim().toLowerCase();
			if (!cleanSubTab || cleanSubTab === "marketing_view") {
				return { view: "analytics", subTab: "marketing_view", entityId };
			}
			const normalizedMarketingSubTab = cleanSubTab.startsWith("marketing:")
				? cleanSubTab
				: `marketing:${cleanSubTab}`;
			return { view: "analytics", subTab: normalizedMarketingSubTab, entityId };
		}
		case "pricelist":
		case "prices":
		case "services-catalog":
		case "catalog":
			return { view: "pricelist", subTab: subTab ?? "prices", entityId };
		case "settings":
		case "access":
		case "rbac":
		case "roles":
		case "permissions":
		case "staff":
		case "doctors":
		case "hardware":
		case "equipment":
		case "sensor-gateway":
		case "hardware-studio":
		case "messengers":
		case "clinic":
			return {
				view: "settings",
				subTab:
					key === "access" || key === "rbac" || key === "roles" || key === "permissions"
						? "access"
						: key === "staff" || key === "doctors"
							? "staff"
							: key === "hardware" || key === "equipment" || key === "sensor-gateway" || key === "hardware-studio"
								? "hardware"
								: key === "messengers"
									? "messengers"
									: subTab ?? "clinic",
				entityId,
			};
		case "auth": {
			const cleanAuthSubTab = subTab?.trim().toLowerCase();
			if (cleanAuthSubTab === "accept-invite" || cleanAuthSubTab === "reset-password") {
				return { view: "shift", subTab: cleanAuthSubTab, entityId };
			}
			const safeReturnHash = sanitizeLocalReturnHash(
				getOptionalParam(params, "returnTo", "return_to"),
			);
			if (safeReturnHash) {
				const retExtracted = extractTokenAndParams("", safeReturnHash);
				if (retExtracted.token && retExtracted.token !== "auth") {
					const retStudio = resolveStudioOverlay(retExtracted.token, retExtracted.params);
					const retExplicitBase = getOptionalParam(retExtracted.params, "view");
					const retPrimary = retExplicitBase
						? resolvePrimaryViewFromToken(retExplicitBase.toLowerCase(), retExtracted.params)
						: resolvePrimaryViewFromToken(retExtracted.token, retExtracted.params);
					if (retPrimary || retStudio) {
						return {
							view: retPrimary?.view ?? retStudio?.preferredView ?? "shift",
							subTab: retPrimary?.subTab ?? getOptionalParam(retExtracted.params, "subTab") ?? subTab ?? "login",
							entityId:
								retPrimary?.entityId ??
								getOptionalParam(retExtracted.params, "patientId", "patient_id", "id") ??
								entityId,
						};
					}
				}
			}
			return { view: "shift", subTab: cleanAuthSubTab ?? "login", entityId };
		}
		default:
			return null;
	}
}

function resolveStudioOverlay(
	token: string,
	params: URLSearchParams,
): { studio: WorkspaceOverlayStudio; preferredView: PrimaryWorkspaceView } | null {
	const stand = (params.get("stand") || params.get("standalone") || "").trim().toLowerCase();
	const key = token || stand;
	const patientId = getOptionalParam(params, "patientId", "patient_id", "id");
	const patientName = getOptionalParam(params, "patientName", "patient_name");
	const visitId = getOptionalParam(params, "visitId", "visit_id");
	const toothFdi = parseOptionalInt(getOptionalParam(params, "toothFdi", "toothNumber", "tooth"));

	// 1. Patient Card
	if (
		key === "patient-card" ||
		key === "patient_card" ||
		key === "patient-profile" ||
		key === "edit-patient" ||
		key === "new-patient" ||
		isTruthyParam(params, "patientCard", "patient_card")
	) {
		return {
			preferredView: "patients",
			studio: {
				kind: "patient_card",
				patientId,
				initialTab: getOptionalParam(params, "patientTab", "initialTab", "subTab"),
				mode: key === "new-patient" ? "create" : key === "edit-patient" ? "edit" : "view",
			},
		};
	}

	// 2. Cashbox & Checkout
	if (
		key === "cashbox" ||
		key === "cashbox_ssot" ||
		key === "cash-register" ||
		key === "cash_register" ||
		key === "kassa" ||
		key === "cashier" ||
		key === "checkout" ||
		key === "payment" ||
		key === "fast-checkout" ||
		key === "quick-checkout" ||
		key === "bonus-payment" ||
		key === "cashbox-pay" ||
		key === "receipt" ||
		isTruthyParam(params, "cashbox", "cashbox_ssot", "checkout", "kassa", "cashier")
	) {
		const isCheckout =
			key === "checkout" ||
			key === "payment" ||
			key === "fast-checkout" ||
			key === "quick-checkout" ||
			key === "bonus-payment" ||
			key === "cashbox-pay" ||
			isTruthyParam(params, "checkout");
		const amountRubStr = getOptionalParam(params, "amountRub", "amount_rub", "amount", "totalDueRub");
		const parsedKopecks = amountRubStr ? parseStrictRublesToKopecks(amountRubStr) : null;
		return {
			preferredView: "finance",
			studio: {
				kind: "cashbox",
				mode: isCheckout ? "checkout" : "studio",
				patientId,
				patientName,
				invoiceId: getOptionalParam(params, "invoiceId", "invoice_id"),
				amountKopecks: parsedKopecks !== null && parsedKopecks >= 0 ? parsedKopecks : undefined,
				doctorName: getOptionalParam(params, "doctorFullName", "doctorName", "doctor"),
				serviceTitle: getOptionalParam(params, "serviceTitle", "service"),
			},
		};
	}

	// 3. Quick Booking
	if (
		key === "quick-booking" ||
		key === "quick_booking" ||
		key === "booking-drawer" ||
		isTruthyParam(params, "quickBooking", "quick_booking")
	) {
		return {
			preferredView: "schedule",
			studio: {
				kind: "quick_booking",
				patientId,
				slotIso: getOptionalParam(params, "startsAt"),
				chairId: getOptionalParam(params, "chairId"),
				doctorId: getOptionalParam(params, "doctorId", "doctorUserId"),
				emergency: isTruthyParam(params, "emergency", "cito"),
			},
		};
	}

	// 4. EMR / Outpatient Card
	if (
		key === "outpatient-card" ||
		key === "emk-card" ||
		key === "emr-record" ||
		key === "medical-record" ||
		isTruthyParam(params, "outpatient_card", "emr_record")
	) {
		return {
			preferredView: "visit",
			studio: {
				kind: "emr_record",
				patientId,
				visitId,
				initialTab: getOptionalParam(params, "emrTab", "initialTab", "subTab"),
			},
		};
	}

	// 5. Odontogram fullscreen
	if (
		key === "odontogram" ||
		key === "odontogram-fullscreen" ||
		key === "dental-formula" ||
		key === "formula-studio" ||
		isTruthyParam(params, "odontogram")
	) {
		const rawDentition = params.get("dentition");
		const dentitionMode: "adult" | "pediatric" | "mixed" =
			rawDentition === "pediatric" || rawDentition === "mixed" ? rawDentition : "adult";
		return {
			preferredView: "visit",
			studio: {
				kind: "odontogram_fullscreen",
				patientId,
				...(toothFdi !== undefined ? { toothFdi } : {}),
				dentitionMode,
			},
		};
	}

	// 6. Perio
	if (key === "perio" || key === "psr" || key === "periodontics" || isTruthyParam(params, "perio", "psr")) {
		return { preferredView: "visit", studio: { kind: "perio", patientId } };
	}

	// 7. Endodontics
	if (
		key === "endo" ||
		key === "endodontics" ||
		key === "root-canals" ||
		key === "rootcanal" ||
		key === "endo-studio" ||
		key === "endo-quickbar" ||
		isTruthyParam(params, "endo", "endodontics", "root_canals")
	) {
		return {
			preferredView: "visit",
			studio: {
				kind: "endo",
				patientId,
				toothFdi,
				quickbar: key === "endo-quickbar" || isTruthyParam(params, "quickbar"),
			},
		};
	}

	// 8. Surgery / Implantology
	if (
		key === "surgery" ||
		key === "implant" ||
		key === "implant-passport" ||
		key === "extraction" ||
		key === "resection" ||
		key === "sinus" ||
		isTruthyParam(params, "surgery", "implant")
	) {
		const scenario =
			key === "extraction"
				? "extraction"
				: key === "resection"
					? "resection_periostotomy"
					: key === "sinus"
						? "sinus_gbr"
						: "implant";
		return {
			preferredView: "visit",
			studio: {
				kind: "surgery",
				patientId,
				toothFdi,
				scenario,
				initialTab:
					key === "implant-passport" ||
					getOptionalParam(params, "initialTab", "subTab")?.toLowerCase() === "passport" ||
					isTruthyParam(params, "passport")
						? "passport"
						: "protocol",
			},
		};
	}

	// 9. Orthopedics / Crowns
	if (
		key === "orthopedics" ||
		key === "crowns" ||
		isTruthyParam(params, "orthopedics", "crowns")
	) {
		return { preferredView: "visit", studio: { kind: "orthopedics", patientId, toothFdi } };
	}

	// 10. Orthodontics
	if (
		key === "ortho" ||
		key === "orthodontics" ||
		key === "ortho-studio" ||
		key === "ortho-protocol" ||
		key === "ortho-inbox" ||
		isTruthyParam(params, "ortho", "orthodontics", "ortho-inbox")
	) {
		return {
			preferredView: "visit",
			studio: {
				kind: "orthodontics",
				patientId,
				...(key === "ortho-inbox" ||
				isTruthyParam(params, "ortho-inbox") ||
				getOptionalParam(params, "initialTab", "subTab")?.toLowerCase() === "remote_inbox"
					? { initialTab: "remote_inbox" as const }
					: {}),
			},
		};
	}

	// 10b. DSD 2.0 Smile Design
	if (key === "dsd" || key === "dsd2" || key === "smile-design" || isTruthyParam(params, "dsd", "dsd2", "smile-design")) {
		return { preferredView: "visit", studio: { kind: "dsd", patientId } };
	}

	// 10c. Gnathology & TMJ Studio
	if (key === "gnathology" || key === "tmj" || key === "vnchs" || isTruthyParam(params, "gnathology", "tmj")) {
		return { preferredView: "visit", studio: { kind: "gnathology", patientId } };
	}

	// 11. Hygiene
	if (
		key === "hygiene" ||
		key === "cleaning" ||
		key === "prophy" ||
		key === "hygiene-studio" ||
		isTruthyParam(params, "hygiene", "cleaning")
	) {
		return { preferredView: "visit", studio: { kind: "hygiene", patientId, visitId } };
	}

	// 12. Pediatric
	if (
		key === "pediatric" ||
		key === "children" ||
		key === "pediatric-studio" ||
		key === "diploma" ||
		key === "bravery-diploma" ||
		key === "pediatric-diploma" ||
		isTruthyParam(params, "pediatric", "children", "diploma", "bravery")
	) {
		const isDiploma =
			key.includes("diploma") || isTruthyParam(params, "diploma", "bravery");
		return {
			preferredView: "visit",
			studio: { kind: "pediatric", patientId, mode: isDiploma ? "diploma" : "dentition" },
		};
	}

	// 13. Photo protocol & DSD
	if (
		key === "photo" ||
		key === "photo-protocol" ||
		key === "photo-qr" ||
		isTruthyParam(params, "photo", "photo-protocol", "photo-qr")
	) {
		return {
			preferredView: "visit",
			studio: {
				kind: "photo_protocol",
				patientId,
				mode: key === "photo-qr" || isTruthyParam(params, "photo-qr") ? "qr" : "grid",
			},
		};
	}

	// 14. RVG capture
	if (
		key === "rvg-capture" ||
		key === "direct-rvg" ||
		key === "rvg-hardware" ||
		key === "rvg" ||
		key === "xray-capture" ||
		key === "visiograph" ||
		isTruthyParam(params, "rvg-capture", "direct-rvg", "rvg")
	) {
		return { preferredView: "imaging", studio: { kind: "rvg_capture", patientId, toothFdi } };
	}

	// 15. Shift close
	if (
		key === "shift-close" ||
		key === "shift-closing" ||
		key === "shift_close" ||
		key === "shift_closing" ||
		key === "z-report" ||
		isTruthyParam(params, "shift_close", "shift_closing", "z_report", "z-report")
	) {
		return {
			preferredView: "shift",
			studio: { kind: "shift_close", shiftId: getOptionalParam(params, "shiftId") },
		};
	}

	// 16. Copilot
	if (key === "copilot" || key === "ai-assistant" || isTruthyParam(params, "copilot")) {
		const rawTab = getOptionalParam(params, "copilotTab", "initialTab");
		return {
			preferredView: "visit",
			studio: {
				kind: "copilot",
				patientId,
				initialTab: rawTab === "actions" || rawTab === "memory" ? rawTab : "dialog",
			},
		};
	}

	// 17. Domain overlays (preserving clean navigation)
	if (key === "prescriptions" || key === "prescription" || key === "rx" || key === "prescription-studio" || isTruthyParam(params, "rx", "prescriptions", "prescription")) {
		return { preferredView: "visit", studio: { kind: "prescriptions", patientId } };
	}
	if (
		key === "recalls" ||
		key === "recall" ||
		key === "recall-candidates" ||
		key === "prophylaxis" ||
		key === "prevention" ||
		key === "recall-hub" ||
		isTruthyParam(params, "recalls")
	) {
		return { preferredView: "communications", studio: { kind: "recalls", patientId } };
	}
	if (key === "warranty" || key === "warranty-passport" || key === "warranty-studio" || isTruthyParam(params, "warranty", "warranty-passport", "warranty_passport")) {
		return { preferredView: "patients", studio: { kind: "warranty", patientId } };
	}
	if (key === "consents" || key === "consent" || key === "consent-studio" || isTruthyParam(params, "consents", "consent")) {
		return {
			preferredView: "documents",
			studio: { kind: "consents", patientId, docId: getOptionalParam(params, "docId") },
		};
	}
	if (key === "ukep" || key === "cryptopro" || isTruthyParam(params, "ukep", "cryptopro")) {
		return { preferredView: "documents", studio: { kind: "ukep", patientId } };
	}
	if (
		key === "egisz-certificates" ||
		key === "egisz_certificates" ||
		key === "certificates" ||
		isTruthyParam(params, "egisz-certificates", "egisz_certificates", "certificates")
	) {
		const sec = getOptionalParam(params, "section", "subTab");
		const section: "queue" | "tax_deduction" | "extracts" =
			sec === "tax_deduction" || sec === "extracts" || sec === "queue" ? sec : "queue";
		return { preferredView: "documents", studio: { kind: "egisz_certificates", section } };
	}
	if (key === "insurance" || key === "dms" || isTruthyParam(params, "insurance", "dms")) {
		return { preferredView: "finance", studio: { kind: "dms", patientId } };
	}
	if (key === "loyalty" || key === "bonuses" || key === "points" || key === "family-pool" || key === "loyalty-studio" || isTruthyParam(params, "loyalty", "bonuses")) {
		return { preferredView: "finance", studio: { kind: "loyalty", patientId } };
	}
	if (key === "sanpin" || key === "sterilization" || key === "autoclave" || key === "sterilizer" || isTruthyParam(params, "sanpin", "sterilization", "autoclave")) {
		const sanpinTab = getOptionalParam(params, "initialTab", "subTab")?.toLowerCase();
		return {
			preferredView: "warehouse",
			studio: {
				kind: "sanpin",
				initialTab: sanpinTab === "kraft" ? "kraft" : sanpinTab === "cleaning" ? "cleaning" : "autoclave",
			},
		};
	}
	if (key === "telephony" || key === "calls" || key === "softphone" || key === "incoming" || isTruthyParam(params, "telephony", "calls", "softphone", "incoming")) {
		return {
			preferredView: "communications",
			studio: { kind: "telephony", incoming: key === "incoming" || isTruthyParam(params, "incoming") },
		};
	}
	if (key === "knowledge_base" || key === "knowledge-base" || key === "help" || isTruthyParam(params, "knowledge_base", "knowledge-base", "help")) {
		return { preferredView: "shift", studio: { kind: "knowledge_base" } };
	}
	if (key === "waitlist-matches" || key === "waitlist_matches" || isTruthyParam(params, "waitlist-matches", "waitlist_matches")) {
		return { preferredView: "schedule", studio: { kind: "waitlist_matches" } };
	}
	if (key === "tomorrow-reminders" || key === "tomorrow_reminders" || key === "reminders" || isTruthyParam(params, "tomorrow-reminders", "reminders")) {
		return { preferredView: "schedule", studio: { kind: "tomorrow_reminders" } };
	}
	if (key === "clinical-bundles" || key === "diagnosis-packages" || key === "clinical_bundles" || isTruthyParam(params, "clinical-bundles", "clinical_bundles")) {
		return { preferredView: "visit", studio: { kind: "clinical_bundles" } };
	}
	if (
		key === "payroll" ||
		key === "doctor-payroll" ||
		key === "salary" ||
		key === "commissions" ||
		key === "executive-payroll" ||
		key === "doctor-payroll-report" ||
		isTruthyParam(params, "payroll", "doctor-payroll", "doctor_payroll", "executive_payroll")
	) {
		return { preferredView: "finance", studio: { kind: "doctor_payroll" } };
	}
	if (key === "booking" || key === "online-booking" || key === "public-booking" || key === "booking-studio" || isTruthyParam(params, "booking", "online_booking", "public_booking")) {
		return { preferredView: "leads", studio: { kind: "public_booking" } };
	}
	if (key === "demo-case" || key === "demo-cases" || key === "case-viewer" || key === "clinical-cases" || isTruthyParam(params, "demo_case", "demo-case")) {
		return { preferredView: "shift", studio: { kind: "demo_cases" } };
	}

	return null;
}

export function resolveClinicRoute(search = "", hash = ""): ResolvedClinicRoute {
	const { token, params } = extractTokenAndParams(search, hash);

	const studioMatch = resolveStudioOverlay(token, params);
	if (studioMatch) {
		const explicitBase = getOptionalParam(params, "view");
		const baseResolved = explicitBase ? resolvePrimaryViewFromToken(explicitBase.toLowerCase(), params) : null;
		return {
			view: baseResolved?.view ?? studioMatch.preferredView,
			subTab: baseResolved?.subTab ?? getOptionalParam(params, "subTab"),
			entityId: baseResolved?.entityId ?? getOptionalParam(params, "patientId", "patient_id", "id"),
			studio: studioMatch.studio,
		};
	}

	const primaryMatch = resolvePrimaryViewFromToken(token, params);
	if (primaryMatch) {
		return {
			view: primaryMatch.view,
			subTab: primaryMatch.subTab,
			entityId: primaryMatch.entityId,
			studio: null,
		};
	}

	return {
		view: "shift",
		subTab: undefined,
		entityId: getOptionalParam(params, "patientId", "patient_id"),
		studio: null,
	};
}

export function parseTopLevelSurface(location: LocationInput = {}): TopLevelSurface {
	const pathname = location.pathname ?? (typeof window !== "undefined" ? window.location.pathname : "/");
	const search = location.search ?? (typeof window !== "undefined" ? window.location.search : "");
	const hash = location.hash ?? (typeof window !== "undefined" ? window.location.hash : "");

	const candidateHash = resolvePublicPortalCandidateHash({ pathname, search, hash });

	const publicPortal = publicPortalRouteFromHash(candidateHash);
	if (publicPortal) {
		if (publicPortal.kind === "consent-sign") {
			return { surface: "public_portal", kind: "consent_sign", token: publicPortal.token };
		}
		if (publicPortal.kind === "kiosk") {
			return { surface: "aux_display", kind: "kiosk" };
		}
		if (publicPortal.kind === "booking" || publicPortal.kind === "embed-booking") {
			return {
				surface: "public_portal",
				kind: "booking",
				slug: publicPortal.organizationId ?? undefined,
			};
		}
		if (publicPortal.kind === "cabinet" || publicPortal.kind === "tgapp") {
			return {
				surface: "public_portal",
				kind: "patient_portal",
				slug: publicPortal.organizationId ?? undefined,
			};
		}
		if (
			publicPortal.kind === "lab-order" ||
			publicPortal.kind === "budget" ||
			publicPortal.kind === "photo-bridge" ||
			publicPortal.kind === "implant-passport"
		) {
			return {
				surface: "public_portal",
				kind: "patient_portal",
				token: publicPortal.token,
			};
		}
		return {
			surface: "public_portal",
			kind: "patient_portal",
			token: publicPortal.certificateNumber ?? undefined,
		};
	}

	if (pathname.startsWith("/consent-sign/")) {
		const token = pathname.slice("/consent-sign/".length).split("/")[0] || undefined;
		return { surface: "public_portal", kind: "consent_sign", token };
	}

	const { token, params } = extractTokenAndParams(search, hash);
	if (token === "cbct-tuner" || token === "cbct_tuner" || isTruthyParam(params, "cbct_tuner", "cbct-tuner")) {
		return { surface: "aux_display", kind: "cbct_tuner" };
	}
	if (token === "cbct" || token === "cbct-direct" || isTruthyParam(params, "cbct")) {
		return { surface: "aux_display", kind: "cbct_direct" };
	}
	if (
		pathname === "/reception-board" ||
		pathname === "/lounge-display" ||
		token === "reception-board" ||
		token === "lounge-display" ||
		token === "waiting-lounge" ||
		isTruthyParam(params, "reception-board", "reception_board")
	) {
		return { surface: "aux_display", kind: "reception_board" };
	}
	if (
		pathname === "/patient-kiosk" ||
		token === "patient-kiosk" ||
		isTruthyParam(params, "patient-kiosk", "patient_kiosk")
	) {
		return { surface: "aux_display", kind: "patient_kiosk" };
	}
	if (pathname === "/kiosk" || token === "kiosk" || isTruthyParam(params, "kiosk")) {
		return { surface: "aux_display", kind: "kiosk" };
	}

	return {
		surface: "clinic_workspace",
		route: resolveClinicRoute(search, hash),
	};
}

export function primaryViewToAppView(view: PrimaryWorkspaceView): AppView {
	switch (view) {
		case "treatment_plans":
			return "pipeline";
		case "warehouse":
			return "inventory";
		case "pricelist":
			return "settings";
		default:
			return view;
	}
}

/**
 * Единый канонический перевод ResolvedClinicRoute -> AppView (SSOT).
 * Устраняет split-brain между PrimaryWorkspaceView (warehouse/analytics) и
 * AppView-экранами (scanner/marketing) во всех подписчиках и routeUtils.viewFromHash.
 */
export function resolvedClinicRouteToAppView(resolved: ResolvedClinicRoute): AppView {
	if (
		resolved.view === "analytics" &&
		(resolved.subTab === "marketing_view" ||
			(typeof resolved.subTab === "string" && resolved.subTab.startsWith("marketing:")))
	) {
		return "marketing";
	}
	if (
		resolved.view === "warehouse" &&
		(resolved.subTab === "sterilization" || resolved.studio?.kind === "sanpin")
	) {
		return "scanner";
	}
	return primaryViewToAppView(resolved.view);
}

const ROUTE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NIL_ROUTE_UUID = "00000000-0000-0000-0000-000000000000";
const SAFE_ROUTE_ENTITY_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const UNSAFE_CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const UNSAFE_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;
const SENSITIVE_RETURN_QUERY_PARAMS = [
	"pair",
	"pair_pin",
	"pin",
	"token",
	"clinic_server",
	"returnTo",
	"return_to",
] as const;

const NON_RETURNABLE_AUTH_SUBROUTES = new Set([
	"login",
	"logout",
	"register",
	"demo",
	"topology",
	"accept-invite",
	"reset-password",
]);

export const AUTH_RETURN_TO_STORAGE_KEY = "dente_auth_return_to";

/**
 * Разбирает объединённые query-параметры из location.search и hash-query (hash имеет приоритет).
 */
export function extractClinicRouteQueryParams(rawSearch = "", rawHash = ""): URLSearchParams {
	return extractTokenAndParams(rawSearch, rawHash).params;
}

/**
 * Извлекает валидный ненулевой UUID пациента из search/hash (hash имеет приоритет).
 */
export function extractPatientIdFromLocation(rawSearch = "", rawHash = ""): string | null {
	const params = extractClinicRouteQueryParams(rawSearch, rawHash);
	const raw = params.get("patientId")?.trim() ?? "";
	if (!raw || raw.toLowerCase() === NIL_ROUTE_UUID || !ROUTE_UUID_RE.test(raw)) {
		return null;
	}
	return raw;
}

/**
 * Извлекает валидный идентификатор записи на приём из search/hash (hash имеет приоритет).
 */
export function extractAppointmentIdFromLocation(rawSearch = "", rawHash = ""): string | null {
	const params = extractClinicRouteQueryParams(rawSearch, rawHash);
	const raw = getOptionalParam(params, "appointmentId", "appointment_id") ?? "";
	if (!raw || raw.toLowerCase() === NIL_ROUTE_UUID || !SAFE_ROUTE_ENTITY_ID_RE.test(raw)) {
		return null;
	}
	return raw;
}

function isUnsafeReturnCandidate(candidate: string): boolean {
	return (
		UNSAFE_CONTROL_CHAR_RE.test(candidate) ||
		candidate.includes("\\") ||
		candidate.startsWith("//") ||
		candidate.startsWith("/\\") ||
		UNSAFE_SCHEME_RE.test(candidate)
	);
}

/**
 * Строго валидирует `returnTo` как безопасный локальный hash-маршрут DENTE CRM (0 open-redirect).
 * Проверяет итеративное декодирование (против двойного URL-кодирования `%252F%252F`, `/%5cevil.com`, `javascript%3A...`).
 */
export function sanitizeLocalReturnHash(raw: string | null | undefined): string | null {
	if (typeof raw !== "string") return null;
	const trimmed = raw.trim();
	if (!trimmed || trimmed.length > 1024) return null;
	if (UNSAFE_CONTROL_CHAR_RE.test(trimmed) || trimmed.includes("\\")) return null;

	let withoutHash = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;
	// If raw itself started with URL-encoded hash prefix (%23...), reject unnormalized double-encoded form unless safely decoded once.
	if (!withoutHash) return null;
	if (isUnsafeReturnCandidate(withoutHash)) return null;

	let decodedCheck = withoutHash;
	for (let depth = 0; depth < 3; depth += 1) {
		const nextDecoded = safeDecodeSegment(decodedCheck);
		if (nextDecoded === decodedCheck) break;
		decodedCheck = nextDecoded;
		const stripped = decodedCheck.startsWith("#") ? decodedCheck.slice(1) : decodedCheck;
		if (isUnsafeReturnCandidate(stripped) || stripped.includes("://")) {
			return null;
		}
	}
	const qIndex = withoutHash.indexOf("?");
	const pathPart = qIndex >= 0 ? withoutHash.slice(0, qIndex) : withoutHash;
	if (pathPart.includes("://") || pathPart.toLowerCase().includes("%5c")) return null;
	const decodedPath = safeDecodeSegment(pathPart);
	if (decodedPath.startsWith("//") || decodedPath.includes("\\") || decodedPath.includes("://")) {
		return null;
	}

	const normalizedHash = `#${withoutHash}`;
	const topLevel = parseTopLevelSurface({ pathname: "/", search: "", hash: normalizedHash });
	if (topLevel.surface !== "clinic_workspace") {
		return null;
	}
	const { token, params } = extractTokenAndParams("", normalizedHash);
	const firstSub = getOptionalParam(params, "subTab")?.toLowerCase() ?? "";
	if (
		!token ||
		token === "auth" ||
		NON_RETURNABLE_AUTH_SUBROUTES.has(token) ||
		(token === "auth" && NON_RETURNABLE_AUTH_SUBROUTES.has(firstSub))
	) {
		return null;
	}
	const hasValidPrimary = resolvePrimaryViewFromToken(token, params) !== null;
	const hasValidStudio = resolveStudioOverlay(token, params) !== null;
	if (!hasValidPrimary && !hasValidStudio) {
		return null;
	}

	if (qIndex < 0) {
		return normalizedHash;
	}
	const cleanParams = new URLSearchParams(withoutHash.slice(qIndex + 1));
	for (const key of SENSITIVE_RETURN_QUERY_PARAMS) {
		cleanParams.delete(key);
	}
	const cleanQuery = cleanParams.toString();
	return cleanQuery ? `#${pathPart}?${cleanQuery}` : `#${pathPart}`;
}

export function resolveAuthReturnToHash(rawSearch = "", rawHash = ""): string | null {
	const params = extractClinicRouteQueryParams(rawSearch, rawHash);
	return sanitizeLocalReturnHash(getOptionalParam(params, "returnTo", "return_to"));
}

/**
 * Сохраняет безопасный локальный deep-link перед редиректом на `#/auth/login`.
 * Привязывает запись к organizationId для защиты от кросс-тенантной утечки при смене клиники.
 */
export function saveAuthReturnTo(
	rawHash: string | null | undefined,
	organizationId?: string | null,
): string | null {
	const safeHash = sanitizeLocalReturnHash(rawHash);
	if (!safeHash) return null;
	if (typeof window === "undefined" || !window.sessionStorage) return safeHash;
	const cleanOrgId = typeof organizationId === "string" && organizationId.trim() ? organizationId.trim() : null;
	try {
		const payload = JSON.stringify({
			hash: safeHash,
			...(cleanOrgId ? { organizationId: cleanOrgId } : {}),
		});
		window.sessionStorage.setItem(AUTH_RETURN_TO_STORAGE_KEY, payload);
	} catch (err: unknown) {
		clientLogger.warn("[routeResolver] Failed to persist auth returnTo in sessionStorage", {
			error: err instanceof Error ? err.message : String(err),
		});
	}
	return safeHash;
}

/**
 * Однократно считывает и удаляет сохранённый deep-link после входа.
 * Fail-closed при несовпадении организации (защита от утечки patientId между клиниками).
 */
export function consumeAuthReturnTo(currentOrganizationId?: string | null): string | null {
	if (typeof window === "undefined" || !window.sessionStorage) return null;
	let raw: string | null = null;
	try {
		raw = window.sessionStorage.getItem(AUTH_RETURN_TO_STORAGE_KEY);
		if (raw !== null) {
			window.sessionStorage.removeItem(AUTH_RETURN_TO_STORAGE_KEY);
		}
	} catch (err: unknown) {
		clientLogger.warn("[routeResolver] Failed to read auth returnTo from sessionStorage", {
			error: err instanceof Error ? err.message : String(err),
		});
		return null;
	}
	if (!raw) return null;

	const cleanCurrentOrgId =
		typeof currentOrganizationId === "string" && currentOrganizationId.trim()
			? currentOrganizationId.trim()
			: null;

	if (raw.trim().startsWith("{")) {
		try {
			const parsed: unknown = JSON.parse(raw);
			if (typeof parsed !== "object" || parsed === null) return null;
			const savedHash = Reflect.get(parsed, "hash");
			const savedOrgId = Reflect.get(parsed, "organizationId");
			if (
				typeof savedOrgId === "string" &&
				savedOrgId.trim() &&
				savedOrgId.trim() !== cleanCurrentOrgId
			) {
				return null;
			}
			return typeof savedHash === "string" ? sanitizeLocalReturnHash(savedHash) : null;
		} catch (err: unknown) {
			clientLogger.warn("[routeResolver] Malformed auth returnTo payload discarded", {
				error: err instanceof Error ? err.message : String(err),
			});
			return null;
		}
	}

	return sanitizeLocalReturnHash(raw);
}

export function appViewToPrimaryView(view: AppView): PrimaryWorkspaceView {
	switch (view) {
		case "pipeline":
			return "treatment_plans";
		case "inventory":
			return "warehouse";
		case "scanner":
			return "warehouse";
		case "marketing":
			return "analytics";
		default:
			return view;
	}
}

export function buildClinicHashUrl(route: {
	readonly view: PrimaryWorkspaceView;
	readonly subTab?: string | undefined;
	readonly entityId?: string | undefined;
	readonly appointmentId?: string | undefined;
	readonly toothFdi?: number | undefined;
	readonly dentitionMode?: "adult" | "pediatric" | "mixed" | undefined;
	readonly studio?: WorkspaceOverlayStudio["kind"] | null | undefined;
	readonly returnView?: PrimaryWorkspaceView | AppView | undefined;
	readonly invoiceId?: string | undefined;
	readonly visitId?: string | undefined;
	readonly docId?: string | undefined;
	readonly shiftId?: string | undefined;
	readonly initialTab?: string | undefined;
	readonly amountRub?: number | undefined;
	readonly studioParams?: Readonly<Record<string, string | number | boolean | undefined>> | undefined;
}): string {
	const trimmedSubTab = route.subTab?.trim();
	const isMarketingRoute =
		!route.studio &&
		route.view === "analytics" &&
		(trimmedSubTab === "marketing_view" ||
			(typeof trimmedSubTab === "string" && trimmedSubTab.startsWith("marketing:")));
	const useSettingsPathSegment =
		!route.studio && route.view === "settings" && Boolean(trimmedSubTab);

	const hashBase = route.studio
		? `#${route.studio.replace(/_/g, "-")}`
		: isMarketingRoute
			? "#marketing"
			: useSettingsPathSegment
				? `#settings/${encodeURIComponent(trimmedSubTab ?? "")}`
				: `#${route.view.replace(/_/g, "-")}`;
	const params = new URLSearchParams();
	if (route.studio) {
		params.set("view", route.view);
		if (route.returnView) {
			params.set("returnView", route.returnView);
		}
	}
	if (isMarketingRoute && trimmedSubTab) {
		const normalizedMarketingSubTab =
			trimmedSubTab === "marketing_view"
				? ""
				: trimmedSubTab.replace(/^marketing:/, "").trim();
		if (normalizedMarketingSubTab && normalizedMarketingSubTab !== "marketing_view") {
			params.set("subTab", normalizedMarketingSubTab);
		}
	} else if (!useSettingsPathSegment && trimmedSubTab) {
		params.set("subTab", trimmedSubTab);
	}
	if (route.entityId) params.set("patientId", route.entityId);
	if (route.appointmentId?.trim()) params.set("appointmentId", route.appointmentId.trim());
	if (typeof route.toothFdi === "number" && Number.isFinite(route.toothFdi)) {
		params.set("tooth", String(route.toothFdi));
	}
	if (route.dentitionMode && route.dentitionMode !== "adult") {
		params.set("dentition", route.dentitionMode);
	}
	if (route.invoiceId) params.set("invoiceId", route.invoiceId);
	if (route.visitId) params.set("visitId", route.visitId);
	if (route.docId) params.set("docId", route.docId);
	if (route.shiftId) params.set("shiftId", route.shiftId);
	if (route.initialTab) params.set("initialTab", route.initialTab);
	if (typeof route.amountRub === "number" && Number.isFinite(route.amountRub)) {
		params.set("amountRub", String(route.amountRub));
	}
	if (route.studioParams) {
		for (const [k, v] of Object.entries(route.studioParams)) {
			if (v === undefined || v === "" || params.has(k)) continue;
			params.set(k, String(v));
		}
	}
	const qs = params.toString();
	return qs ? `${hashBase}?${qs}` : hashBase;
}

/**
 * Единая таблица query/hash-флагов, открывающих оркестрированную студию или оверлей.
 * Используется и при разборе URL, и при очистке в `clearStudioFromBrowserUrl`,
 * чтобы закрытая крестиком модалка не воскресала на F5 или `hashchange`.
 */
export const STUDIO_QUERY_FLAGS = [
	"patientCard",
	"patient_card",
	"cashbox",
	"cashbox_ssot",
	"checkout",
	"kassa",
	"cashier",
	"quickBooking",
	"quick_booking",
	"outpatient_card",
	"emr_record",
	"odontogram",
	"perio",
	"psr",
	"endo",
	"endodontics",
	"root_canals",
	"surgery",
	"implant",
	"orthopedics",
	"crowns",
	"ortho",
	"orthodontics",
	"ortho-inbox",
	"dsd",
	"dsd2",
	"smile-design",
	"gnathology",
	"tmj",
	"hygiene",
	"cleaning",
	"pediatric",
	"children",
	"diploma",
	"bravery",
	"photo",
	"photo-protocol",
	"photo-qr",
	"rvg-capture",
	"consent",
	"consents",
	"ukep",
	"cryptopro",
	"egisz",
	"remd",
	"semd",
	"certificates",
	"egisz-certificates",
	"egisz_certificates",
	"insurance",
	"dms",
	"loyalty",
	"bonuses",
	"sanpin",
	"sterilization",
	"autoclave",
	"telephony",
	"calls",
	"softphone",
	"incoming",
	"recalls",
	"rx",
	"prescriptions",
	"prescription",
	"warranty",
	"warranty-passport",
	"warranty_passport",
	"knowledge_base",
	"knowledge-base",
	"help",
	"waitlist-matches",
	"waitlist_matches",
	"tomorrow-reminders",
	"reminders",
	"clinical-bundles",
	"clinical_bundles",
	"payroll",
	"doctor-payroll",
	"doctor_payroll",
	"executive_payroll",
	"booking",
	"online_booking",
	"public_booking",
	"demo_case",
	"demo-case",
	"emergency",
	"antishock",
	"cbct",
	"wallet",
	"doctor_wallet",
	"doctor-wallet",
	"payout",
	"ct-selector",
	"ct_selector",
	"visiograph",
	"rvg",
	"direct-rvg",
	"imaging-export",
	"lab-create",
	"tooth-drawer",
	"tooth-card",
	"tasks",
	"clinical-tasks",
	"doctor-portal",
	"mobile-shift",
	"rapid-onboarding",
	"shift-journal",
	"shift-closing",
	"shift_close",
	"shift_closing",
	"z-report",
	"z_report",
	"zreport",
	"copilot",
	"stand",
	"standalone",
	"dental_lab",
	"executive_studio",
	"cito",
	"passport",
] as const;

/**
 * Транзитные параметры студий/оверлеев, очищаемые при закрытии модалки,
 * чтобы `invoiceId`, `amountRub`, `initialTab` и т.п. не протекали в следующую студию.
 * `visitId` сохраняется на базовом экране `#visit`, `chairId` — на `#schedule?freeSlots=1`.
 */
export const STUDIO_TRANSIENT_PARAMS = [
	"initialTab",
	"patientTab",
	"emrTab",
	"copilotTab",
	"invoiceId",
	"invoice_id",
	"visitId",
	"visit_id",
	"docId",
	"shiftId",
	"tooth",
	"toothFdi",
	"toothNumber",
	"dentition",
	"amountRub",
	"amount_rub",
	"doctorFullName",
	"doctorName",
	"doctor",
	"serviceTitle",
	"service",
	"startsAt",
	"chairId",
	"doctorId",
	"doctorUserId",
	"patientName",
	"patient_name",
	"returnView",
] as const;

/**
 * E3a (S2-1): параметры, удаляемые из URL при закрытии оркестрированной студии.
 * Алиас SSOT-таблицы `STUDIO_QUERY_FLAGS`.
 * Все прочие query- и hash-query-параметры (subTab, patientId, appointmentId, кастомные) сохраняются.
 */
export const EXTRA_URL_PARAMS_TO_CLEAR = STUDIO_QUERY_FLAGS;

function deleteTransientStudioParams(
	params: URLSearchParams,
	options: {
		readonly preserveVisitId: boolean;
		readonly preserveChairId: boolean;
	},
): void {
	for (const key of STUDIO_TRANSIENT_PARAMS) {
		if (options.preserveVisitId && (key === "visitId" || key === "visit_id")) continue;
		if (options.preserveChairId && key === "chairId") continue;
		params.delete(key);
	}
}

export function clearStudioFromBrowserUrl(fallbackView: PrimaryWorkspaceView = "shift"): void {
	if (typeof window === "undefined" || !window.location || !window.history?.replaceState) return;
	const pathname = window.location.pathname ?? "/";
	const rawSearch = window.location.search ?? "";
	const rawHash = window.location.hash ?? "";
	const current = resolveClinicRoute(rawSearch, rawHash);
	const combinedParams = extractTokenAndParams(rawSearch, rawHash).params;
	const explicitViewParam = getOptionalParam(combinedParams, "view");
	const returnViewParam = getOptionalParam(combinedParams, "returnView");
	const returnViewToken = returnViewParam?.toLowerCase();
	const returnViewResolved =
		!explicitViewParam &&
		current.studio &&
		returnViewToken &&
		returnViewToken !== "auth" &&
		returnViewToken !== "reset-password"
			? resolvePrimaryViewFromToken(returnViewToken, new URLSearchParams())
			: null;
	const effectiveRoute: ResolvedClinicRoute = returnViewResolved
		? {
				view: returnViewResolved.view,
				subTab: returnViewResolved.subTab,
				entityId: current.entityId,
				studio: null,
			}
		: current;
	const resolvedAppView = resolvedClinicRouteToAppView(effectiveRoute);
	const nextViewToken =
		resolvedAppView === "marketing"
			? "marketing"
			: (effectiveRoute.view || fallbackView).replace(/_/g, "-");

	// Точечная чистка search: удаляются флаги открытия и транзитные параметры студии.
	const searchParams = new URLSearchParams(rawSearch.startsWith("?") ? rawSearch.slice(1) : rawSearch);
	let hadStudioFlag = false;
	for (const key of STUDIO_QUERY_FLAGS) {
		if (searchParams.has(key)) hadStudioFlag = true;
		searchParams.delete(key);
	}

	// Hash-роутинг: "#<token>?<query>" — токен студии заменяется базовым/возвратным view,
	// query внутри hash парсится отдельно: целевые флаги, транзитные параметры и маркер `view` удаляются.
	const cleanedHash = rawHash.startsWith("#") ? rawHash.slice(1) : rawHash;
	const qIndex = cleanedHash.indexOf("?");
	const hashParams = new URLSearchParams(qIndex >= 0 ? cleanedHash.slice(qIndex + 1) : "");
	for (const key of STUDIO_QUERY_FLAGS) {
		if (hashParams.has(key)) hadStudioFlag = true;
		hashParams.delete(key);
	}
	hashParams.delete("view");

	const closingStudio = current.studio !== null || hadStudioFlag;
	const preserveVisitId = nextViewToken === "visit" || !closingStudio;
	const preserveChairId =
		nextViewToken === "schedule" &&
		(isTruthyParam(hashParams, "freeSlots", "free_slots") ||
			isTruthyParam(searchParams, "freeSlots", "free_slots"));
	deleteTransientStudioParams(searchParams, { preserveVisitId, preserveChairId });
	deleteTransientStudioParams(hashParams, { preserveVisitId, preserveChairId });

	if (
		effectiveRoute.entityId &&
		!hashParams.has("patientId") &&
		!hashParams.has("patient_id") &&
		!hashParams.has("id") &&
		!searchParams.has("patientId") &&
		!searchParams.has("patient_id") &&
		!searchParams.has("id")
	) {
		hashParams.set("patientId", effectiveRoute.entityId);
	}
	const appointmentIdFromUrl = getOptionalParam(combinedParams, "appointmentId", "appointment_id");
	if (
		appointmentIdFromUrl &&
		!hashParams.has("appointmentId") &&
		!hashParams.has("appointment_id") &&
		!searchParams.has("appointmentId") &&
		!searchParams.has("appointment_id")
	) {
		hashParams.set("appointmentId", appointmentIdFromUrl);
	}
	const normalizedSubTabForUrl =
		nextViewToken === "marketing" && effectiveRoute.subTab
			? effectiveRoute.subTab === "marketing_view"
				? undefined
				: effectiveRoute.subTab.replace(/^marketing:/, "")
			: effectiveRoute.subTab;
	if (nextViewToken === "marketing") {
		if (normalizedSubTabForUrl) {
			hashParams.set("subTab", normalizedSubTabForUrl);
		} else {
			hashParams.delete("subTab");
		}
	} else if (
		normalizedSubTabForUrl &&
		!hashParams.has("subTab") &&
		!searchParams.has("subTab")
	) {
		hashParams.set("subTab", normalizedSubTabForUrl);
	}
	const searchQs = searchParams.toString();
	const hashQs = hashParams.toString();

	const nextHash = `#${nextViewToken}${hashQs ? `?${hashQs}` : ""}`;
	window.history.replaceState(null, "", `${pathname}${searchQs ? `?${searchQs}` : ""}${nextHash}`);
}
