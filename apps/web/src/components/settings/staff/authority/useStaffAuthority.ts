import {
	type StaffAuthorityFlagKey,
	canSignMedicalRecords,
} from "@dental/shared";
import { useCallback, useMemo, useState } from "react";
import { useOptionalAppLogicContext } from "../../../../contexts/AppLogicContext";
import { isPlainRecord } from "../../../../lib/apiResponseHandler";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { settingsRequestRawResult } from "../../../../services/settingsApi";
import { showToast } from "../../../GlobalToast";
import { staffRoleTitle } from "../../settingsInviteRoles";
import {
	FLAG_TITLES,
	type Flags,
	type RowState,
	type SaveState,
	type StaffMemberLite,
	flagsFromMember,
} from "./authorityTypes";

function flagsFromRecord(raw: unknown): Flags {
	const rec = isPlainRecord(raw) ? raw : {};
	return {
		canSignMedicalRecords: Boolean(rec.canSignMedicalRecords),
		canManageMoney: Boolean(rec.canManageMoney),
		canManageImports: Boolean(rec.canManageImports),
	};
}

export function useStaffAuthority() {
	const appLogic = useOptionalAppLogicContext();
	const dashboardUnknown = isPlainRecord(appLogic) ? Reflect.get(appLogic, "dashboard") : undefined;
	const loadDashboardRaw = isPlainRecord(appLogic) ? Reflect.get(appLogic, "loadDashboard") : undefined;
	const loadDashboard = typeof loadDashboardRaw === "function" ? loadDashboardRaw : undefined;

	const clinicSettings = isPlainRecord(dashboardUnknown)
		? Reflect.get(dashboardUnknown, "clinicSettings")
		: undefined;
	const rawStaff = isPlainRecord(clinicSettings) ? Reflect.get(clinicSettings, "staff") : undefined;
	const staff: StaffMemberLite[] = Array.isArray(rawStaff) ? rawStaff : [];

	const [overrides, setOverrides] = useState<Record<string, { roleDerived: Flags; grants: Flags; effective: Flags; role: string }>>({});
	const [save, setSave] = useState<SaveState>({ kind: "idle" });

	const rows: RowState[] = useMemo(() => {
		const result: RowState[] = [];
		const seen = new Set<string>();
		for (const member of staff) {
			const id = typeof member.id === "string" ? member.id : "";
			if (!id || seen.has(id) || member.active === false) continue;
			seen.add(id);
			const nameRaw = typeof member.fullName === "string" ? member.fullName.trim() : "";
			const name = nameRaw.length > 0 ? nameRaw : id;
			const role = String(member.role ?? "");
			const fromDash = flagsFromMember(member);
			const ov = overrides[id];
			result.push({
				staffId: id,
				name,
				role: ov?.role ?? role,
				roleDerived: ov?.roleDerived ?? fromDash,
				effective: ov?.effective ?? fromDash,
				grants: ov?.grants ?? null,
			});
		}
		result.sort((a, b) => a.name.localeCompare(b.name, "ru"));
		return result;
	}, [staff, overrides]);

	const setFlag = useCallback(async (row: RowState, flag: StaffAuthorityFlagKey, nextValue: boolean) => {
		if (!nextValue && row.roleDerived[flag]) {
			const msg = `Полномочие «${FLAG_TITLES[flag]}» даёт роль «${staffRoleTitle(row.role)}». Измените роль в карточке сотрудника.`;
			setSave({ kind: "failed", message: msg });
			showToast(msg, "warning");
			return;
		}
		if (flag === "canSignMedicalRecords" && nextValue && !canSignMedicalRecords(row.role)) {
			const msg = `Полномочие «${FLAG_TITLES[flag]}» доступно только врачам.`;
			setSave({ kind: "failed", message: msg });
			showToast(msg, "error");
			return;
		}
		if (row.effective[flag] === nextValue) return;

		setSave({ kind: "saving", staffId: row.staffId, flag });
		try {
			const res = await settingsRequestRawResult(
				"PUT",
				`/api/settings/staff/${encodeURIComponent(row.staffId)}/authority`,
				{ [flag]: nextValue },
			);
			if (!res.ok) {
				showToast("Не удалось сохранить полномочие", "error");
				return;
			}
			const json = isPlainRecord(res.data) ? res.data : null;
			const authNode = json && isPlainRecord(json.authority) ? json.authority : null;
			if (authNode) {
				const roleVal = json && typeof json.role === "string" ? json.role : row.role;
				setOverrides((prev) => ({
					...prev,
					[row.staffId]: {
						roleDerived: flagsFromRecord(authNode.roleDerived),
						grants: flagsFromRecord(authNode.grants),
						effective: flagsFromRecord(authNode.effective),
						role: roleVal,
					},
				}));
			}
			showToast(`Полномочие «${FLAG_TITLES[flag]}» обновлено`, "success");
			if (loadDashboard) void Promise.resolve(loadDashboard());
		} catch (err: unknown) {
			clientLogger.warn("[useStaffAuthority] Failed to update authority", err);
			showToast("Ошибка связи с сервером", "error");
		} finally {
			setSave({ kind: "idle" });
		}
	}, [loadDashboard]);

	return { rows, save, setFlag };
}
