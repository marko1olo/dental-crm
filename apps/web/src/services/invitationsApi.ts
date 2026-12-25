/**
 * invitationsApi.ts — HTTP-клиент управления приглашениями сотрудников (08X Зона #1).
 *
 * Все 4 экспортируемые функции напрямую вызываются в живом смонтированном UI:
 * - `inspectInviteApi` -> `useAcceptInvite.ts` (`AcceptInvite.tsx`)
 * - `listPendingInvitesApi` -> `useInviteStaffForm.ts` (`InviteStaffCard.tsx`)
 * - `revokeInviteApi` -> `useInviteStaffForm.ts` (`InviteStaffCard.tsx`)
 * - `reissueInviteApi` -> `useInviteStaffForm.ts` (`InviteStaffCard.tsx`)
 *
 * Принятие инвайта (`POST /api/auth/invites/accept`) идёт строго через канонический
 * `acceptInviteApi` из `authApi.ts` (0 дублей реализации).
 */

import { generateUuidV7 } from "@dental/shared";
import { z } from "zod";
import {
	HttpResponseError,
	isPlainRecord,
	parseJsonEnvelope,
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../lib/denteRequestHeaders";
import { resolveApiUrl } from "../lib/resolveApiUrl";

export type PendingInviteStatus = "pending" | "accepted" | "revoked" | "expired";

const pendingInviteItemSchema = z.object({
	id: z.string().min(1),
	email: z.string().min(1),
	role: z.string().min(1),
	status: z.enum(["pending", "accepted", "revoked", "expired"]),
	expiresAt: z.string().min(1),
	createdAt: z.string().min(1),
});

export type PendingInviteDto = z.infer<typeof pendingInviteItemSchema>;

const listInvitesResponseSchema = z.object({
	ok: z.boolean(),
	invites: z.array(pendingInviteItemSchema),
});

const revokeInviteResponseSchema = z.object({
	ok: z.boolean(),
	id: z.string().min(1),
	status: z.literal("revoked"),
	alreadyRevoked: z.boolean().optional(),
});

const reissueInviteResponseSchema = z.object({
	ok: z.boolean(),
	inviteLink: z.string().min(1),
	invite: pendingInviteItemSchema,
});

export type InvitePreviewStatus =
	| "valid"
	| "expired"
	| "revoked"
	| "accepted"
	| "not_found";

export interface InvitePreviewResult {
	readonly status: InvitePreviewStatus;
	readonly clinicName: string | null;
	readonly role: string | null;
	readonly email: string | null;
	readonly expiresAt: string | null;
	readonly message: string | null;
}

const previewPayloadSchema = z.object({
	status: z.enum(["valid", "expired", "revoked", "accepted", "not_found"]),
	clinicName: z.string().nullable().optional(),
	role: z.string().nullable().optional(),
	email: z.string().nullable().optional(),
	expiresAt: z.string().nullable().optional(),
	message: z.string().nullable().optional(),
});

function buildInviteMutationHeaders(): Record<string, string> {
	return denteClinicalMutationHeaders({
		"Content-Type": "application/json",
		Accept: "application/json",
		"Idempotency-Key": generateUuidV7(),
	});
}

export async function inspectInviteApi(
	token: string,
	signal?: AbortSignal | undefined,
): Promise<InvitePreviewResult> {
	const encoded = encodeURIComponent(token.trim());
	const res = await fetch(
		resolveApiUrl(`/api/auth/invites/preview?token=${encoded}`),
		{
			method: "GET",
			headers: { Accept: "application/json" },
			...(signal ? { signal } : {}),
		},
	);

	// Ожидаемые терминальные статусы приглашения (404/409/410) возвращают структурированный JSON.
	if (
		res.status >= 500 ||
		(res.status !== 200 &&
			res.status !== 400 &&
			res.status !== 404 &&
			res.status !== 409 &&
			res.status !== 410)
	) {
		const msg = await readApiErrorMessage(
			res,
			"Не удалось проверить ссылку приглашения",
		);
		throw new HttpResponseError(msg, res.status);
	}

	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	const candidate = isPlainRecord(unwrapped)
		? unwrapped
		: isPlainRecord(raw)
			? raw
			: null;
	const parsed = previewPayloadSchema.safeParse(candidate);
	if (!parsed.success) {
		throw new HttpResponseError(
			"Сервер вернул некорректный статус приглашения",
			res.status,
		);
	}

	return {
		status: parsed.data.status,
		clinicName: parsed.data.clinicName ?? null,
		role: parsed.data.role ?? null,
		email: parsed.data.email ?? null,
		expiresAt: parsed.data.expiresAt ?? null,
		message: parsed.data.message ?? null,
	};
}

export async function listPendingInvitesApi(
	signal?: AbortSignal | undefined,
): Promise<PendingInviteDto[]> {
	const res = await fetch(resolveApiUrl("/api/auth/invites"), {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		...(signal ? { signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(
			res,
			"Не удалось загрузить ожидающие приглашения",
		);
		throw new HttpResponseError(msg, res.status);
	}
	const parsed = await parseJsonEnvelope(
		res,
		listInvitesResponseSchema,
		"Не удалось разобрать список приглашений",
	);
	return parsed.invites;
}

export async function revokeInviteApi(inviteId: string): Promise<{
	readonly id: string;
	readonly status: "revoked";
}> {
	const res = await fetch(
		resolveApiUrl(`/api/auth/invites/${encodeURIComponent(inviteId)}`),
		{
			method: "DELETE",
			headers: buildInviteMutationHeaders(),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(
			res,
			"Не удалось отозвать приглашение",
		);
		throw new HttpResponseError(msg, res.status);
	}
	const parsed = await parseJsonEnvelope(
		res,
		revokeInviteResponseSchema,
		"Некорректный ответ при отзыве приглашения",
	);
	return { id: parsed.id, status: parsed.status };
}

export async function reissueInviteApi(inviteId: string): Promise<{
	readonly inviteLink: string;
	readonly invite: PendingInviteDto;
}> {
	const res = await fetch(
		resolveApiUrl(`/api/auth/invites/${encodeURIComponent(inviteId)}/reissue`),
		{
			method: "POST",
			headers: buildInviteMutationHeaders(),
			body: JSON.stringify({}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(
			res,
			"Не удалось обновить ссылку приглашения",
		);
		throw new HttpResponseError(msg, res.status);
	}
	const parsed = await parseJsonEnvelope(
		res,
		reissueInviteResponseSchema,
		"Некорректный ответ при обновлении ссылки приглашения",
	);
	return { inviteLink: parsed.inviteLink, invite: parsed.invite };
}
