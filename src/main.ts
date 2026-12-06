import { MarkdownView, Notice, Plugin, type WorkspaceWindow } from 'obsidian';
import type { SponsorsManager } from './license/index';
import { createGitHubSponsors } from './license/github-obsidian';
import { setupHello } from './hello/index';
import { SPONSORS, bindPro, isPro, resetPro } from './pro';
import { ACTIONS, DEFAULT_SETTINGS, ReadingTapGuardSettingTab, normalizeSettings, type ReadingTapGuardSettings } from './settings';
import { TapGuard, selectWordAt, type AddListener } from './guard';
import { cycleTapAction, effective, toggleTapGuard } from './taps';
import WHATS_NEW from './whats-new.json';

/** How often to ask the license state whether a check is due. It sends a request only when signed in and due (7 days). */
const PRO_TICK_MS = 6 * 60 * 60 * 1000;
/** Wait after a double tap before the action, as core does, so that the click of the second tap is done. */
const ACTION_DELAY_MS = 100;
/** How long to wait for the click of the second tap. Chromium can hold a tap up to 300 ms to look for a double tap zoom. */
const CLICK_WAIT_MS = 700;

export default class ReadingTapGuardPlugin extends Plugin {
	settings: ReadingTapGuardSettings = { ...DEFAULT_SETTINGS };
	/** GitHub Sponsors Pro state. Created in onload; null before that. */
	pro: SponsorsManager | null = null;
	guard: TapGuard | null = null;
	private settingTab: ReadingTapGuardSettingTab | null = null;
	private unloaded = false;
	private readonly pendingCleanups = new Set<() => void>();

	async onload(): Promise<void> {
		// First: "What's new" reads its state before the settings load (packages/hello). It does not wait.
		setupHello(this, WHATS_NEW);
		await this.loadSettings();
		// No request here: a request needs a GitHub sign in first (Settings, Pro, Sign in with GitHub).
		const pro = createGitHubSponsors(this.app, this.manifest.id, SPONSORS, this);
		pro.init();
		this.pro = pro;
		bindPro(pro);
		this.register(pro.onChange(() => this.settingTab?.update()));
		this.settingTab = new ReadingTapGuardSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);

		this.addCommand({
			id: 'cycle-double-tap-action',
			name: 'Cycle double tap action',
			callback: () => {
				void this.cycleDoubleTapAction();
			},
		});

		this.addCommand({
			id: 'toggle-double-tap-guard',
			name: 'Toggle double tap guard',
			callback: () => {
				void this.toggleDoubleTapGuard();
			},
		});

		// Rule 10: the guard reads the settings and the Pro state at each event.
		const guard = new TapGuard(
			() => effective(this.settings.action, this.settings.interval, isPro()),
			(reading, x, y, win) => this.doubleTap(reading, x, y, win),
		);
		this.guard = guard;
		const add: AddListener = (win, type, cb, opts) => {
			this.registerDomEvent(win, type, cb, opts);
		};
		guard.attach(window, add);
		// Rule 11: each popout window gets the same listeners, also a popout that is open when the plugin loads.
		this.registerEvent(this.app.workspace.on('window-open', (_ww: WorkspaceWindow, win: Window) => guard.attach(win, add)));
		this.app.workspace.onLayoutReady(() => this.attachOpenWindows(add));
		this.register(() => guard.reset());

		this.app.workspace.onLayoutReady(() => {
			if (this.pro !== pro) return;
			void pro.refresh();
			this.registerInterval(window.setInterval(() => void pro.refresh(), PRO_TICK_MS));
		});
	}

	onunload(): void {
		this.unloaded = true;
		for (const clear of this.pendingCleanups) clear();
		this.pendingCleanups.clear();
		this.guard?.reset();
		this.guard = null;
		this.pro = null;
		this.settingTab = null;
		resetPro();
	}

	/** Attaches the guard to the window of each open leaf. The guard skips a window that it has already. */
	attachOpenWindows(add: AddListener): void {
		const guard = this.guard;
		if (!guard) return;
		this.app.workspace.iterateAllLeaves((leaf) => {
			const win = leaf.view?.containerEl?.win;
			if (win) guard.attach(win, add);
		});
	}

	private trackTimer(win: Window, fn: () => void, ms: number): () => void {
		let id: number | null = null;
		const cancel = (): void => {
			if (id !== null) {
				win.clearTimeout(id);
				id = null;
			}
			this.pendingCleanups.delete(cancel);
		};
		this.pendingCleanups.add(cancel);
		id = win.setTimeout(() => {
			id = null;
			this.pendingCleanups.delete(cancel);
			if (!this.unloaded) fn();
		}, ms);
		return cancel;
	}

	/** Runs the chosen action for a double tap that the plugin found (rules 6 and 8). */
	private doubleTap(reading: HTMLElement, x: number, y: number, win: Window): void {
		if (this.unloaded) return;
		const action = this.settings.action;
		if (action === 'select-word') {
			const apply = (): void => {
				if (!this.unloaded && reading.isConnected) selectWordAt(reading, x, y);
			};
			this.trackTimer(win, apply, ACTION_DELAY_MS);
			// A finger tap also makes mouse events after it. Their mousedown moves the caret and clears the selection.
			// Select the word again just after the click of the second tap.
			const onClick = (): void => {
				this.pendingCleanups.delete(dropClick);
				this.trackTimer(win, apply, 0);
			};
			const dropClick = (): void => {
				win.removeEventListener('click', onClick, { capture: true });
				this.pendingCleanups.delete(dropClick);
			};
			this.pendingCleanups.add(dropClick);
			win.addEventListener('click', onClick, { capture: true, once: true });
			this.trackTimer(win, dropClick, CLICK_WAIT_MS);
			return;
		}
		this.trackTimer(
			win,
			() => {
				if (!reading.isConnected) return;
				if (action !== 'edit') return;
				// As core does: keep Reading view while the user has text selected.
				const sel = win.getSelection();
				if (sel && !sel.isCollapsed) return;
				const leaf = this.app.workspace.getLeavesOfType('markdown').find((l) => l.view instanceof MarkdownView && l.view.containerEl.contains(reading));
				if (!leaf || !(leaf.view instanceof MarkdownView) || leaf.view.getMode() !== 'preview') return;
				const state = leaf.getViewState();
				void leaf.setViewState({ ...state, state: { ...state.state, mode: 'source' } });
			},
			ACTION_DELAY_MS,
		);
	}

	async loadSettings(): Promise<void> {
		this.settings = normalizeSettings((await this.loadData()) as Partial<ReadingTapGuardSettings> | null);
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
		this.guard?.reset();
		this.settingTab?.update();
	}

	async cycleDoubleTapAction(): Promise<void> {
		const next = cycleTapAction(this.settings.action);
		this.settings.action = next;
		await this.saveSettings();
		new Notice(`Double tap action set to ${ACTIONS[next]}.`);
	}

	async toggleDoubleTapGuard(): Promise<void> {
		const next = toggleTapGuard(this.settings.action);
		this.settings.action = next;
		await this.saveSettings();
		new Notice(`Double tap action set to ${ACTIONS[next]}.`);
	}
}
