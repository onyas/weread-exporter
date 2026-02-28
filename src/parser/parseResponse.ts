import type {
	BookReview,
	BookReviewResponse,
	Chapter,
	ChapterHighlightReview,
	ChapterResponse,
	ChapterReview,
	Highlight,
	HighlightResponse,
	Metadata,
	Notebook,
	Review
} from '../core/models';
import { NodeHtmlMarkdown } from 'node-html-markdown';
import * as CryptoJS from 'crypto-js';
import { getSettings } from '../core/settings';
import dayjs from 'dayjs';

export const parseMetadata = (noteBook: any): Metadata => {
	const book = noteBook['book'];
	const cover: string = book['cover'].replace('/s_', '/t7_');
	const lastReadDate = dayjs(noteBook['sort'] * 1000).format('YYYY-MM-DD');
	const bookId = book['bookId'];
	const pcUrl = getPcUrl(bookId);
	const author = book['author'].replace(/\[(.*?)\]/g, '【$1】');
	const metaData: Metadata = {
		bookId: book['bookId'],
		author: author,
		title: book['title'],
		url: book['url'],
		cover: cover,
		publishTime: book['publishTime'],
		noteCount: noteBook['noteCount'],
		reviewCount: noteBook['reviewCount'],
		bookType: book['type'],
		lastReadDate: lastReadDate,
		pcUrl: pcUrl
	};
	return metaData;
};

const convertTagToBiLink = (review: string) => {
	return review.replace(/(?<=^|\s)#([^\s]+)/g, '[[$1]]');
};

export const parseHighlights = (
	highlightData: HighlightResponse,
	reviewData: BookReviewResponse
): Highlight[] => {
	const convertTags = getSettings().convertTags;

	if (!highlightData || !highlightData.updated) {
		return [];
	}

	return highlightData.updated.map((highlight) => {
		const highlightRange = highlight.range;
		let reviewContent: string | undefined;
		if (reviewData && reviewData.reviews) {
			const review = reviewData.reviews
				.map((r) => r.review)
				.find((r) => r.range === highlightRange);
			if (review) {
				reviewContent = convertTags ? convertTagToBiLink(review.content) : review.content;
			}
		}

		const chapterInfo = highlightData.chapters
			? highlightData.chapters.find((chapter) => chapter.chapterUid === highlight.chapterUid)
			: undefined;

		const intentMarkText = addIndentToParagraphs(highlight.markText) || '';
		return {
			bookmarkId: highlight.bookmarkId?.replace(/[_~]/g, '-'),
			created: highlight.createTime,
			createTime: dayjs(highlight.createTime * 1000).format('YYYY-MM-DD HH:mm:ss'),
			chapterUid: highlight.chapterUid,
			chapterIdx: chapterInfo?.chapterIdx || highlight.chapterUid,
			refMpReviewId: highlight.refMpReviewId,
			range: highlight.range,
			style: highlight.style,
			colorStyle: highlight.colorStyle,
			chapterTitle: chapterInfo?.title || '未知章节',
			markText: intentMarkText,
			reviewContent: addIndentToParagraphs(reviewContent)
		};
	});
};

const addIndentToParagraphs = (content: string | undefined): string | undefined => {
	if (content === undefined || content === '') {
		return content;
	}
	const paragraphs = content.split('\n');
	for (let i = 1; i < paragraphs.length; i++) {
		paragraphs[i] = '   ' + paragraphs[i];
	}
	return paragraphs.join('\n');
};

export const parseArticleHighlightReview = (
	chapters: Chapter[],
	highlights: Highlight[],
	reviews?: Review[]
): ChapterHighlightReview[] => {
	const chapterResult: ChapterHighlightReview[] = [];

	for (const chapter of chapters) {
		const refMpReviewId = chapter.refMpReviewId;
		const chapterTitle = chapter.title;

		const chapterHighlights = highlights
			.filter((highlight) => highlight.refMpReviewId === refMpReviewId)
			.sort((o1, o2) => {
				const o1Start = parseInt(o1.range.split('-')[0]);
				const o2Start = parseInt(o2.range.split('-')[0]);
				return o1Start - o2Start;
			});

		let chapterReviews: Review[] | undefined;
		if (chapterHighlights && chapterHighlights.length > 0 && reviews) {
			chapterReviews = reviews
				.filter((review) => refMpReviewId === review.refMpInfo?.reviewId)
				.sort((o1, o2) => {
					if (o1.range === undefined && o2.range === undefined) return 0;
					if (o1.range === undefined) return 1;
					if (o2.range === undefined) return -1;
					return parseInt(o1.range.split('-')[0]) - parseInt(o2.range.split('-')[0]);
				});
		}

		if (chapterHighlights && chapterHighlights.length > 0) {
			chapterResult.push({
				chapterTitle: chapterTitle,
				level: chapter.level,
				isMPChapter: chapter.isMPChapter,
				chapterReviews: chapterReviews,
				highlights: chapterHighlights
			});
		}
	}

	return chapterResult.sort((o1, o2) => (o1.chapterIdx ?? 0) - (o2.chapterIdx ?? 0));
};

export const parseChapterHighlightReview = (
	chapters: Chapter[],
	highlights: Highlight[],
	reviews?: Review[]
): ChapterHighlightReview[] => {
	const chapterResult: ChapterHighlightReview[] = [];
	const showEmptyChapterTitleToggle = getSettings().showEmptyChapterTitleToggle;

	for (const chapter of chapters) {
		const chapterUid = chapter.chapterUid;
		const chapterIdx = chapter.chapterIdx;
		const chapterTitle = chapter.title;

		const chapterHighlights = highlights
			.filter((highlight) => highlight.chapterUid === chapterUid)
			.sort((o1, o2) => {
				const o1Start = parseInt(o1.range.split('-')[0]);
				const o2Start = parseInt(o2.range.split('-')[0]);
				return o1Start - o2Start;
			});

		let chapterReviews: Review[] | undefined;
		if (chapterHighlights && chapterHighlights.length > 0 && reviews) {
			chapterReviews = reviews
				.filter((review) => chapterUid === review.chapterUid && review.type === 1)
				.sort((o1, o2) => {
					if (o1.range === undefined && o2.range === undefined) return 0;
					if (o1.range === undefined) return 1;
					if (o2.range === undefined) return -1;
					return parseInt(o1.range.split('-')[0]) - parseInt(o2.range.split('-')[0]);
				});
		}

		if ((chapterHighlights && chapterHighlights.length > 0) || showEmptyChapterTitleToggle) {
			chapterResult.push({
				chapterUid: chapterUid,
				chapterIdx: chapterIdx,
				chapterTitle: chapterTitle,
				level: chapter.level,
				isMPChapter: chapter.isMPChapter,
				chapterReviews: chapterReviews,
				highlights: chapterHighlights
			});
		}
	}

	return chapterResult.sort((o1, o2) => (o1.chapterIdx ?? 0) - (o2.chapterIdx ?? 0));
};

export const parseChapterResp = (
	chapterResp: ChapterResponse,
	highlightResp: HighlightResponse
): Chapter[] => {
	if (!chapterResp) {
		return [];
	}

	if (chapterResp.data && chapterResp.data.length > 0 && chapterResp.data[0].updated.length > 0) {
		return chapterResp.data[0].updated;
	}

	if (highlightResp.refMpInfos) {
		return highlightResp.refMpInfos.map((mpInfo) => {
			return {
				refMpReviewId: mpInfo.reviewId,
				updateTime: mpInfo.createTime,
				title: mpInfo.title,
				isMPChapter: 1,
				level: 2
			};
		});
	}
	return [];
};

export const parseReviews = (resp: BookReviewResponse): Review[] => {
	if (!resp || !resp.reviews) return [];
	const convertTags = getSettings().convertTags;
	return resp.reviews.map((reviewData) => {
		const review = reviewData.review;
		const created = review.createTime;
		const createTime = dayjs(created * 1000).format('YYYY-MM-DD HH:mm:ss');

		const mdContent = review.htmlContent
			? NodeHtmlMarkdown.translate(review.htmlContent)
			: null;
		const content = mdContent || review.content;
		const finalMdContent = convertTags ? convertTagToBiLink(content) : content;

		const reviewId: string = review.reviewId;
		return {
			bookId: review.bookId,
			created: created,
			createTime: createTime,
			chapterUid: review.chapterUid,
			chapterTitle: review.chapterTitle || review.refMpInfo?.title,
			content: convertTags ? convertTagToBiLink(review.content) : review.content,
			reviewId: reviewId?.replace(/[_~]/g, '-'),
			mdContent: finalMdContent,
			range: review.range,
			abstract: review.abstract,
			type: review.type
		};
	});
};

export const parseChapterReviews = (resp: BookReviewResponse): BookReview => {
	const reviews = parseReviews(resp);
	const chapterReviews = reviews.filter((review) => review.type === 1);

	chapterReviews.sort((o1, o2) => {
		if (o1.range === undefined && o2.range === undefined) return 0;
		if (o1.range === undefined) return 1;
		if (o2.range === undefined) return -1;
		return parseInt(o1.range.split('-')[0]) - parseInt(o2.range.split('-')[0]);
	});

	const entireReviews = reviews.filter((review) => review.type === 4);
	const chapterResult = new Map<number, ChapterReview>();

	for (const review of chapterReviews) {
		const chapterUid = review.chapterUid!;
		const chapterTitle = review.chapterTitle!;
		const existChapter = chapterResult.get(chapterUid);
		if (!existChapter) {
			const chapter: ChapterReview = {
				chapterUid: chapterUid,
				chapterTitle: chapterTitle,
				reviews: [],
				chapterReviews: []
			};
			if (review.range) {
				chapter.reviews.push(review);
			} else {
				chapter.chapterReviews!.push(review);
			}
			chapterResult.set(chapterUid, chapter);
		} else {
			if (review.range) {
				existChapter.reviews.push(review);
			} else {
				existChapter.chapterReviews!.push(review);
			}
		}
	}

	const chapterReviewResult: ChapterReview[] = Array.from(chapterResult.values()).sort(
		(o1, o2) => o1.chapterUid - o2.chapterUid
	);

	return {
		bookReviews: entireReviews,
		chapterReviews: chapterReviewResult
	};
};

const getFa = (id: string): [string, string[]] => {
	if (/^\d*$/.test(id)) {
		const c: string[] = [];
		for (let a = 0; a < id.length; a += 9) {
			const b = id.slice(a, Math.min(a + 9, id.length));
			c.push(parseInt(b, 10).toString(16));
		}
		return ['3', c];
	}
	let d = '';
	for (let i = 0; i < id.length; i++) {
		d += id.charCodeAt(i).toString(16);
	}
	return ['4', [d]];
};

const getPcUrl = (bookId: string): string => {
	const str = CryptoJS.MD5(bookId).toString(CryptoJS.enc.Hex);
	const fa = getFa(bookId);
	let strSub = str.substr(0, 3);
	strSub += fa[0];
	strSub += '2' + str.substr(str.length - 2, 2);

	for (let j = 0; j < fa[1].length; j++) {
		const n = fa[1][j].length.toString(16);
		if (n.length === 1) {
			strSub += '0' + n;
		} else {
			strSub += n;
		}
		strSub += fa[1][j];
		if (j < fa[1].length - 1) {
			strSub += 'g';
		}
	}

	if (strSub.length < 20) {
		strSub += str.substr(0, 20 - strSub.length);
	}

	strSub += CryptoJS.MD5(strSub).toString(CryptoJS.enc.Hex).substr(0, 3);
	return 'https://weread.qq.com/web/reader/' + strSub;
};
