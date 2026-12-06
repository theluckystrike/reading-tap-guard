import { describe, expect, it } from 'vitest';
import { App } from 'obsidian-test-mocks/obsidian';
import ReadingTapGuardPlugin from '../src/main';
import { DEFAULT_SETTINGS, normalizeSettings } from '../src/settings';
import { cycleTapAction, toggleTapGuard } from '../src/taps';
import manifest from '../manifest.json';

describe('ReadingTapGuardPlugin', () => {
	it('loads with default settings against an in-memory vault', async () => {
		const app = App.createConfigured__({ files: { 'notes/a.md': '# Hello world' } });
		const plugin = new ReadingTapGuardPlugin(app as never, manifest as never);
		await plugin.loadSettings();
		expect(plugin.settings).toEqual(DEFAULT_SETTINGS);
		expect(plugin.settings.action).toBe('nothing');
	});

	it('repairs bad saved settings', () => {
		expect(normalizeSettings({ action: 5 as never })).toEqual(DEFAULT_SETTINGS);
		expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
		expect(normalizeSettings({ action: 'toString' as never })).toEqual(DEFAULT_SETTINGS);
	});

	it('cycles double tap action across all modes', () => {
		expect(cycleTapAction('nothing')).toBe('select-word');
		expect(cycleTapAction('select-word')).toBe('edit');
		expect(cycleTapAction('edit')).toBe('nothing');
	});

	it('toggles double tap guard between blocking and edit mode', () => {
		expect(toggleTapGuard('nothing')).toBe('edit');
		expect(toggleTapGuard('select-word')).toBe('edit');
		expect(toggleTapGuard('edit')).toBe('nothing');
	});

	it('persists settings when cycling or toggling double tap commands', async () => {
		const app = App.createConfigured__({ files: { 'notes/a.md': '# Hello world' } });
		const plugin = new ReadingTapGuardPlugin(app as never, manifest as never);
		await plugin.loadSettings();
		expect(plugin.settings.action).toBe('nothing');

		await plugin.cycleDoubleTapAction();
		expect(plugin.settings.action).toBe('select-word');

		await plugin.cycleDoubleTapAction();
		expect(plugin.settings.action).toBe('edit');

		await plugin.toggleDoubleTapGuard();
		expect(plugin.settings.action).toBe('nothing');

		await plugin.toggleDoubleTapGuard();
		expect(plugin.settings.action).toBe('edit');
	});

	it('clears guard and pro references cleanly on onunload', async () => {
		const app = App.createConfigured__({ files: { 'notes/a.md': '# Hello world' } });
		const plugin = new ReadingTapGuardPlugin(app as never, manifest as never);
		await plugin.loadSettings();
		plugin.onunload();
		expect(plugin.guard).toBeNull();
		expect(plugin.pro).toBeNull();
	});
});
