import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import {
	DentePrintEngine,
	type DentePrintStageSection,
} from "../../src/components/print/DentePrintEngine";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DENTE_CLINIC_TOKEN_KEY = "dente_clinic_token";
const DENTE_STAFF_TOKEN_KEY = "dente_staff_token";
const MOCK_CLINIC_TOKEN = "test-clinic-token-abc123";
const MOCK_STAFF_TOKEN = "test-staff-token-xyz789";

const REPO_ROOT = path.resolve(__dirname, "../../../..");
const BASE_URL = process.env.APP_BASE || "http://127.0.0.1:5173";
const PROOFS_DIR = path.join(REPO_ROOT, "docs/proofs/f11a-print-kit");
const SCRATCH_PDF_DIR = path.join(REPO_ROOT, "scratch/f11a-print-kit");

const MOCK_USER = {
	id: "user-1",
	orgId: "org-1",
	name: "Орлов Алексей Викторович",
	role: "owner",
	email: "orlov@dente.ru",
	active: true,
	pin: null,
};

const MOCK_PATIENT = {
	id: "pat-1",
	organizationId: "org-1",
	fullName: "Смирнова Елена Викторовна",
	phone: "+7 (999) 123-45-67",
	birthDate: "1989-04-12",
	balanceRub: 18500,
	status: "active",
	createdAt: "2026-01-10T10:00:00.000Z",
};

const MOCK_CLINIC_PROFILE = {
	id: "org-1",
	name: "Стоматологическая клиника ДЕНТЕ",
	legalName: "ООО «Стоматологическая клиника ДЕНТЕ»",
	address: "г. Москва, ул. Тверская, д. 12, стр. 2",
	phone: "+7 (495) 123-45-67",
	inn: "7710984521",
	medicalLicenseNumber: "ЛО41-01137-77/00645892",
	mode: "clinic",
	features: {
		hasInventoryModule: true,
		hasAnalyticsModule: true,
		hasMarketingModule: true,
		hasPayrollModule: true,
	},
};

const MOCK_DASHBOARD = {
	clinic: MOCK_CLINIC_PROFILE,
	clinicSettings: {
		profile: MOCK_CLINIC_PROFILE,
		chairs: [{ id: "c1", name: "Кресло 1", active: true }],
		doctors: [MOCK_USER],
		staff: [MOCK_USER],
	},
	staff: [MOCK_USER],
	patients: [MOCK_PATIENT],
	appointments: [],
	serviceCatalog: [],
	inventoryItems: [],
	shifts: [],
	scheduleSlots: [],
	waitlist: [],
	imagingStudies: [],
	todayStats: { revenue: 145000, appointments: 8, newPatients: 3 },
	notifications: [],
};

function make32ServiceStages(): DentePrintStageSection[] {
	return Array.from({ length: 4 }, (_, stageIdx) => ({
		stageNumber: stageIdx + 1,
		stageTitle: `Этап ${stageIdx + 1}. Комплексная клиническая реабилитация`,
		stageTiming: `${stageIdx + 1}-я неделя`,
		services: Array.from({ length: 8 }, (__, srvIdx) => ({
			toothOrArea: String(11 + srvIdx),
			name: `Клиническая процедура №${stageIdx * 8 + srvIdx + 1} (эндодонтическая и ортопедическая подготовка)`,
			timing: `${srvIdx + 1}-й визит`,
			priceKopecks: 450_000,
		})),
		stageTotalKopecks: 3_600_000,
	}));
}

function countPdfPages(pdfBuffer: Buffer): number {
	const raw = pdfBuffer.toString("latin1");
	const matches = raw.match(/\/Type\s*\/Page\b(?!s)/g);
	return matches ? matches.length : 0;
}

async function setupAppPage(
	page: Page,
	theme: "light" | "dark",
	viewport: { width: number; height: number },
): Promise<void> {
	await page.setViewportSize(viewport);
	await page.addInitScript(
		({ clinicKey, staffKey, clinicToken, staffToken, t }) => {
			localStorage.setItem(clinicKey, clinicToken);
			localStorage.setItem(staffKey, staffToken);
			localStorage.setItem("dente_theme", t);
			localStorage.setItem("dente_theme_mode", t);
			localStorage.setItem("dente_workspace_perspective", "owner");
			localStorage.setItem("dente_user_role", "owner");
			localStorage.setItem("dental-crm:onboarding:v1", JSON.stringify({ dismissed: true, step: "done" }));
			localStorage.setItem(
				"dental-crm:web-ui-preferences:v1",
				JSON.stringify({
					version: 1,
					uiLanguage: "ru",
					selectedWorkspaceRole: "owner",
					selectedSpecialty: "therapist",
					selectedPatientId: "pat-1",
					onboardingDismissed: true,
				}),
			);
			localStorage.setItem(
				"dente_ui_preferences_v1",
				JSON.stringify({ onboardingDismissed: true, theme: t }),
			);
			localStorage.setItem("dente_onboarding_completed", "true");
			localStorage.setItem("dente_offline_readiness_banner_dismissed_v1", "true");
			document.documentElement.setAttribute("data-theme", t);
			if (t === "dark") {
				document.documentElement.classList.add("dark");
				document.documentElement.classList.remove("light");
			} else {
				document.documentElement.classList.remove("dark");
				document.documentElement.classList.add("light");
			}
		},
		{
			clinicKey: DENTE_CLINIC_TOKEN_KEY,
			staffKey: DENTE_STAFF_TOKEN_KEY,
			clinicToken: MOCK_CLINIC_TOKEN,
			staffToken: MOCK_STAFF_TOKEN,
			t: theme,
		},
	);

	await page.route("**/api/**", async (route) => {
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify([]),
		});
	});
	await page.route("**/api/auth/user/me**", async (route) => {
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ user: MOCK_USER }),
		});
	});
	await page.route("**/api/dashboard**", async (route) => {
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify(MOCK_DASHBOARD),
		});
	});
	await page.route("**/api/settings/clinic/profile**", async (route) => {
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify(MOCK_CLINIC_PROFILE),
		});
	});
	await page.route("**/api/settings/preferences**", async (route) => {
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ theme, language: "ru" }),
		});
	});
	await page.route("**/api/patients**", async (route) => {
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify([MOCK_PATIENT]),
		});
	});
}

test.describe("Wave F11-A: DENTE Swiss Print Kit A4 — 4-State Visual Proof & PDF Verification", () => {
	test.beforeAll(() => {
		fs.mkdirSync(PROOFS_DIR, { recursive: true });
		fs.mkdirSync(SCRATCH_PDF_DIR, { recursive: true });
	});

	for (const scenario of [
		{
			name: "01_pc_light_1440x900.png",
			theme: "light" as const,
			viewport: { width: 1440, height: 900 },
		},
		{
			name: "02_pc_dark_1440x900.png",
			theme: "dark" as const,
			viewport: { width: 1440, height: 900 },
		},
		{
			name: "03_mob_light_390x844.png",
			theme: "light" as const,
			viewport: { width: 390, height: 844 },
		},
		{
			name: "04_mob_dark_390x844.png",
			theme: "dark" as const,
			viewport: { width: 390, height: 844 },
		},
	]) {
		test(`4-State A4 Preview Proof: ${scenario.name}`, async ({ page }) => {
			test.setTimeout(60_000);
			await setupAppPage(page, scenario.theme, scenario.viewport);
			await page.goto(`${BASE_URL}/#consents?patientId=pat-1`, { waitUntil: "domcontentloaded" });
			await page.evaluate((t) => {
				document.documentElement.setAttribute("data-theme", t);
				document.documentElement.classList.toggle("dark", t === "dark");
			}, scenario.theme);

			const modal = page.locator('[data-testid="consent-studio-modal"], [data-testid="documents-studio-modal"]');
			await expect(modal.first()).toBeVisible({ timeout: 25_000 });

			if (scenario.viewport.width <= 768) {
				const previewTab = page.getByRole("tab", { name: /Бланк А4/i }).or(
					page.locator("button, [role='tab']").filter({ hasText: /Бланк А4/i }),
				);
				if ((await previewTab.count()) > 0) {
					await previewTab.first().click();
				}
			}

			const sheet = page.locator('[data-testid="dente-a4-paper-sheet"]');
			await expect(sheet).toBeVisible({ timeout: 10_000 });

			const toast = page.locator('[data-testid="global-toast"]');
			if ((await toast.count()) > 0 && (await toast.first().isVisible())) {
				const overlapCheck = await page.evaluate(() => {
					const toastEl = document.querySelector('[data-testid="global-toast"]');
					const ctaEl = document.querySelector('[data-testid="btn-batch-sign-consents"]');
					const headerEl = document.querySelector(".dente-docs-studio-header");
					const tRect = toastEl?.getBoundingClientRect();
					const cRect = ctaEl?.getBoundingClientRect();
					const hRect = headerEl?.getBoundingClientRect();
					const intersects = (a: DOMRect | undefined, b: DOMRect | undefined): boolean => {
						if (!a || !b) return false;
						return !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
					};
					return {
						intersectsCta: intersects(tRect, cRect),
						intersectsHeader: intersects(tRect, hRect),
						toastTextClipped: toastEl ? toastEl.scrollHeight > toastEl.clientHeight + 4 : false,
					};
				});
				expect(overlapCheck.intersectsCta).toBe(false);
				expect(overlapCheck.intersectsHeader).toBe(false);
				expect(overlapCheck.toastTextClipped).toBe(false);
				await toast.first().waitFor({ state: "hidden", timeout: 6_000 }).catch(() => undefined);
			}

			const metrics = await page.evaluate(() => {
				const el = document.querySelector('[data-testid="dente-a4-paper-sheet"]');
				const area = document.querySelector(".dente-docs-preview-area");
				const footer = document.querySelector('[data-testid="documents-studio-footer"]');
				const sheetStyle = el ? window.getComputedStyle(el) : null;
				const areaStyle = area ? window.getComputedStyle(area) : null;
				return {
					sheetBg: sheetStyle?.backgroundColor ?? "",
					sheetColor: sheetStyle?.color ?? "",
					areaBg: areaStyle?.backgroundColor ?? "",
					footerHeight: footer ? footer.getBoundingClientRect().height : 0,
					overflowX: document.documentElement.scrollWidth - window.innerWidth,
					hasLeadingDotPhone: Boolean(el?.textContent?.includes("· Тел:") && !el.textContent.match(/\S+\s*·\s*Тел:/)),
				};
			});

			expect(metrics.sheetBg).toBe("rgb(255, 255, 255)");
			expect(metrics.areaBg).not.toBe("rgb(11, 17, 32)");
			expect(metrics.overflowX).toBeLessThanOrEqual(0);
			expect(metrics.hasLeadingDotPhone).toBe(false);
			if (scenario.viewport.width <= 768) {
				expect(metrics.footerHeight).toBeLessThanOrEqual(130);
			}

			await page.waitForTimeout(300);
			await page.screenshot({
				path: path.join(PROOFS_DIR, scenario.name),
				fullPage: false,
				animations: "disabled",
			});
		});
	}

	for (const theme of ["light", "dark"] as const) {
		test(`Playwright A4 PDF export from ${theme} mode renders white paper, zero double margins, 32 services across >=2 pages, repeating thead, and non-blocking ЧЕРНОВИК`, async ({
			page,
		}) => {
			const html = DentePrintEngine.buildTreatmentPlanHtml({
				clinicName: "ООО «Стоматологическая клиника ДЕНТЕ»",
				clinicAddress: "г. Москва, ул. Тверская, д. 12, стр. 2",
				clinicPhone: "+7 (495) 123-45-67",
				clinicInn: "7710984521",
				clinicLicense: "ЛО41-01137-77/00645892",
				patientName: "Смирнова Елена Викторовна",
				patientCardNumber: "МК-2026/0418",
				patientBirthDate: "12.04.1989",
				patientPhone: "+7 (999) 123-45-67",
				doctorName: "Орлов Алексей Викторович",
				planDate: "03.12.2026",
				diagnosisSummary: "K02.1 Кариес дентина, K04.5 Хронический апикальный периодонтит",
				stages: make32ServiceStages(),
				totalWithoutDiscountKopecks: 14_400_000,
				discountKopecks: 400_000,
				totalWithDiscountKopecks: 14_000_000,
				isDraft: true,
				verificationUrl: "https://dente.local/warranty/verify/demo-plan-32",
			});

			await page.setContent(html, { waitUntil: "load" });
			await page.evaluate((t) => {
				document.documentElement.setAttribute("data-theme", t);
				document.documentElement.classList.toggle("dark", t === "dark");
			}, theme);

			await page.emulateMedia({ media: "print" });

			const printGeometry = await page.evaluate(() => {
				const docSheet = document.querySelector(".dente-a4-doc");
				const thead = document.querySelector(".dente-print-table thead");
				const row = document.querySelector(".dente-print-table tbody tr");
				const watermark = document.querySelector(".dente-print-watermark");
				const content = document.querySelector(".dente-print-content");
				const bodyStyle = window.getComputedStyle(document.body);
				const sheetStyle = docSheet ? window.getComputedStyle(docSheet) : null;
				const theadStyle = thead ? window.getComputedStyle(thead) : null;
				const rowStyle = row ? window.getComputedStyle(row) : null;
				const watermarkStyle = watermark ? window.getComputedStyle(watermark) : null;
				const contentStyle = content ? window.getComputedStyle(content) : null;
				return {
					bodyBg: bodyStyle.backgroundColor,
					bodyColor: bodyStyle.color,
					sheetBg: sheetStyle?.backgroundColor ?? "",
					sheetColor: sheetStyle?.color ?? "",
					sheetPaddingTop: sheetStyle?.paddingTop ?? "",
					sheetPaddingLeft: sheetStyle?.paddingLeft ?? "",
					sheetHeightPx: docSheet ? docSheet.getBoundingClientRect().height : 0,
					theadDisplay: theadStyle?.display ?? "",
					rowBreakInside: rowStyle?.breakInside ?? "",
					watermarkText: watermark?.textContent?.trim() ?? "",
					watermarkZ: Number(watermarkStyle?.zIndex ?? "0"),
					contentZ: Number(contentStyle?.zIndex ?? "0"),
					rowCount: document.querySelectorAll(".dente-print-table tbody tr").length,
					hasSvgQr: Boolean(document.querySelector(".dente-print-qr-footer svg")),
				};
			});

			expect(printGeometry.bodyBg).toBe("rgb(255, 255, 255)");
			expect(printGeometry.sheetBg).toBe("rgb(255, 255, 255)");
			expect(printGeometry.sheetColor).toBe("rgb(17, 24, 39)");
			expect(printGeometry.sheetPaddingTop).toBe("0px");
			expect(printGeometry.sheetPaddingLeft).toBe("0px");
			expect(printGeometry.theadDisplay).toBe("table-header-group");
			expect(printGeometry.rowBreakInside).toBe("avoid");
			expect(printGeometry.watermarkText).toBe("ЧЕРНОВИК");
			expect(printGeometry.watermarkZ).toBeGreaterThanOrEqual(1);
			expect(printGeometry.contentZ).toBe(1);
			expect(printGeometry.rowCount).toBe(36);
			expect(printGeometry.sheetHeightPx).toBeGreaterThan(1122);
			expect(printGeometry.hasSvgQr).toBe(true);

			const pdfBuffer = await page.pdf({
				format: "A4",
				printBackground: true,
			});
			expect(pdfBuffer.subarray(0, 5).toString("utf8")).toBe("%PDF-");
			expect(pdfBuffer.byteLength).toBeGreaterThan(10_000);
			const pageCount = countPdfPages(pdfBuffer);
			expect(pageCount).toBeGreaterThanOrEqual(2);

			const pdfPath = path.join(SCRATCH_PDF_DIR, `treatment-plan-32-${theme}.pdf`);
			const proofPngPath = path.join(PROOFS_DIR, `05_multipage_draft_${theme}.png`);
			fs.writeFileSync(pdfPath, pdfBuffer);

			// Render ALL real Chromium PDF pages onto a Light/Dark preview backdrop
			// and verify page 2 contains the repeated thead & summary/signatures.
			const pyScript = [
				"import fitz, json, sys",
				"from PIL import Image, ImageDraw",
				"pdf_path, out_path, theme = sys.argv[1], sys.argv[2], sys.argv[3]",
				"doc = fitz.open(pdf_path)",
				"pages_text = [p.get_text('text') for p in doc]",
				"zoom = 1.45",
				"mat = fitz.Matrix(zoom, zoom)",
				"imgs = []",
				"for p in doc:",
				"    pix = p.get_pixmap(matrix=mat, alpha=False)",
				"    imgs.append(Image.frombytes('RGB', [pix.width, pix.height], pix.samples))",
				"gap = 28",
				"pad = 32",
				"bg = (12, 20, 18) if theme == 'dark' else (241, 245, 249)",
				"border = (45, 68, 63) if theme == 'dark' else (203, 213, 225)",
				"total_w = pad * 2 + sum(i.width for i in imgs) + gap * (len(imgs) - 1)",
				"total_h = pad * 2 + max(i.height for i in imgs)",
				"canvas = Image.new('RGB', (total_w, total_h), bg)",
				"draw = ImageDraw.Draw(canvas)",
				"x = pad",
				"for idx, im in enumerate(imgs):",
				"    draw.rectangle([x - 1, pad - 1, x + im.width, pad + im.height], outline=border, width=1)",
				"    canvas.paste(im, (x, pad))",
				"    x += im.width + gap",
				"canvas.save(out_path, format='PNG', optimize=True)",
				"print(json.dumps({'pages': len(doc), 'p1': pages_text[0], 'p2': pages_text[1] if len(pages_text) > 1 else ''}, ensure_ascii=False))",
			].join("\n");
			const rawJson = execFileSync("python", ["-c", pyScript, pdfPath, proofPngPath, theme], {
				encoding: "utf8",
			});
			const parsed = JSON.parse(rawJson) as { pages: number; p1: string; p2: string };
			expect(parsed.pages).toBeGreaterThanOrEqual(2);
			expect(parsed.p1).toContain("Клиническая процедура №1");
			expect(parsed.p2).toContain("Наименование процедуры");
			expect(parsed.p2).toContain("Стоимость");
			expect(parsed.p2).toContain("Этап 4");
		});
	}
});
