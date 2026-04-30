import Store from 'electron-store';
import { Cookie } from 'set-cookie-parser';
import * as path from 'path';
import * as fs from 'fs';

function loadDefaultTemplate(): string {
	const candidates = [
		path.join(__dirname, '..', 'assets', 'notebookTemplate.njk'),
		path.join(__dirname, 'assets', 'notebookTemplate.njk'),
	];
	for (const p of candidates) {
		if (fs.existsSync(p)) {
			return fs.readFileSync(p, 'utf-8');
		}
	}
	return '';
}

export interface WereadSettings {
	cookies: Cookie[];
	noteLocation: string;
	lastCookieTime: number;
	isCookieValid: boolean;
	user: string;
	userVid: string;
	skey: string;
	refreshToken: string;
	template: string;
	noteCountLimit: number;
	subFolderType: string;
	fileNameType: string;
	removeParens: boolean;
	removeParensWhitelist: string;
	notesBlacklist: string;
	showEmptyChapterTitleToggle: boolean;
	convertTags: boolean;
	saveArticleToggle: boolean;
	saveReadingInfoToggle: boolean;
	trimBlocks: boolean;
}

const DEFAULT_SETTINGS: WereadSettings = {
	cookies: [],
	noteLocation: '',
	lastCookieTime: -1,
	isCookieValid: false,
	user: '',
	userVid: '',
	skey: '',
	refreshToken: '',
	template: '',
	noteCountLimit: -1,
	subFolderType: '-1',
	fileNameType: 'BOOK_NAME',
	removeParens: false,
	removeParensWhitelist: '',
	notesBlacklist: '',
	showEmptyChapterTitleToggle: false,
	convertTags: false,
	saveArticleToggle: true,
	saveReadingInfoToggle: true,
	trimBlocks: false
};

let store: Store<WereadSettings> | null = null;

export function initSettings(): void {
	store = new Store<WereadSettings>({
		name: 'weread-settings',
		defaults: DEFAULT_SETTINGS
	});
	if (!store.get('template')) {
		store.set('template', loadDefaultTemplate());
	}
}

export function getSettings(): WereadSettings {
	if (!store) {
		initSettings();
	}
	return store!.store;
}

export function setSetting<K extends keyof WereadSettings>(key: K, value: WereadSettings[K]): void {
	if (!store) {
		initSettings();
	}
	store!.set(key, value);
}

export function setCookies(cookies: Cookie[], options: { preserveTokens?: boolean } = {}): void {
	if (!store) initSettings();
	store!.set('cookies', cookies);
	if (!options.preserveTokens) {
		store!.set('skey', '');
		store!.set('refreshToken', '');
	}
	store!.set('lastCookieTime', Date.now());
	store!.set('isCookieValid', true);

	const wrName = cookies.find((c) => c.name === 'wr_name');
	if (wrName && wrName.value) {
		store!.set('user', wrName.value);
	}
	const wrVid = cookies.find((c) => c.name === 'wr_vid');
	if (wrVid && wrVid.value) {
		store!.set('userVid', wrVid.value);
	}
}

export function setAuthTokens(
	vid: string,
	skey: string,
	refreshToken: string,
	userName: string,
	cookies?: Cookie[]
): void {
	if (!store) initSettings();
	const prevRefreshToken = store!.get('refreshToken') || '';
	store!.set('userVid', vid);
	store!.set('skey', skey);
	store!.set('refreshToken', refreshToken || prevRefreshToken);
	store!.set('user', userName);
	if (cookies) {
		store!.set('cookies', cookies);
	}
	store!.set('lastCookieTime', Date.now());
	store!.set('isCookieValid', true);
}

export function clearCookies(): void {
	if (!store) initSettings();
	store!.set('cookies', []);
	store!.set('lastCookieTime', Date.now());
	store!.set('user', '');
	store!.set('userVid', '');
	store!.set('skey', '');
	store!.set('refreshToken', '');
	store!.set('isCookieValid', false);
}

export function isLoggedIn(): boolean {
	const settings = getSettings();
	const hasTokenAuth = settings.userVid && settings.skey && settings.isCookieValid;
	const hasCookieAuth = settings.cookies.length > 0 && settings.isCookieValid;
	return hasTokenAuth || hasCookieAuth;
}
