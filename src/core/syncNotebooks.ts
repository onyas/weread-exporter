import ApiManager from './api';
import FileManager from './fileManager';
import { Metadata, Notebook, AnnotationFile, BookProgressResponse } from './models';
import {
	parseHighlights,
	parseMetadata,
	parseChapterHighlightReview,
	parseChapterReviews,
	parseReviews,
	parseChapterResp,
	parseArticleHighlightReview
} from '../parser/parseResponse';
import { getSettings } from './settings';

export type ProgressCallback = (message: string, progress?: number) => void;

export default class SyncNotebooks {
	private fileManager: FileManager;
	private apiManager: ApiManager;
	private onProgress: ProgressCallback;

	constructor(onProgress?: ProgressCallback) {
		this.fileManager = new FileManager();
		this.apiManager = new ApiManager();
		this.onProgress = onProgress || ((msg) => console.log(msg));
	}

	async syncNotebooks(force = false): Promise<{ total: number; updated: number; timeSeconds: string }> {
		this.onProgress('微信读书笔记同步开始...');
		const syncStartTime = Date.now();

		const metaDataArr = await this.getAllMetadata();
		const filterMetaArr = this.filterNoteMetas(force, metaDataArr);
		let syncedNotebooks = 0;

		this.onProgress(`共发现 ${metaDataArr.length} 本书，需要更新 ${filterMetaArr.length} 本`);

		for (const meta of filterMetaArr) {
			try {
				const notebook = await this.convertToNotebook(meta);
				await this.fileManager.saveNotebook(notebook);
				syncedNotebooks++;
				const progress = (syncedNotebooks / filterMetaArr.length) * 100;
				this.onProgress(
					`正在同步: ${meta.title} (${syncedNotebooks}/${filterMetaArr.length})`,
					progress
				);
			} catch (e) {
				console.error(`[weread] sync error for ${meta.title}`, e);
				this.onProgress(`同步失败: ${meta.title} - ${(e as Error).message}`);
			}
		}

		const syncTimeInSeconds = ((Date.now() - syncStartTime) / 1000).toFixed(2);
		this.onProgress(
			`同步完成! 总共 ${metaDataArr.length} 本书，本次更新 ${filterMetaArr.length} 本，耗时 ${syncTimeInSeconds} 秒`,
			100
		);

		return {
			total: metaDataArr.length,
			updated: filterMetaArr.length,
			timeSeconds: syncTimeInSeconds
		};
	}

	private async convertToNotebook(metaData: Metadata): Promise<Notebook> {
		const bookDetail = await this.apiManager.getBook(metaData.bookId);
		if (bookDetail && !bookDetail.errCode) {
			metaData.category = bookDetail.category;
			metaData.publisher = bookDetail.publisher;
			metaData.isbn = bookDetail.isbn;
			metaData.intro = bookDetail.intro;
			metaData.totalWords = bookDetail.totalWords;
			metaData.rating = `${(bookDetail.newRating || 0) / 10}%`;
		}

		const progress: BookProgressResponse | undefined = await this.apiManager.getProgress(metaData.bookId);
		if (progress && progress.book) {
			metaData.readInfo = {
				readingProgress: progress.book.progress,
				readingTime: progress.book.readingTime,
				readingBookDate: progress.book.startReadingTime,
				finishedDate: progress.book.finishTime
			};
		}

		const highlightResp = await this.apiManager.getNotebookHighlights(metaData.bookId);
		const reviewResp = await this.apiManager.getNotebookReviews(metaData.bookId);
		const chapterResp = await this.apiManager.getChapters(metaData.bookId);
		const highlights = parseHighlights(highlightResp, reviewResp);
		const reviews = parseReviews(reviewResp);
		const chapters = parseChapterResp(chapterResp, highlightResp);

		let chapterHighlightReview;
		if (metaData.bookType === 3) {
			chapterHighlightReview = parseArticleHighlightReview(chapters, highlights, reviews);
		} else {
			chapterHighlightReview = parseChapterHighlightReview(chapters, highlights, reviews);
		}

		const bookReview = parseChapterReviews(reviewResp);
		return {
			metaData: metaData,
			chapterHighlights: chapterHighlightReview,
			bookReview: bookReview
		};
	}

	private filterNoteMetas(force: boolean, metaDataArr: Metadata[]): Metadata[] {
		const localFiles: AnnotationFile[] = this.fileManager.getNotebookFiles();
		const duplicateBookSet = this.getDuplicateBooks(metaDataArr);
		const settings = getSettings();
		const filterMetaArr: Metadata[] = [];

		for (const metaData of metaDataArr) {
			if (!settings.saveArticleToggle && metaData.bookType === 3) {
				continue;
			}
			if (metaData.noteCount < settings.noteCountLimit) {
				continue;
			}
			const localNotebookFile = this.getLocalNotebookFile(metaData, localFiles, force);
			if (localNotebookFile && !localNotebookFile.new) {
				continue;
			}
			if (settings.notesBlacklist.includes(metaData.bookId)) {
				continue;
			}
			metaData.file = localNotebookFile ?? undefined;
			if (duplicateBookSet.has(metaData.title)) {
				metaData.duplicate = true;
			}
			filterMetaArr.push(metaData);
		}
		return filterMetaArr;
	}

	private async getAllMetadata(): Promise<Metadata[]> {
		const noteBookResp: any[] = await this.apiManager.getNotebooksWithRetry();
		return noteBookResp.map((noteBook) => parseMetadata(noteBook));
	}

	private getDuplicateBooks(metaDatas: Metadata[]): Set<string> {
		const bookArr = metaDatas.map((m) => m.title);
		const seen = new Set<string>();
		const duplicates = new Set<string>();
		for (const title of bookArr) {
			if (seen.has(title)) {
				duplicates.add(title);
			}
			seen.add(title);
		}
		return duplicates;
	}

	private getLocalNotebookFile(
		notebookMeta: Metadata,
		localFiles: AnnotationFile[],
		force: boolean
	): AnnotationFile | null {
		const localFile = localFiles.find((file) => file.bookId === notebookMeta.bookId) || null;
		if (localFile) {
			if (
				localFile.noteCount === notebookMeta.noteCount &&
				localFile.reviewCount === notebookMeta.reviewCount &&
				!force
			) {
				localFile.new = false;
			} else {
				localFile.new = true;
			}
			return localFile;
		}
		return null;
	}
}
