import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  session,
} from 'electron';
import * as fs from 'fs';
import * as path from 'path';

import { setApiLogger } from './core/api';
import {
  clearCookies,
  getSettings,
  initSettings,
  isLoggedIn,
  setCookies,
  setAuthTokens,
  setSetting,
} from './core/settings';
import SyncNotebooks from './core/syncNotebooks';

let mainWindow: BrowserWindow | null = null;
let loginWindow: BrowserWindow | null = null;

function createMainWindow(): void {
	mainWindow = new BrowserWindow({
		width: 900,
		height: 680,
		minWidth: 700,
		minHeight: 500,
		titleBarStyle: 'hiddenInset',
		trafficLightPosition: { x: 16, y: 16 },
		webPreferences: {
			preload: path.join(__dirname, 'preload.js'),
			contextIsolation: true,
			nodeIntegration: false
		}
	});

	mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

	mainWindow.on('closed', () => {
		mainWindow = null;
	});
}

function sendToRenderer(channel: string, ...args: any[]): void {
	if (mainWindow && !mainWindow.isDestroyed()) {
		mainWindow.webContents.send(channel, ...args);
	}
}

function safeDecodeURIComponent(value: string): string {
	try {
		return decodeURIComponent(value);
	} catch (e) {
		return value;
	}
}

function normalizeWereadSessionCookies(electronCookies: any[]): any[] {
	return electronCookies
		.filter((c) => c.domain?.includes('weread.qq.com') || c.domain?.includes('.qq.com'))
		.map((c) => ({
			name: c.name,
			value: c.value,
			domain: c.domain,
			path: c.path,
			secure: c.secure,
			httpOnly: c.httpOnly,
			expires: c.expirationDate ? new Date(c.expirationDate * 1000) : undefined
		}));
}

function hasWereadAuthCookies(cookies: any[]): boolean {
	const names = new Set(cookies.map((cookie) => cookie.name));
	return names.has('wr_skey') && (names.has('wr_vid') || names.has('wr_localvid'));
}

async function hydrateCookiesFromDefaultSession(): Promise<void> {
	const settings = getSettings();
	if (!settings.userVid || !settings.skey || settings.cookies.length > 0) {
		return;
	}

	const electronCookies = await session.defaultSession.cookies.get({});
	const cookies = normalizeWereadSessionCookies(electronCookies as any[]);
	if (!hasWereadAuthCookies(cookies)) {
		return;
	}

	setAuthTokens(
		settings.userVid,
		settings.skey,
		settings.refreshToken,
		settings.user || settings.userVid,
		cookies as any
	);
}

function openLoginWindow(): void {
	if (loginWindow && !loginWindow.isDestroyed()) {
		loginWindow.focus();
		return;
	}

	loginWindow = new BrowserWindow({
		width: 960,
		height: 600,
		parent: mainWindow || undefined,
		modal: false,
		show: false,
		title: '登录微信读书',
		webPreferences: {
			nodeIntegration: false,
			contextIsolation: true
		}
	});

	loginWindow.once('ready-to-show', () => {
		loginWindow?.show();
	});

	let loginCaptured = false;
	let wxCodeExchanging = false;
	const ses = loginWindow.webContents.session;
	type RuntimeAuth = {
		vid: string;
		skey: string;
		refreshToken: string;
		name: string;
	};

	ses.webRequest.onBeforeSendHeaders(
		{ urls: ['https://weread.qq.com/api/*'] },
		(details, callback) => {
			if (loginCaptured) {
				callback({ requestHeaders: details.requestHeaders });
				return;
			}

			const headers = details.requestHeaders;
			const xVid = headers['x-vid'] || headers['X-Vid'];
			const xSkey = headers['x-skey'] || headers['X-Skey'];

			if (xVid && xSkey && !loginCaptured) {
				captureAuthFromHeaders(xVid, xSkey);
			}

			callback({ requestHeaders: headers });
		}
	);

	function normalizeRuntimeAuthCandidate(raw: any): RuntimeAuth | null {
		if (!raw || typeof raw !== 'object') return null;
		const vid = String(raw.vid || '').trim();
		const skey = String(raw.skey || raw.accessToken || raw.token || '').trim();
		if (!vid || !skey) return null;
		return {
			vid,
			skey,
			refreshToken: String(raw.refreshToken || '').trim(),
			name: String(raw.name || raw.userName || raw.nickname || raw.nick || '').trim()
		};
	}

	async function extractRuntimeAuthFromPage(): Promise<RuntimeAuth | null> {
		if (!loginWindow || loginWindow.isDestroyed()) return null;
		try {
			const raw = await loginWindow.webContents.executeJavaScript(`
				(function() {
					const visited = new Set();
					const MAX_DEPTH = 8;
					const MAX_ARRAY_SCAN = 30;
					const MAX_KEYS_SCAN = 60;

					function toStringSafe(v) {
						try {
							return v == null ? '' : String(v);
						} catch (e) {
							return '';
						}
					}

					function candidateFromObject(obj) {
						if (!obj || typeof obj !== 'object') return null;
						const vid = toStringSafe(obj.vid || obj.userVid || obj.localvid).trim();
						const skey = toStringSafe(obj.skey || obj.accessToken || obj.token).trim();
						if (!vid || !skey) return null;
						return {
							vid,
							skey,
							refreshToken: toStringSafe(obj.refreshToken || '').trim(),
							name: toStringSafe(obj.name || obj.userName || obj.nickname || obj.nick || vid).trim()
						};
					}

					function deepScan(node, depth) {
						if (!node || typeof node !== 'object' || depth > MAX_DEPTH) return null;
						if (visited.has(node)) return null;
						visited.add(node);

						const direct = candidateFromObject(node);
						if (direct) return direct;

						if (Array.isArray(node)) {
							for (let i = 0; i < Math.min(node.length, MAX_ARRAY_SCAN); i++) {
								const found = deepScan(node[i], depth + 1);
								if (found) return found;
							}
							return null;
						}

						const keys = Object.keys(node).slice(0, MAX_KEYS_SCAN);
						for (const key of keys) {
							let value;
							try {
								value = node[key];
							} catch (e) {
								continue;
							}
							const found = deepScan(value, depth + 1);
							if (found) return found;
						}
						return null;
					}

					function scanStorage(storage) {
						try {
							if (!storage) return null;
							const directText = {
								vid: storage.getItem('wr_vid') || storage.getItem('userVid') || storage.getItem('vid') || '',
								skey: storage.getItem('wr_skey') || storage.getItem('skey') || storage.getItem('accessToken') || '',
								refreshToken: storage.getItem('refreshToken') || '',
								name: storage.getItem('wr_name') || storage.getItem('userName') || ''
							};
							const directCandidate = candidateFromObject(directText);
							if (directCandidate) return directCandidate;

							for (let i = 0; i < storage.length; i++) {
								const key = storage.key(i);
								if (!key) continue;
								const raw = storage.getItem(key);
								if (!raw) continue;

								try {
									const parsed = JSON.parse(raw);
									const found = deepScan(parsed, 0);
									if (found) return found;
								} catch (e) {
									// not JSON, ignore
								}
							}
						} catch (e) {}
						return null;
					}

					const localCandidate = scanStorage(window.localStorage);
					if (localCandidate) return localCandidate;

					const sessionCandidate = scanStorage(window.sessionStorage);
					if (sessionCandidate) return sessionCandidate;

					try {
						const nuxtRoots = [
							window.__NUXT__,
							window.$nuxt,
							window.__NUXT__ && window.__NUXT__.state,
							window.__NUXT__ && window.__NUXT__.data
						];
						for (const root of nuxtRoots) {
							const found = deepScan(root, 0);
							if (found) return found;
						}
					} catch (e) {}

					return null;
				})();
			`);
			return normalizeRuntimeAuthCandidate(raw);
		} catch (e) {
			return null;
		}
	}

	async function captureAuthFromHeaders(vid: string, skey: string): Promise<void> {
		if (loginCaptured || !loginWindow || loginWindow.isDestroyed()) return;
		loginCaptured = true;

		const sessionCookies = await getWereadSessionCookies(8, 250);
		const wrName = sessionCookies.find((c) => c.name === 'wr_name');
		const runtimeAuth = await extractRuntimeAuthFromPage();
		const userName = runtimeAuth?.name || (wrName?.value ? safeDecodeURIComponent(wrName.value) : vid);
		const refreshToken = runtimeAuth?.vid === vid ? runtimeAuth.refreshToken : '';

		setAuthTokens(vid, skey, refreshToken, userName, sessionCookies as any);
		sendToRenderer('login-status', { loggedIn: true, user: userName });
		loginWindow?.close();
	}

	function extractOAuthParams(rawUrl: string): { code: string; state: string } | null {
		try {
			const parsed = new URL(rawUrl);
			const sources = [
				parsed.search,
				parsed.hash.includes('?') ? parsed.hash.slice(parsed.hash.indexOf('?') + 1) : '',
				parsed.hash.includes('&') ? parsed.hash.slice(parsed.hash.indexOf('&') + 1) : '',
				parsed.hash
			];

			for (const source of sources) {
				const query = source.replace(/^[#?]/, '');
				if (!query) continue;

				const params = new URLSearchParams(query);
				const code = (params.get('code') || '').trim();
				const state = (params.get('state') || '').trim();
				if (code) {
					return { code, state };
				}
			}
		} catch (e) {}
		return null;
	}

	async function tryExchangeWxCodeFromUrl(rawUrl: string): Promise<boolean> {
		if (loginCaptured || wxCodeExchanging || !loginWindow || loginWindow.isDestroyed()) return false;
		const oauth = extractOAuthParams(rawUrl);
		if (!oauth) return false;

		wxCodeExchanging = true;
		try {
			const payload = {
				webCode: oauth.code,
				isAutoLogout: 0,
				isFromweb: 1,
				state: oauth.state,
				vid: ''
			};
			const result = await loginWindow.webContents.executeJavaScript(`
				(async function() {
					try {
						const payload = ${JSON.stringify(payload)};
						const resp = await fetch('/api/login/wxCode', {
							method: 'POST',
							credentials: 'include',
							headers: {
								'Accept': 'application/json',
								'Content-Type': 'application/json'
							},
							body: JSON.stringify(payload)
						});
						const text = await resp.text();
						let data = null;
						try {
							data = JSON.parse(text);
						} catch (e) {}
						return { ok: resp.ok, status: resp.status, data, text };
					} catch (e) {
						return { ok: false, status: 0, error: String(e && e.message ? e.message : e) };
					}
				})();
			`);

			const resultData = result?.data || {};
			const exchangedAuth = normalizeRuntimeAuthCandidate({
				vid: resultData.vid || resultData.userVid || resultData.localvid || resultData.user?.vid,
				skey:
					resultData.accessToken ||
					resultData.skey ||
					resultData.token ||
					resultData.user?.accessToken ||
					resultData.user?.skey ||
					resultData.user?.token,
				refreshToken: resultData.refreshToken || resultData.user?.refreshToken,
				name:
					resultData.name ||
					resultData.userName ||
					resultData.nickname ||
					resultData.user?.name ||
					resultData.user?.userName ||
					resultData.user?.nickname ||
					resultData.user?.nick
			});
			const hasLoginError = Boolean(
				resultData.errcode ||
				resultData.errCode ||
				resultData.succeed === false ||
				resultData.succeed === 0
			);

			if (result?.ok && !hasLoginError && exchangedAuth) {
				const runtimeAuth = await extractRuntimeAuthFromPage();
				const sessionCookies = await getWereadSessionCookies(8, 250);
				const wrName = sessionCookies.find((c) => c.name === 'wr_name');
				const userName =
					runtimeAuth?.name ||
					exchangedAuth.name ||
					(wrName?.value ? safeDecodeURIComponent(wrName.value) : exchangedAuth.vid);
				loginCaptured = true;
				setAuthTokens(
					exchangedAuth.vid,
					exchangedAuth.skey,
					String(resultData.refreshToken || runtimeAuth?.refreshToken || exchangedAuth.refreshToken || ''),
					userName,
					sessionCookies as any
				);
				sendToRenderer('login-status', { loggedIn: true, user: userName });
				loginWindow?.close();
				return true;
			}
			return false;
		} catch (e) {
			return false;
		} finally {
			wxCodeExchanging = false;
		}
	}

	async function getWereadSessionCookies(retries = 1, delayMs = 0): Promise<any[]> {
		for (let i = 0; i < retries; i++) {
			const electronCookies = await ses.cookies.get({});
			const normalizedCookies = normalizeWereadSessionCookies(electronCookies as any[]);
			if (hasWereadAuthCookies(normalizedCookies) || i === retries - 1) {
				return normalizedCookies;
			}
			if (delayMs > 0) {
				await new Promise((r) => setTimeout(r, delayMs));
			}
		}
		return [];
	}

	async function tryCaptureViaAuthenticatedProbe(): Promise<boolean> {
		if (loginCaptured || !loginWindow || loginWindow.isDestroyed()) return false;

		try {
			const probeResult = await loginWindow.webContents.executeJavaScript(`
				(async function() {
					function getCookie(name) {
						const value = "; " + document.cookie;
						const parts = value.split("; " + name + "=");
						if (parts.length === 2) return parts.pop().split(";").shift();
						return '';
					}

					const uid = getCookie('wr_vid') || localStorage.getItem('wr_vid');
					const endpoints = [];
					
					if (uid) {
						endpoints.push('/api/auth/getLoginInfo?uid=' + uid);
					}
					endpoints.push('/api/user/notebook');

					for (const url of endpoints) {
						try {
							const resp = await fetch(url, {
								method: 'GET',
								credentials: 'include',
								headers: { 'Accept': 'application/json, text/plain, */*' }
							});
							const text = await resp.text();
							let data = null;
							try {
								data = JSON.parse(text);
							} catch (e) {}

							const errCode = data && (data.errcode || data.errCode);
							const hasUserObject = Boolean(data && data.user && typeof data.user === 'object');
							const hasBooksArray = Boolean(data && Array.isArray(data.books));
							const authenticated = resp.ok && errCode !== -2012;

							if (authenticated && (hasUserObject || hasBooksArray || url === '/api/user/notebook')) {
								const user = (data && data.user) || {};
								return {
									authenticated: true,
									vid: String(user.vid || data?.vid || data?.userVid || ''),
									name: String(user.name || user.userName || user.nick || data?.name || ''),
									skey: String(user.skey || user.accessToken || data?.skey || data?.accessToken || ''),
									refreshToken: String(user.refreshToken || data?.refreshToken || '')
								};
							}
						} catch (e) {}
					}
					return { authenticated: false };
				})();
			`);

			if (!probeResult || !probeResult.authenticated) {
				return false;
			}

			const runtimeAuth = await extractRuntimeAuthFromPage();
			const probeAuth = normalizeRuntimeAuthCandidate({
				vid: probeResult.vid,
				skey: probeResult.skey,
				refreshToken: probeResult.refreshToken,
				name: probeResult.name
			});
			const tokenAuth = runtimeAuth || probeAuth;
			const normalizedCookies = await getWereadSessionCookies(4, 250);
			if (tokenAuth) {
				loginCaptured = true;
				setAuthTokens(
					tokenAuth.vid,
					tokenAuth.skey,
					tokenAuth.refreshToken,
					tokenAuth.name || '微信读书用户',
					normalizedCookies as any
				);
				sendToRenderer('login-status', { loggedIn: true, user: tokenAuth.name || '微信读书用户' });
				loginWindow?.close();
				return true;
			}

			if (normalizedCookies.length === 0) {
				return false;
			}

			loginCaptured = true;
			setCookies(normalizedCookies as any);
			const userName =
				typeof probeResult.name === 'string' && probeResult.name.trim().length > 0
					? probeResult.name.trim()
					: '微信读书用户';
			setSetting('user', userName);
			if (typeof probeResult.vid === 'string' && probeResult.vid.trim().length > 0) {
				setSetting('userVid', probeResult.vid.trim());
			}
			sendToRenderer('login-status', { loggedIn: true, user: userName });
			loginWindow?.close();
			return true;
		} catch (e) {
			return false;
		}
	}

	ses.webRequest.onCompleted(
		{ urls: ['https://weread.qq.com/api/login/wxCode'] },
		async (details) => {
			if (loginCaptured || wxCodeExchanging) return;
			if (details.statusCode === 200) {
				await new Promise((r) => setTimeout(r, 1000));
				const runtimeAuth = await extractRuntimeAuthFromPage();
				if (!loginCaptured && runtimeAuth) {
					loginCaptured = true;
					const sessionCookies = await getWereadSessionCookies(4, 250);
					setAuthTokens(
						runtimeAuth.vid,
						runtimeAuth.skey,
						runtimeAuth.refreshToken,
						runtimeAuth.name || runtimeAuth.vid,
						sessionCookies as any
					);
					sendToRenderer('login-status', { loggedIn: true, user: runtimeAuth.name || runtimeAuth.vid });
					loginWindow?.close();
					return;
				}
				await tryFetchUserInfoFromSession();
				if (!loginCaptured) {
					await tryCaptureViaAuthenticatedProbe();
				}
				if (!loginCaptured) {
					await tryCaptureCookiesFromSession();
				}
			}
		}
	);

	async function tryFetchUserInfoFromSession(): Promise<void> {
		if (loginCaptured || !loginWindow || loginWindow.isDestroyed()) return;

		const maxRetries = 10;

		for (let i = 0; i < maxRetries; i++) {
			if (loginCaptured || !loginWindow || loginWindow.isDestroyed()) return;

			try {
				const result = await extractRuntimeAuthFromPage();

				if (result) {
					loginCaptured = true;
					const userName = result.name || result.vid;
					const sessionCookies = await getWereadSessionCookies(4, 250);
					setAuthTokens(result.vid, result.skey, result.refreshToken, userName, sessionCookies as any);
					sendToRenderer('login-status', { loggedIn: true, user: userName });
					loginWindow?.close();
					return;
				}
			} catch (e) {
				// localStorage read failed, retrying
			}

			await new Promise((r) => setTimeout(r, 500));
		}
	}

	async function tryCaptureCookiesFromSession(): Promise<boolean> {
		if (loginCaptured || !loginWindow || loginWindow.isDestroyed()) return false;
		const electronCookies = await ses.cookies.get({});
		const normalizedCookies = normalizeWereadSessionCookies(electronCookies as any[]);
		const wrName = normalizedCookies.find((c) => c.name === 'wr_name');
		const wrVid = normalizedCookies.find((c) => c.name === 'wr_vid');
		const wrLocalVid = normalizedCookies.find((c) => c.name === 'wr_localvid');
		const wrSkey = normalizedCookies.find((c) => c.name === 'wr_skey');

		const vid = wrVid?.value || wrLocalVid?.value;
		
		if (wrSkey?.value && vid) {
			loginCaptured = true;
			const userName = wrName?.value ? safeDecodeURIComponent(wrName.value) : vid;
			const runtimeAuth = await extractRuntimeAuthFromPage();
			const refreshToken = runtimeAuth && runtimeAuth.vid === vid ? runtimeAuth.refreshToken : '';
			setAuthTokens(vid, wrSkey.value, refreshToken, userName, normalizedCookies as any);
			sendToRenderer('login-status', { loggedIn: true, user: userName });
			loginWindow?.close();
			return true;
		}

		if (vid && wrName?.value) {
			try {
				const skeyFromStorage = await loginWindow.webContents.executeJavaScript(`
					(function() {
						const keys = ['wr_skey', 'skey', 'accessToken'];
						for (const key of keys) {
							const val = localStorage.getItem(key);
							if (val) return val;
						}
						for (let i = 0; i < localStorage.length; i++) {
							const key = localStorage.key(i);
							if (key) {
								try {
									const val = localStorage.getItem(key);
									if (val) {
										const parsed = JSON.parse(val);
										if (parsed && parsed.skey) return parsed.skey;
										if (parsed && parsed.accessToken) return parsed.accessToken;
									}
								} catch(e) {}
							}
						}
						return null;
					})();
				`);

				if (skeyFromStorage) {
					loginCaptured = true;
					const userName = safeDecodeURIComponent(wrName.value);
					setAuthTokens(vid, skeyFromStorage, '', userName, normalizedCookies as any);
					sendToRenderer('login-status', { loggedIn: true, user: userName });
					loginWindow?.close();
					return true;
				}
			} catch (e) {
				// skey read from localStorage failed
			}
		}
		
		return false;
	}

	ses.cookies.on('changed', (_event, cookie) => {
		if (loginCaptured) return;
		if (cookie.domain?.includes('weread.qq.com') || cookie.domain?.includes('.qq.com')) {
			tryCaptureCookiesFromSession();
		}
	});

	loginWindow.webContents.on('did-navigate', async (_event, url) => {
		if (loginCaptured) return;
		
		if (url.includes('weread.qq.com') && url.includes('code=')) {
			const exchanged = await tryExchangeWxCodeFromUrl(url);
			if (exchanged) {
				return;
			}
		}
		
		if (url.includes('weread.qq.com/web/shelf') || 
			(url.includes('weread.qq.com') && !url.includes('#login') && !url.includes('code='))) {
			await new Promise((r) => setTimeout(r, 1500));
			if (!loginCaptured) {
				await tryFetchUserInfoFromSession();
			}
			if (!loginCaptured) {
				await tryCaptureViaAuthenticatedProbe();
			}
			if (!loginCaptured) {
				await tryCaptureCookiesFromSession();
			}
		}
	});

	loginWindow.webContents.on('did-navigate-in-page', async (_event, url) => {
		if (loginCaptured) return;
		
		if (url.includes('weread.qq.com') && url.includes('code=') && url.includes('#login')) {
			const exchanged = await tryExchangeWxCodeFromUrl(url);
			if (exchanged) {
				return;
			}
			await new Promise((r) => setTimeout(r, 2000));
			if (!loginCaptured) {
				await tryFetchUserInfoFromSession();
			}
			if (!loginCaptured) {
				await tryCaptureViaAuthenticatedProbe();
			}
			if (!loginCaptured) {
				await tryCaptureCookiesFromSession();
			}
		}
	});

	loginWindow.webContents.on('did-finish-load', async () => {
		if (loginCaptured) return;
		const url = loginWindow?.webContents.getURL() || '';
		if (url.includes('weread.qq.com') && !url.includes('#login') && !url.includes('code=')) {
			await new Promise((r) => setTimeout(r, 1000));
			await tryFetchUserInfoFromSession();
			if (!loginCaptured) {
				await tryCaptureViaAuthenticatedProbe();
			}
			if (!loginCaptured) {
				await tryCaptureCookiesFromSession();
			}
		}
	});

	loginWindow.on('closed', () => {
		loginWindow = null;
	});

	loginWindow.loadURL('https://weread.qq.com/#login');
}

// --- IPC Handlers ---

ipcMain.handle('get-login-status', () => {
	const settings = getSettings();
	return {
		loggedIn: isLoggedIn(),
		user: settings.user
	};
});

ipcMain.handle('login', () => {
	openLoginWindow();
	return { ok: true };
});

ipcMain.handle('logout', () => {
	clearCookies();
	return { loggedIn: false, user: '' };
});

ipcMain.handle('get-settings', () => {
	return getSettings();
});

ipcMain.handle('set-setting', (_event, key: string, value: any) => {
	setSetting(key as any, value);
	return { ok: true };
});

ipcMain.handle('select-folder', async () => {
	const result = await dialog.showOpenDialog(mainWindow!, {
		properties: ['openDirectory', 'createDirectory'],
		title: '选择笔记保存目录'
	});
	if (!result.canceled && result.filePaths.length > 0) {
		const folderPath = result.filePaths[0];
		setSetting('noteLocation', folderPath);
		return { path: folderPath };
	}
	return { path: null };
});

ipcMain.handle('sync', async (_event, force: boolean = false) => {
	await hydrateCookiesFromDefaultSession();
	if (!isLoggedIn()) {
		return { error: '请先登录微信读书' };
	}
	const noteLocation = getSettings().noteLocation;
	if (!noteLocation) {
		return { error: '请先设置笔记保存目录' };
	}
	if (!fs.existsSync(noteLocation)) {
		fs.mkdirSync(noteLocation, { recursive: true });
	}

	const progressCallback = (message: string, progress?: number) => {
		sendToRenderer('sync-progress', { message, progress });
	};

	setApiLogger((msg: string) => {
		sendToRenderer('sync-progress', { message: msg });
	});

	try {
		const syncer = new SyncNotebooks(progressCallback);
		const result = await syncer.syncNotebooks(force);
		return { ok: true, ...result };
	} catch (e) {
		const errMsg = (e as Error).message;
		sendToRenderer('sync-progress', { message: '同步出错: ' + errMsg });
		return { error: errMsg };
	}
});

ipcMain.handle('open-folder', () => {
	const noteLocation = getSettings().noteLocation;
	if (noteLocation && fs.existsSync(noteLocation)) {
		const { shell } = require('electron');
		shell.openPath(noteLocation);
	}
});

// --- App Lifecycle ---

app.whenReady().then(() => {
	initSettings();

	const templatePath = path.join(__dirname, 'assets', 'notebookTemplate.njk');
	if (!fs.existsSync(templatePath)) {
		const parentAssets = path.join(__dirname, '..', 'assets', 'notebookTemplate.njk');
		if (fs.existsSync(parentAssets)) {
			fs.mkdirSync(path.dirname(templatePath), { recursive: true });
			fs.copyFileSync(parentAssets, templatePath);
		}
	}

	createMainWindow();

	app.on('activate', () => {
		if (BrowserWindow.getAllWindows().length === 0) {
			createMainWindow();
		}
	});
});

app.on('window-all-closed', () => {
	if (process.platform !== 'darwin') {
		app.quit();
	}
});
