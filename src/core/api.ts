import { getSettings, setCookies, clearCookies, setAuthTokens } from './settings';
import { getCookieString } from '../utils/cookiesUtil';
import { Cookie, parse, splitCookiesString } from 'set-cookie-parser';
import {
	HighlightResponse,
	BookReviewResponse,
	ChapterResponse,
	BookDetailResponse,
	BookProgressResponse
} from './models';

export type SyncLogger = (message: string) => void;

let logger: SyncLogger = console.log;

export function setApiLogger(fn: SyncLogger) {
	logger = fn;
}

export default class ApiManager {
	readonly baseUrl: string = 'https://weread.qq.com';

	private getAuthMode(): 'token' | 'cookie' | 'none' {
		const settings = getSettings();
		if (settings.userVid && settings.skey) return 'token';
		if (settings.cookies.length > 0) return 'cookie';
		return 'none';
	}

	private getHeaders(): Record<string, string> {
		const settings = getSettings();
		const headers: Record<string, string> = {
			'User-Agent':
				'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36',
			'Accept-Encoding': 'gzip, deflate, br',
			'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
			Accept: 'application/json, text/plain, */*',
			'Content-Type': 'application/json'
		};

		if (settings.userVid && settings.skey) {
			headers['x-vid'] = settings.userVid;
			headers['x-skey'] = settings.skey;
		}

		if (settings.cookies.length > 0) {
			headers['Cookie'] = getCookieString(settings.cookies);
		}

		return headers;
	}

	private isAuthExpiredResponse(resp: Response, json: any): boolean {
		const errCode = json && (json.errcode ?? json.errCode);
		return resp.status === 401 || Number(errCode) === -2012;
	}

	private async assertAuthenticatedResponse(resp: Response, json: any, action: string): Promise<void> {
		if (!this.isAuthExpiredResponse(resp, json)) {
			return;
		}
		logger(`${action}失败：微信读书详情接口登录态失效，正在尝试刷新...`);
		await this.refreshCookie();
		throw new Error(`${action}失败：微信读书登录态失效，请重新扫码登录`);
	}

	private isAuthExpiredError(error: unknown): boolean {
		return error instanceof Error && error.message.includes('登录态失效');
	}

	async refreshCookie(): Promise<boolean> {
		const settings = getSettings();
		
		if (settings.userVid && settings.skey) {
			if (!settings.refreshToken) {
				logger('当前登录缺少refreshToken，请重新登录');
				clearCookies();
				return false;
			}
			try {
				const resp = await fetch(`${this.baseUrl}/api/login/refresh`, {
					method: 'POST',
					headers: {
						'Content-Type': 'application/json',
						'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36',
						Accept: 'application/json'
					},
					body: JSON.stringify({
						vid: settings.userVid,
						refreshToken: settings.refreshToken
					})
				});
				
				if (resp.ok) {
					const json = await resp.json();
					if (json.succeed && json.accessToken) {
						const nextRefreshToken =
							typeof json.refreshToken === 'string' && json.refreshToken.trim().length > 0
								? json.refreshToken
								: settings.refreshToken;
						setAuthTokens(settings.userVid, json.accessToken, nextRefreshToken, settings.user);
						logger('Token刷新成功');
						return true;
					}
				}
				logger('Token刷新失败，请重新登录');
				clearCookies();
				return false;
			} catch (e) {
				logger('刷新Token出错: ' + (e as Error).message);
				clearCookies();
				return false;
			}
		}

		try {
			const resp = await fetch(this.baseUrl, {
				method: 'HEAD',
				headers: this.getHeaders(),
				redirect: 'manual'
			});
			const respCookie = resp.headers.get('set-cookie');
			if (respCookie && this.checkCookies(respCookie)) {
				logger('Cookie已过期，尝试刷新Cookie成功');
				this.updateCookies(respCookie);
				return true;
			} else {
				logger('尝试刷新Cookie失败');
				return false;
			}
		} catch (e) {
			logger('刷新Cookie出错: ' + (e as Error).message);
			return false;
		}
	}

	async getNotebooksWithRetry(): Promise<any[]> {
		let noteBookResp = await this.getNotebooks();
		if (!noteBookResp || noteBookResp.length === 0) {
			const refreshed = await this.refreshCookie();
			if (refreshed) {
				noteBookResp = await this.getNotebooks();
			}
		}
		if (!noteBookResp || noteBookResp.length === 0) {
			logger('长时间未登录，登录已失效，请重新扫码登录！');
			clearCookies();
			throw Error('get weread notebook error after retry');
		}
		return noteBookResp;
	}

	async getNotebooks(): Promise<any[]> {
		let noteBooks: any[] = [];
		try {
			const resp = await fetch(`${this.baseUrl}/api/user/notebook`, {
				method: 'GET',
				headers: this.getHeaders()
			});

			const json = await resp.json();

			if (resp.status === 401 || json.errcode === -2012 || json.errCode === -2012) {
				logger(`认证过期 (${this.getAuthMode()})，正在刷新...`);
				await this.refreshCookie();
				return noteBooks;
			}

			if (json.errcode || json.errCode) {
				logger(`获取书架失败: ${json.errmsg || json.errMsg || 'unknown error'}`);
				return noteBooks;
			}

			const respCookie = resp.headers.get('set-cookie');
			if (respCookie) {
				this.updateCookies(respCookie);
			}

			noteBooks = json.books || [];
		} catch (e) {
			logger('获取书架出错: ' + (e as Error).message);
			await this.refreshCookie();
		}

		return noteBooks;
	}

	async getBook(bookId: string): Promise<BookDetailResponse | undefined> {
		try {
			const resp = await fetch(`${this.baseUrl}/web/book/info?bookId=${bookId}`, {
				method: 'GET',
				headers: this.getHeaders()
			});
			const json = await resp.json();
			await this.assertAuthenticatedResponse(resp, json, '获取书籍详情');
			return json;
		} catch (e) {
			logger('获取书籍详情出错: ' + (e as Error).message);
		}
	}

	async getNotebookHighlights(bookId: string): Promise<HighlightResponse> {
		try {
			const resp = await fetch(`${this.baseUrl}/web/book/bookmarklist?bookId=${bookId}`, {
				method: 'GET',
				headers: this.getHeaders()
			});
			const json = await resp.json();
			await this.assertAuthenticatedResponse(resp, json, '获取划线');
			return json;
		} catch (e) {
			if (this.isAuthExpiredError(e)) throw e;
			logger('获取划线出错: ' + bookId + ' - ' + (e as Error).message);
			return { synckey: 0, updated: [], removed: [], chapters: [], book: {} as any };
		}
	}

	async getNotebookReviews(bookId: string): Promise<BookReviewResponse> {
		try {
			const url = `${this.baseUrl}/web/review/list?bookId=${bookId}&listType=11&mine=1&synckey=0`;
			const resp = await fetch(url, {
				method: 'GET',
				headers: this.getHeaders()
			});
			const json = await resp.json();
			await this.assertAuthenticatedResponse(resp, json, '获取书评');
			return json;
		} catch (e) {
			if (this.isAuthExpiredError(e)) throw e;
			logger('获取书评出错: ' + bookId + ' - ' + (e as Error).message);
			return { synckey: 0, totalCount: 0, reviews: [], removed: [], atUsers: [], refUsers: [], columns: [], hasMore: 0 };
		}
	}

	async getChapters(bookId: string): Promise<ChapterResponse> {
		try {
			const url = `${this.baseUrl}/web/book/chapterInfos`;
			const resp = await fetch(url, {
				method: 'POST',
				headers: this.getHeaders(),
				body: JSON.stringify({ bookIds: [bookId] })
			});
			const json = await resp.json();
			await this.assertAuthenticatedResponse(resp, json, '获取章节');
			return json;
		} catch (e) {
			if (this.isAuthExpiredError(e)) throw e;
			logger('获取章节出错: ' + bookId + ' - ' + (e as Error).message);
			return { data: [] };
		}
	}

	async getProgress(bookId: string): Promise<BookProgressResponse | undefined> {
		try {
			const url = `${this.baseUrl}/web/book/getProgress?bookId=${bookId}`;
			const resp = await fetch(url, {
				method: 'GET',
				headers: this.getHeaders()
			});
			return await resp.json();
		} catch (e) {
			logger('获取阅读进度出错: ' + bookId);
		}
	}

	private checkCookies(respCookie: string): boolean {
		let refreshCookies: Cookie[];
		if (Array.isArray(respCookie)) {
			refreshCookies = parse(respCookie);
		} else {
			const arrCookies = splitCookiesString(respCookie);
			refreshCookies = parse(arrCookies);
		}
		const wrName = refreshCookies.find((cookie) => cookie.name === 'wr_name');
		return wrName !== undefined && wrName.value !== '';
	}

	private updateCookies(respCookie: string): void {
		let refreshCookies: Cookie[];
		if (Array.isArray(respCookie)) {
			refreshCookies = parse(respCookie);
		} else {
			const arrCookies = splitCookiesString(respCookie);
			refreshCookies = parse(arrCookies);
		}
		const cookies = [...getSettings().cookies];
		cookies.forEach((cookie) => {
			const newCookie = refreshCookies.find((freshCookie) => freshCookie.name === cookie.name);
			if (newCookie) {
				cookie.value = newCookie.value;
			}
		});
		setCookies(cookies, { preserveTokens: true });
	}
}
