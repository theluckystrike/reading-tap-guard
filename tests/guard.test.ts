import { afterEach, describe, expect, it } from 'vitest';
import { TapGuard, selectWordAt } from '../src/guard';
import { effective, nextTap, ruleWordBounds, wordBounds, type TapAction } from '../src/taps';

// DOM tests of rules 2 to 5 with synthetic touch PointerEvents (happy-dom).
function setup(action: TapAction, interval = 500, pro = false) {
	document.body.innerHTML = '<div class="workspace-leaf"><div class="markdown-reading-view"><p id="p">Hello quick world</p><a id="a" class="internal-link">Link</a></div></div><div id="out">Outside</div>';
	const doubles: number[] = [];
	const guard = new TapGuard(
		() => effective(action, interval, pro),
		(_r, x) => doubles.push(x),
	);
	const offs: (() => void)[] = [];
	guard.attach(window, (win, type, cb, opts) => {
		win.addEventListener(type, cb as EventListener, opts);
		offs.push(() => win.removeEventListener(type, cb as EventListener, opts));
	});
	// A second attach to the same window adds nothing (rule 11, popouts open at load).
	expect(guard.attach(window, () => undefined)).toBe(false);
	return { guard, doubles, off: () => offs.forEach((f) => f()) };
}

let cleanup: (() => void) | null = null;
afterEach(() => cleanup?.());

/** Sends one touch tap and gives the pointerup event. */
function tap(id: string, x = 10, type = 'touch', pointerId = 1): PointerEvent {
	const el = document.getElementById(id)!;
	const init = { pointerType: type, pointerId, button: 0, isPrimary: true, bubbles: true, cancelable: true, clientX: x, clientY: 10 };
	el.dispatchEvent(new PointerEvent('pointerdown', init));
	const up = new PointerEvent('pointerup', init);
	el.dispatchEvent(up);
	return up;
}

describe('TapGuard', () => {
	it('cancels each touch pointerup in Reading view by default (rule 2)', () => {
		const s = setup('nothing');
		cleanup = s.off;
		expect(tap('p').defaultPrevented).toBe(true);
		expect(tap('a').defaultPrevented).toBe(true);
		expect(s.doubles).toEqual([]);
	});
	it('leaves mouse and pen pointerup alone (rule 4)', () => {
		const s = setup('nothing');
		cleanup = s.off;
		expect(tap('p', 10, 'mouse').defaultPrevented).toBe(false);
		expect(tap('p', 10, 'pen').defaultPrevented).toBe(false);
	});
	it('leaves a touch outside Reading view alone', () => {
		const s = setup('nothing');
		cleanup = s.off;
		expect(tap('out').defaultPrevented).toBe(false);
	});
	it('does not cancel anything with Switch to editing (rule 7)', () => {
		const s = setup('edit');
		cleanup = s.off;
		expect(tap('p').defaultPrevented).toBe(false);
		tap('p');
		expect(s.doubles).toEqual([]);
	});
	it('finds a double tap for Select the word (rule 6)', () => {
		const s = setup('select-word');
		cleanup = s.off;
		tap('p', 10);
		expect(tap('p', 12).defaultPrevented).toBe(true);
		expect(s.doubles).toEqual([12]);
	});
	it('does not count a tap on a link (rule 5)', () => {
		const s = setup('select-word');
		cleanup = s.off;
		tap('a');
		tap('a');
		expect(s.doubles).toEqual([]);
	});
	it('ignores simultaneous two-finger touches as a multi-touch gesture', () => {
		const s = setup('select-word');
		cleanup = s.off;
		const p = document.getElementById('p')!;
		const f1 = { pointerType: 'touch', pointerId: 1, button: 0, isPrimary: true, bubbles: true, cancelable: true, clientX: 10, clientY: 10 };
		const f2 = { pointerType: 'touch', pointerId: 2, button: 0, isPrimary: false, bubbles: true, cancelable: true, clientX: 15, clientY: 10 };
		p.dispatchEvent(new PointerEvent('pointerdown', f1));
		p.dispatchEvent(new PointerEvent('pointerdown', f2));
		p.dispatchEvent(new PointerEvent('pointerup', f1));
		p.dispatchEvent(new PointerEvent('pointerup', f2));
		expect(s.doubles).toEqual([]);
	});
	it('does not count taps on ARIA checkboxes or edit-block buttons', () => {
		const s = setup('select-word');
		cleanup = s.off;
		const reading = document.querySelector('.markdown-reading-view')!;
		const btn = document.createElement('span');
		btn.id = 'eb';
		btn.className = 'edit-block-button';
		reading.appendChild(btn);
		const chk = document.createElement('span');
		chk.id = 'chk';
		chk.setAttribute('role', 'checkbox');
		reading.appendChild(chk);
		tap('eb');
		tap('eb');
		tap('chk');
		tap('chk');
		expect(s.doubles).toEqual([]);
	});
	it('a pointercancel clears the count', () => {
		const s = setup('select-word');
		cleanup = s.off;
		tap('p');
		document.getElementById('p')!.dispatchEvent(new PointerEvent('pointercancel', { pointerType: 'touch', pointerId: 1, bubbles: true }));
		tap('p');
		expect(s.doubles).toEqual([]);
	});
	it('with Pro interval, Switch to editing cancels core and detects (rule 8)', () => {
		const s = setup('edit', 250, true);
		cleanup = s.off;
		tap('p');
		expect(tap('p').defaultPrevented).toBe(true);
		expect(s.doubles.length).toBe(1);
	});
	it('stops after the listeners are removed (rule 11)', () => {
		const s = setup('nothing');
		s.off();
		expect(tap('p').defaultPrevented).toBe(false);
	});
	it('resets pending tap state and stuck pointers on window blur', () => {
		const s = setup('select-word');
		cleanup = s.off;
		const p = document.getElementById('p')!;
		tap('p', 10);
		// Simulate an unfinished touch interrupted by an app switch.
		p.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', pointerId: 7, button: 0, isPrimary: true, bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
		window.dispatchEvent(new Event('blur'));
		// First tap after blur should not complete a double tap with the pre-blur tap.
		tap('p', 10, 'touch', 2);
		expect(s.doubles).toEqual([]);
		// Second tap after blur completes a normal double tap without false multi-touch.
		tap('p', 12, 'touch', 2);
		expect(s.doubles).toEqual([12]);
	});
	it('ignores taps on Reading view properties and ARIA tabs, or taps released on a control', () => {
		const s = setup('select-word');
		cleanup = s.off;
		const reading = document.querySelector('.markdown-reading-view')!;
		const prop = document.createElement('div');
		prop.id = 'prop';
		prop.className = 'metadata-property';
		reading.appendChild(prop);
		const tab = document.createElement('span');
		tab.id = 'tab';
		tab.setAttribute('role', 'tab');
		reading.appendChild(tab);
		tap('prop');
		tap('prop');
		tap('tab');
		tap('tab');
		// Press on paragraph, release on link control.
		const p = document.getElementById('p')!;
		const a = document.getElementById('a')!;
		const init = { pointerType: 'touch', pointerId: 3, button: 0, isPrimary: true, bubbles: true, cancelable: true, clientX: 10, clientY: 10 };
		tap('p', 10, 'touch', 3);
		p.dispatchEvent(new PointerEvent('pointerdown', init));
		a.dispatchEvent(new PointerEvent('pointerup', init));
		expect(s.doubles).toEqual([]);
	});
});

/** A tap that the browser cancels for a scroll: pointerdown, pointercancel, then touchend. Gives the focusout count. */
function cancelledTap(): number {
	const el = document.getElementById('p')!;
	const reading = document.querySelector('.markdown-reading-view')!;
	let focusouts = 0;
	const onOut = (e: Event): void => {
		focusouts++;
		expect(e.bubbles).toBe(false);
	};
	reading.addEventListener('focusout', onOut);
	const init = { pointerType: 'touch', pointerId: 9, button: 0, bubbles: true, cancelable: true, clientX: 10, clientY: 10 };
	el.dispatchEvent(new PointerEvent('pointerdown', init));
	el.dispatchEvent(new PointerEvent('pointercancel', init));
	el.dispatchEvent(new Event('touchend', { bubbles: true }));
	el.dispatchEvent(new Event('touchend', { bubbles: true }));
	reading.removeEventListener('focusout', onOut);
	return focusouts;
}

describe('scroll-cancelled tap (rule 12)', () => {
	it('sends one focusout to the Reading view after the touchend', () => {
		const s = setup('nothing');
		cleanup = s.off;
		expect(cancelledTap()).toBe(1);
	});
	it('sends nothing with Switch to editing', () => {
		const s = setup('edit');
		cleanup = s.off;
		expect(cancelledTap()).toBe(0);
	});
	it('sends nothing for a normal tap', () => {
		const s = setup('nothing');
		cleanup = s.off;
		let n = 0;
		const reading = document.querySelector('.markdown-reading-view')!;
		reading.addEventListener('focusout', () => n++);
		tap('p');
		document.getElementById('p')!.dispatchEvent(new Event('touchend', { bubbles: true }));
		expect(n).toBe(0);
	});
});

describe('selectWordAt', () => {
	it('returns "" when no caret is found or coordinates are non-finite', () => {
		document.body.innerHTML = '<div class="markdown-reading-view"><p>Hi</p></div>';
		const reading = document.querySelector<HTMLElement>('.markdown-reading-view')!;
		expect(selectWordAt(reading, 1, 1)).toBe('');
		expect(selectWordAt(reading, Number.NaN, 1)).toBe('');
		expect(selectWordAt(reading, 1, Number.POSITIVE_INFINITY)).toBe('');
	});

	it('handles caretPositionFromPoint returning a null offsetNode without throwing', () => {
		document.body.innerHTML = '<div class="markdown-reading-view"><p>Hi</p></div>';
		const reading = document.querySelector<HTMLElement>('.markdown-reading-view')!;
		const doc = document as unknown as Record<string, unknown>;
		const prev = doc['caretPositionFromPoint'];
		doc['caretPositionFromPoint'] = () => ({ offsetNode: null, offset: 0 });
		try {
			expect(selectWordAt(reading, 1, 1)).toBe('');
		} finally {
			if (prev === undefined) delete doc['caretPositionFromPoint'];
			else doc['caretPositionFromPoint'] = prev;
		}
	});
});

describe('defensive tap and word bounds guards', () => {
	it('rejects non-finite, negative-duration, and backward-clock taps in nextTap', () => {
		const valid = { down: 100, up: 120, x: 10, y: 10, moved: 0, control: false };
		const first = nextTap(null, valid, 500);
		expect(first.state).not.toBeNull();
		expect(nextTap(first.state, { ...valid, moved: Number.NaN }, 500)).toEqual({ state: null, double: false });
		expect(nextTap(first.state, { ...valid, down: 200, up: 150 }, 500)).toEqual({ state: null, double: false });
		expect(nextTap(first.state, { ...valid, down: 50, up: 80 }, 500)).toEqual({ state: { up: 80, x: 10, y: 10 }, double: false });
	});

	it('returns null for empty text or out-of-range offsets in wordBounds and ruleWordBounds', () => {
		expect(wordBounds('', 0)).toBeNull();
		expect(wordBounds('hello', -1)).toBeNull();
		expect(wordBounds('hello', Number.NaN)).toBeNull();
		expect(wordBounds('hello', 100)).toBeNull();
		expect(ruleWordBounds('', 0)).toBeNull();
		expect(ruleWordBounds('hello', -1)).toBeNull();
		expect(ruleWordBounds('hello', Number.NaN)).toBeNull();
		expect(ruleWordBounds('hello', 100)).toBeNull();
	});
});
