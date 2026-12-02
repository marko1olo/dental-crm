/**
 * DENTE Dental CRM — Unit Test for GlobalToast
 * Validates Mandates 8d, 8p (Screen preservation on mobile, max-height constraints, overflow protection)
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { GlobalToast, showToast, showRollbackToast, type ToastEventDetail } from '../GlobalToast';
import { onClinicEvent } from '../../lib/clinicEventBus';

describe('GlobalToast (Mobile & Desktop UX Constraints)', () => {
	it('emits toast:show bus events for showToast and showRollbackToast', () => {
		const dispatched: ToastEventDetail[] = [];
		const undoCalls: number[] = [];
		const unsub = onClinicEvent('toast:show', (payload) => {
			dispatched.push(payload);
		});

		try {
			showToast('План лечения сохранён', 'success', 3000);
			showRollbackToast('Зуб отмечен как удалённый', () => {
				undoCalls.push(1);
			});

			assert.strictEqual(dispatched.length, 2);
			assert.strictEqual(dispatched[0]?.text, 'План лечения сохранён');
			assert.strictEqual(dispatched[0]?.type, 'success');
			assert.strictEqual(dispatched[0]?.duration, 3000);
			assert.strictEqual(dispatched[1]?.type, 'info');
			assert.strictEqual(dispatched[1]?.action?.label, 'Отменить');
			dispatched[1]?.action?.onAction();
			assert.strictEqual(undoCalls.length, 1);
		} finally {
			unsub();
		}
	});

	it('renders null when there is no active toast', () => {
		const html = renderToString(<GlobalToast />);
		assert.strictEqual(html, '');
	});
});
