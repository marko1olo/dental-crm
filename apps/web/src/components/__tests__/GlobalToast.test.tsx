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
		assert.ok(modalHtml.includes('md:bottom-4 md:right-4 md:left-auto md:top-auto md:translate-x-0'), 'Desktop modal toast sits in bottom-right corner clear of modal header and [X]');
		assert.equal(modalHtml.includes('md:top-2'), false, 'Desktop modal toast must not overlap modal header');
		assert.ok(modalHtml.includes('max-md:top-[max(8px,env(safe-area-inset-top,8px))]'), 'Mobile bottom-sheet modal toast sits above sheet');
		assert.equal(modalHtml.includes('sm:top-4'), false, 'Legacy sm:top-4 class must stay removed');
		assert.ok(modalHtml.includes('aria-label="Закрыть уведомление"'), 'Toast close button must name its object');

		const topModalHtml = renderToString(
			<GlobalToastView
				toast={{ id: 47, text: 'Не удалось применить фильтр', type: 'error', duration: 4000 }}
				isModalOpen={true}
				isTopModalOpen={true}
			/>,
		);
		assert.ok(topModalHtml.includes('sa-toast--modal-top'), 'Top-placed mobile modal toast must tag sa-toast--modal-top');
		assert.ok(
			topModalHtml.includes('max-md:top-auto max-md:bottom-[max(12px,env(safe-area-inset-bottom,12px))]'),
			'Top-placed mobile modal toast must move below modal to avoid covering [X]',
		);

		const stickyHtml = renderToString(
			<GlobalToastView
				toast={{ id: 44, text: 'Не удалось сохранить цикл', type: 'error', duration: 5000 }}
				isModalOpen={false}
				hasMobileStickyCta={true}
			/>,
		);
		assert.ok(
			stickyHtml.includes('max-md:bottom-[calc(var(--bottom-nav-height,68px)+90px+env(safe-area-inset-bottom,0px))]'),
			'Mobile toast must clear sticky bottom CTA using --bottom-nav-height SSOT (158px clearance)',
		);
		assert.ok(
			stickyHtml.includes('max-md:basis-[calc(100%-60px)]'),
			'Mobile toast text row must leave space for gap and 44px close button without wrapping [X]',
		);

		const copilotHtml = renderToString(
			<GlobalToastView
				toast={{ id: 45, text: 'Ответ готов', type: 'info', duration: 4000 }}
				isModalOpen={true}
				isCopilotOpen={true}
			/>,
		);
		assert.ok(
			copilotHtml.includes('md:bottom-4 md:left-6 md:right-auto md:top-auto'),
			'Copilot desktop toast must stay in bottom-left even when dialog role is mounted',
		);
		assert.equal(copilotHtml.includes('md:top-2'), false, 'Copilot desktop toast must not jump to modal top strip');

		const rollbackHtml = renderToString(
			<GlobalToastView
				toast={{
					id: 46,
					text: 'Позиция удалена из плана',
					type: 'info',
					duration: 5000,
					action: { label: 'Отменить', onAction: () => {} },
				}}
				remainingSeconds={5}
				isModalOpen={true}
			/>,
		);
		assert.ok(rollbackHtml.includes('text-[var(--primary-text)]'), 'Rollback button must use WCAG-safe --primary-text token');
		assert.ok(rollbackHtml.includes('bg-[var(--primary-soft)]'), 'Rollback button must use --primary-soft surface token');
		assert.equal(rollbackHtml.includes('text-teal-300'), false, 'Rollback button must not hardcode low-contrast text-teal-300 on light theme');
	});
});
