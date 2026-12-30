import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { EgiszBlankPermissionsWidget } from "../egiszModules/EgiszBlankPermissionsWidget";
import { EgiszAuditLogDrawer } from "../egiszModules/EgiszAuditLogDrawer";
import { EgiszRolePermissionsTable } from "../egiszModules/EgiszRolePermissionsTable";
import { EgiszSyncStatusBadge } from "../egiszModules/EgiszSyncStatusBadge";
import type { EgiszPermissionItem } from "../egiszModules/egiszWidgetTypes";

describe("EgiszBlankPermissionsWidget Component Rendering Tests", () => {
	it("renders EgiszSyncStatusBadge with clean tokens and text", () => {
		const html = renderToString(<EgiszSyncStatusBadge statusKind="ready" />);
		assert.ok(html.includes("Права проверены"));
		assert.ok(html.includes("data-testid=\"egisz-sync-status-badge\""));
	});

	it("renders EgiszRolePermissionsTable with permissions rows and toggles", () => {
		const sampleItems: EgiszPermissionItem[] = [
			{
				id: "perm-043",
				formCode: "043/у",
				fieldName: "Анамнез жизни и соматический статус",
				isExportAllowed: true,
				patientOptOutRespect: true,
				requiredStaffRole: "Врач-стоматолог",
			},
			{
				id: "perm-101",
				formCode: "101",
				fieldName: "Первичный осмотр",
				isExportAllowed: false,
				patientOptOutRespect: false,
				requiredStaffRole: "Главврач",
			},
		];

		const html = renderToString(
			<EgiszRolePermissionsTable
				items={sampleItems}
				updatingId={null}
				onTogglePermission={() => {}}
			/>,
		);

		assert.ok(html.includes("Медицинская карта стоматологического пациента"));
		assert.equal(html.includes("043/у"), false);
		assert.ok(html.includes("Выгрузка разрешена"));
		assert.ok(html.includes("Выгрузка отключена"));
		assert.ok(html.includes("Отказ пациента:"));
		assert.ok(html.includes("учитывается"));
		assert.ok(html.includes("не учитывается"));
	});

	it("renders EgiszAuditLogDrawer with honest empty state and provided synthetic entries", () => {
		const emptyHtml = renderToString(
			<EgiszAuditLogDrawer isOpen={true} onClose={() => {}} />,
		);
		assert.ok(emptyHtml.includes("Журнал выгрузки в РЭМД ЕГИСЗ"));
		assert.ok(emptyHtml.includes('data-testid="egisz-audit-log-empty"'));
		assert.equal(emptyHtml.includes("РЭМД-77-2026-"), false);
		assert.equal(emptyHtml.includes("Смирнов Алексей Петрович"), false);

		const html = renderToString(
			<EgiszAuditLogDrawer
				isOpen={true}
				onClose={() => {}}
				logs={[
					{
						id: "synth-log-1",
						timestamp: "12.10.2026 14:30",
						formTitle: "Медицинская карта стоматологического пациента",
						patientName: "Тестовый Пациент Один",
						doctorName: "Тестовый Врач",
						status: "Registered",
						regNumber: "SYNTH-REG-0001",
					},
				]}
			/>,
		);

		assert.ok(html.includes("Журнал выгрузки в РЭМД ЕГИСЗ"));
		assert.ok(html.includes("SYNTH-REG-0001"));
		assert.ok(html.includes("Зарегистрирован"));
		assert.ok(html.includes("Тестовый Пациент Один"));
		assert.equal(html.includes("РЭМД-77-2026-"), false);
		assert.equal(html.includes("Смирнов Алексей Петрович"), false);
	});

	it("renders EgiszBlankPermissionsWidget root container and header", () => {
		const html = renderToString(<EgiszBlankPermissionsWidget />);
		assert.ok(html.includes("data-testid=\"egisz-blank-permissions-widget\""));
		assert.ok(html.includes("Права доступа к бланкам РЭМД ЕГИСЗ"));
		assert.ok(html.includes("Журнал выгрузки"));
	});
});
