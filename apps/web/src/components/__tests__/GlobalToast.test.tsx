/**
 * DENTE Dental CRM — Unit Test for GlobalToast
 * Validates Mandates 8d, 8p (Screen preservation on mobile, max-height constraints, overflow protection)
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { GlobalToast, GlobalToastView, showToast, showRollbackToast, type ToastEventDetail } from '../GlobalToast';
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

	it('places default mobile toast above bottom tab bar (never covering topbar) and moves to top only when modal is open', () => {
		const defaultHtml = renderToString(
			<GlobalToastView
				toast={{ id: 42, text: 'Нет связи с сервером. Черновик сохранён.', type: 'warning', duration: 4000 }}
				isModalOpen={false}
			/>,
		);
		assert.ok(defaultHtml.includes('max-md:top-auto'), 'Default mobile toast must not anchor to top-0 over header.topbar');
		assert.ok(
			defaultHtml.includes('max-md:bottom-[calc(var(--bottom-nav-height,68px)+env(safe-area-inset-bottom,0px)+12px)]'),
			'Default mobile toast must sit safely above bottom tab bar',
		);

		const modalHtml = renderToString(
			<GlobalToastView
				toast={{ id: 43, text: 'Изменения сохранены', type: 'success', duration: 4000 }}
				isModalOpen={true}
			/>,
		);
		assert.ok(modalHtml.includes('sm:top-4'), 'Desktop modal toast keeps top placement');
		assert.ok(modalHtml.includes('max-md:top-[max(8px,env(safe-area-inset-top,8px))]'), 'Mobile modal toast sits above bottom sheet');
	});
});
