import * as yaml from 'js-yaml';
import * as fs from 'fs';
import type { Notebook } from '../core/models';
import { formatTimeDuration, formatTimestampToDate } from './dateUtil';
import { getSettings } from '../core/settings';

type FrontMatterContent = {
	doc_type: string;
	bookId: string;
	noteCount: number;
	reviewCount: number;
	author?: string;
	cover?: string;
	readingStatus?: string;
	progress?: string;
	readingTime?: string;
	totalReadDay?: number;
	readingDate?: string;
	finishedDate?: string;
};

export const frontMatterDocType = 'weread-highlights-reviews';

const ReadingStatus: Record<number, string> = {
	1: '未标记',
	2: '在读',
	3: '读过',
	4: '读完'
};

export const buildFrontMatter = (
	markdownContent: string,
	noteBook: Notebook,
	existFilePath?: string
): string => {
	const frontMatter: FrontMatterContent = {
		doc_type: frontMatterDocType,
		bookId: noteBook.metaData.bookId,
		reviewCount: noteBook.metaData.reviewCount,
		noteCount: noteBook.metaData.noteCount
	};

	const settings = getSettings();

	if (settings.saveReadingInfoToggle) {
		frontMatter.author = noteBook.metaData.author;
		frontMatter.cover = noteBook.metaData.cover;

		const readInfo = noteBook.metaData.readInfo;
		if (readInfo) {
			frontMatter.readingStatus = ReadingStatus[readInfo.markedStatus ?? 1];
			frontMatter.progress =
				readInfo.readingProgress === undefined ? '-1' : readInfo.readingProgress + '%';
			frontMatter.totalReadDay = readInfo.totalReadDay;
			frontMatter.readingTime = formatTimeDuration(readInfo.readingTime);
			frontMatter.readingDate = formatTimestampToDate(readInfo.readingBookDate);
			if (readInfo.finishedDate) {
				frontMatter.finishedDate = formatTimestampToDate(readInfo.finishedDate);
			}
		}
	}

	let existFrontMatter: Record<string, any> = {};
	if (existFilePath && fs.existsSync(existFilePath)) {
		const fileContent = fs.readFileSync(existFilePath, 'utf-8');
		existFrontMatter = parseFrontMatterFromContent(fileContent);
	}

	const idx = markdownContent.indexOf('---');
	if (idx !== -1) {
		const startInd = markdownContent.indexOf('---') + 4;
		const endInd = markdownContent.substring(startInd).indexOf('---') - 1;
		const templateYmlRaw = markdownContent.substring(startInd, startInd + endInd);
		let templateFrontMatter: Record<string, any> = {};
		try {
			templateFrontMatter = (yaml.load(templateYmlRaw) as Record<string, any>) || {};
		} catch {
			templateFrontMatter = {};
		}
		const freshMarkdownContent = markdownContent.substring(startInd + endInd + 4);
		const freshFrontMatter = { ...existFrontMatter, ...frontMatter, ...templateFrontMatter };
		const frontMatterStr = yaml.dump(freshFrontMatter, { lineWidth: -1 });
		return '---\n' + frontMatterStr + freshMarkdownContent;
	}

	const frontMatterStr = yaml.dump(frontMatter, { lineWidth: -1 });
	return '---\n' + frontMatterStr + '---\n' + markdownContent;
};

export const parseFrontMatterFromContent = (content: string): Record<string, any> => {
	const match = content.match(/^---\n([\s\S]*?)\n---/);
	if (!match) return {};
	try {
		const parsed = yaml.load(match[1]) as Record<string, any>;
		return parsed || {};
	} catch {
		return {};
	}
};
