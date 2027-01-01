import assert from "node:assert";
import { after, before, describe, test } from "node:test";
import { recordAuditEvent } from "./audit.js";
import { CrossTenantContextError, withTenantWriteCtx } from "./db/rls.js";
import { auditEvents, organizations, users } from "./db/schema.js";
import {
	fixtureUuid,
	withFixtureTenant,
	purgeFixtureOrganizations,
} from "./tests/support/fixtureOrganizations.js";
import { and, eq } from "drizzle-orm";

const ORG_ID = fixtureUuid("auditTest", 1);
const FALLBACK_ORG_ID = fixtureUuid("auditTest", 2);
const USER_ID = fixtureUuid("user", 1);

describe("recordAuditEvent", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_ID, FALLBACK_ORG_ID]);
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID, FALLBACK_ORG_ID]);
	});

	test("inserts audit event with provided organizationId", async () => {
		const entityId = `user-${Date.now()}-${Math.random().toString(36).slice(2)}`;
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_ID, name: "Test Org" }).onConflictDoNothing();
			
			await recordAuditEvent(
				{
					organizationId: "  " + ORG_ID + "  ", // tests trim
					entityType: "User",
					entityId,
					action: "LOGIN",
					reason: "Successful login",
				}
			);

			const events = await tx
				.select()
				.from(auditEvents)
				.where(and(eq(auditEvents.organizationId, ORG_ID), eq(auditEvents.entityId, entityId)));
			
			assert.strictEqual(events.length, 1);
			const event = events[0];
			assert.ok(event);
			assert.strictEqual(event.organizationId, ORG_ID);
			assert.strictEqual(event.entityType, "User");
			assert.strictEqual(event.entityId, entityId);
			assert.strictEqual(event.action, "LOGIN");
			assert.strictEqual(event.reason, "Successful login");
			assert.strictEqual(event.actorUserId, null);
		});
	});

	test("записывает автора события, когда вызывающий его передал", async () => {
		const entityId = `doc-${Date.now()}-${Math.random().toString(36).slice(2)}`;
		await withFixtureTenant(ORG_ID, async (tx) => {
			// We MUST insert the organization and the user first to satisfy foreign keys
			await tx.insert(organizations).values({ id: ORG_ID, name: "Test Org 2" }).onConflictDoNothing();
			await tx.insert(users).values({ id: USER_ID, organizationId: ORG_ID, fullName: "Test User", role: "admin" }).onConflictDoNothing();

			await recordAuditEvent(
				{
					organizationId: ORG_ID,
					actorUserId: USER_ID,
					entityType: "document",
					entityId,
					action: "document_voided",
					reason: null,
				}
			);

			const events = await tx
				.select()
				.from(auditEvents)
				.where(and(eq(auditEvents.organizationId, ORG_ID), eq(auditEvents.entityId, entityId), eq(auditEvents.action, "document_voided")));

			assert.strictEqual(events.length, 1);
			const event = events[0];
			assert.ok(event);
			assert.strictEqual(event.actorUserId, USER_ID);
		});
	});

	test("fetches first organization when organizationId is missing", async () => {
		const entityId = `post-${Date.now()}-${Math.random().toString(36).slice(2)}`;
		await withFixtureTenant(FALLBACK_ORG_ID, async (tx) => {
			await tx.insert(organizations).values({ id: FALLBACK_ORG_ID, name: "Fallback Org" }).onConflictDoNothing();

			await recordAuditEvent(
				{
					entityType: "Post",
					entityId,
					action: "CREATE",
				}
			);

			const events = await tx
				.select()
				.from(auditEvents)
				.where(eq(auditEvents.entityId, entityId));

			assert.strictEqual(events.length, 1);
			const event = events[0];
			assert.ok(event);
			assert.strictEqual(event.organizationId, FALLBACK_ORG_ID);
			assert.strictEqual(event.action, "CREATE");
		});
	});

	test("при неопределённой клинике бросает ошибку, а не молчит", async () => {
		// Run without tenant context so it can't find app.current_tenant
		await assert.rejects(
			() =>
				recordAuditEvent({
					entityType: "Comment",
					entityId: "comment-1",
					action: "DELETE",
				}),
			/клиника не определена/
		);
	});

	test("при несовпадении клиники с ALS без tx бросает CrossTenantContextError", async () => {
		const NON_EXISTENT_ORG_ID = fixtureUuid("auditTest", 999);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_ID, name: "Test Org" }).onConflictDoNothing();

			await assert.rejects(
				() =>
					recordAuditEvent({
						organizationId: NON_EXISTENT_ORG_ID,
						entityType: "document",
						entityId: "doc-cross-tenant",
						action: "document_issued",
					}),
				(err: unknown) => err instanceof CrossTenantContextError,
			);
		});
	});

	test("отказ базы по FK пробрасывается вызывающему и без ALS, и при явном tx", async () => {
		const NON_EXISTENT_ORG_ID = fixtureUuid("auditTest", 999);
		const isPgFkFailure = (err: unknown): boolean => {
			if (!(err instanceof Error)) return false;
			const cause = err.cause as { code?: unknown; message?: unknown } | undefined;
			return (
				cause?.code === "23503" ||
				(typeof cause?.message === "string" &&
					cause.message.includes("foreign key constraint")) ||
				err.message.includes('Failed query: insert into "audit_events"')
			);
		};

		// Без активного ALS recordAuditEvent открывает свой withTenantWriteCtx(NON_EXISTENT_ORG_ID) и ловит реальный FK-отказ PG18
		await assert.rejects(
			() =>
				recordAuditEvent({
					organizationId: NON_EXISTENT_ORG_ID,
					entityType: "document",
					entityId: "doc-fk-standalone",
					action: "document_issued",
				}),
			isPgFkFailure,
		);

		// Внутри собственного withTenantWriteCtx(NON_EXISTENT_ORG_ID) с явным tx ошибка FK тоже пробрасывается
		await assert.rejects(
			() =>
				withTenantWriteCtx(NON_EXISTENT_ORG_ID, (tx) =>
					recordAuditEvent({
						organizationId: NON_EXISTENT_ORG_ID,
						entityType: "document",
						entityId: "doc-fk-explicit-tx",
						action: "document_issued",
						tx,
					}),
				),
			isPgFkFailure,
		);
	});
});
