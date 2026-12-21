/**
 * neonP0HonestIoAndSidebar.test.tsx — 6Г tests for:
 * 1. DSD & Gnathology anti-hardcode pricing (serviceCatalog vs honest 0 in prod vs demo mode).
 * 2. prescriptionApiClient.fetchPatientPrescriptions honest error throwing on !res.ok (8bi).
 * 3. SidebarNavList active highlight on #marketing / #romi / #campaigns (marks Marketing, not Analytics).
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ServiceCatalogItem } from "@dental/shared";
import { setRuntimeDemoMode } from "../../../lib/demoMode";
import { resolveDsdVeneerPricing } from "../Dsd2StudioModal";
import { resolveGnathoSplintFeeKopecks } from "../../gnathology/GnathoTmjStudioModal";
import { fetchPatientPrescriptions } from "../../prescriptions/prescriptionApiClient";
import { SidebarNavList } from "../../../workspaceShellModules/SidebarNavList";
import { appViews, viewFromHash } from "../../../utils/routeUtils";

afterEach(() => {
	setRuntimeDemoMode(null);
});

describe("Neon P0 Honest I/O, Anti-Hardcode & Marketing Sidebar Active State (6Г)", () => {
	it("1. resolveDsdVeneerPricing returns 0 in prod without matching pricelist item, reads serviceCatalog when configured, and restricts defaults to demo mode", () => {
		const prodEmpty = resolveDsdVeneerPricing(undefined, false);
		assert.deepEqual(prodEmpty, { unitPriceKopecks: 0, estimatedTotalKopecks: 0 });

		const catalog: ServiceCatalogItem[] = [
			{
				id: "srv-veneer-1",
				organizationId: "01945000-0000-7000-8000-000000000001",
				code: "ORT-101",
				title: "Керамический винир E.max",
				aliases: [],
				category: "prosthetics",
				specialty: "orthopedist",
				basePriceRub: 42000,
				basePriceKopecks: 4_200_000,
				priceKopecks: 4_200_000,
				durationMinutes: 60,
				taxDeductible: true,
				active: true,
			},
		];
		const fromCatalog = resolveDsdVeneerPricing(catalog, false);
		assert.deepEqual(fromCatalog, {
			unitPriceKopecks: 4_200_000,
			estimatedTotalKopecks: 25_200_000,
		});

		const demoFallback = resolveDsdVeneerPricing(undefined, true);
		assert.deepEqual(demoFallback, {
			unitPriceKopecks: 3_500_000,
			estimatedTotalKopecks: 21_000_000,
		});
	});

	it("2. resolveGnathoSplintFeeKopecks never hardcodes 2_800_000 in prod without pricelist match", () => {
		assert.equal(resolveGnathoSplintFeeKopecks(undefined, "michigan", false), 0);
		assert.equal(resolveGnathoSplintFeeKopecks(undefined, null, true), 0);
		assert.equal(resolveGnathoSplintFeeKopecks(undefined, "michigan", true), 2_800_000);

		const catalog: ServiceCatalogItem[] = [
			{
				id: "srv-splint-1",
				organizationId: "01945000-0000-7000-8000-000000000001",
				code: "GNT-01",
				title: "Окклюзионная мичиганская шина",
				aliases: [],
				category: "prosthetics",
				specialty: "orthopedist",
				basePriceRub: 31500,
				basePriceKopecks: 3_150_000,
				priceKopecks: 3_150_000,
				durationMinutes: 45,
				taxDeductible: true,
				active: true,
			},
		];
		assert.equal(resolveGnathoSplintFeeKopecks(catalog, "michigan", false), 3_150_000);
	});

	it("3. fetchPatientPrescriptions throws honest Error on !res.ok instead of swallowing []", async () => {
		const originalFetch = globalThis.fetch;
		try {
			globalThis.fetch = (async () =>
				new Response(JSON.stringify({ message: "Сессия истекла" }), {
					status: 401,
					statusText: "Unauthorized",
				})) as typeof fetch;

			await assert.rejects(
				() => fetchPatientPrescriptions("pat-123"),
				(err: unknown) => err instanceof Error && err.message.includes("Сессия истекла"),
			);

			globalThis.fetch = (async () =>
				new Response(JSON.stringify({ prescriptions: [{ id: "rx-1" }] }), { status: 200 })) as typeof fetch;
			const okRows = await fetchPatientPrescriptions("pat-123");
			assert.equal(okRows.length, 1);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("4. SidebarNavList highlights Маркетинг (not Аналитика) when hash is #marketing / #romi / #campaigns", () => {
		for (const hash of ["#marketing", "#romi", "#campaigns"]) {
			const html = renderToStaticMarkup(
				<SidebarNavList
					allowedViews={[...appViews]}
					currentView="analytics"
					locationHash={hash}
					reorderItemsCount={0}
				/>,
			);
			assert.ok(
				/<a[^>]*class="nav-item active"[^>]*href="#marketing"/.test(html) ||
					/<a[^>]*href="#marketing"[^>]*aria-current="page"/.test(html),
				`Sidebar must mark #marketing active on ${hash}`,
			);
			assert.equal(
				/<a[^>]*class="nav-item active"[^>]*href="#analytics"/.test(html),
				false,
				`Sidebar must NOT mark #analytics active on ${hash}`,
			);
		}
	});

	it("5. SidebarNavList highlights exactly one item across all workspace hashes (never #visit + #documents together)", () => {
		const hashes: Array<[string, string]> = [
			["#shift", "#shift"],
			["#schedule", "#schedule"],
			["#patients", "#patients"],
			["#pipeline", "#pipeline"],
			["#imaging", "#imaging"],
			["#visit", "#visit"],
			["#visit?patientId=pat-1", "#visit"],
			["#visit/emk", "#visit"],
			["#outpatient-card", "#visit"],
			["#documents", "#documents"],
			["#finance", "#finance"],
			["#analytics", "#analytics"],
			["#marketing", "#marketing"],
			["#communications", "#communications"],
			["#inventory", "#inventory"],
			["#lab", "#lab"],
			["#scanner", "#scanner"],
			["#leads", "#leads"],
			["#settings/clinic", "#settings"],
			["#pricelist", "#settings"],
		];
		for (const [hash, expectedHref] of hashes) {
			const resolvedView = viewFromHash(hash);
			const html = renderToStaticMarkup(
				<SidebarNavList
					allowedViews={[...appViews]}
					currentView={resolvedView}
					locationHash={hash}
					reorderItemsCount={0}
				/>,
			);
			const activeHrefs = [...html.matchAll(/class="nav-item active"[^>]*href="([^"]+)"/g)].map(
				(match) => match[1],
			);
			const currentHrefs = [...html.matchAll(/href="([^"]+)"[^>]*aria-current="page"/g)].map(
				(match) => match[1],
			);
			assert.deepEqual(
				activeHrefs,
				[expectedHref],
				`Expected exactly [${expectedHref}] active for ${hash}, got ${JSON.stringify(activeHrefs)}`,
			);
			assert.deepEqual(
				currentHrefs,
				[expectedHref],
				`Expected exactly [${expectedHref}] aria-current="page" for ${hash}, got ${JSON.stringify(currentHrefs)}`,
			);
		}
	});
});
