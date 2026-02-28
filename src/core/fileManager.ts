import * as fs from 'fs';
import * as path from 'path';
import { Renderer } from './templateRenderer';
import { sanitizeTitle } from '../utils/sanitizeTitle';
import { AnnotationFile, Metadata, Notebook } from './models';
import { frontMatterDocType, buildFrontMatter, parseFrontMatterFromContent } from '../utils/frontmatter';
import { getSettings } from './settings';

export default class FileManager {
	private renderer: Renderer;

	constructor() {
		this.renderer = new Renderer();
	}

	public async saveNotebook(notebook: Notebook): Promise<void> {
		const localFile = notebook.metaData.file;
		if (localFile) {
			if (localFile.new) {
				const existingPath = localFile.filePath;
				const freshContent = this.renderer.render(notebook);
				const fileContent = buildFrontMatter(freshContent, notebook, existingPath);
				fs.writeFileSync(existingPath, fileContent, 'utf-8');
			}
		} else {
			const newFilePath = this.getNewNotebookFilePath(notebook);
			const markdownContent = this.renderer.render(notebook);
			const fileContent = buildFrontMatter(markdownContent, notebook);
			fs.writeFileSync(newFilePath, fileContent, 'utf-8');
		}
	}

	public getNotebookFiles(): AnnotationFile[] {
		const noteLocation = getSettings().noteLocation;
		if (!noteLocation || !fs.existsSync(noteLocation)) {
			return [];
		}
		const mdFiles = this.getAllMarkdownFiles(noteLocation);
		const result: AnnotationFile[] = [];

		for (const filePath of mdFiles) {
			const content = fs.readFileSync(filePath, 'utf-8');
			const frontmatter = parseFrontMatterFromContent(content);
			if (frontmatter['doc_type'] === frontMatterDocType) {
				result.push({
					filePath,
					bookId: frontmatter['bookId'],
					reviewCount: frontmatter['reviewCount'] ?? 0,
					noteCount: frontmatter['noteCount'] ?? 0,
					new: true
				});
			}
		}

		return result;
	}

	public getAnnotationFileFromPath(filePath: string): AnnotationFile | null {
		if (!fs.existsSync(filePath)) return null;
		const content = fs.readFileSync(filePath, 'utf-8');
		const frontmatter = parseFrontMatterFromContent(content);
		if (frontmatter['doc_type'] === frontMatterDocType && frontmatter['bookId']) {
			return {
				filePath,
				bookId: frontmatter['bookId'],
				reviewCount: frontmatter['reviewCount'] ?? 0,
				noteCount: frontmatter['noteCount'] ?? 0,
				new: false
			};
		}
		return null;
	}

	private getAllMarkdownFiles(dir: string): string[] {
		const results: string[] = [];
		if (!fs.existsSync(dir)) return results;

		const entries = fs.readdirSync(dir, { withFileTypes: true });
		for (const entry of entries) {
			const fullPath = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				results.push(...this.getAllMarkdownFiles(fullPath));
			} else if (entry.isFile() && entry.name.endsWith('.md')) {
				results.push(fullPath);
			}
		}
		return results;
	}

	private getNewNotebookFilePath(notebook: Notebook): string {
		const noteLocation = getSettings().noteLocation;
		const subFolder = this.getSubFolderPath(notebook.metaData);
		const folderPath = subFolder ? path.join(noteLocation, subFolder) : noteLocation;

		if (!fs.existsSync(folderPath)) {
			fs.mkdirSync(folderPath, { recursive: true });
		}

		const fileName = this.getFileName(notebook.metaData);
		return path.join(folderPath, fileName + '.md');
	}

	private getFileName(metaData: Metadata): string {
		const settings = getSettings();
		const fileNameType = settings.fileNameType;
		const baseFileName = sanitizeTitle(metaData.title);
		const removeParens = settings.removeParens;
		const whitelistRaw = settings.removeParensWhitelist || '';
		const whitelistArr = whitelistRaw
			.split(/\r?\n/)
			.map((s) => s.trim())
			.filter(Boolean);
		const isWhitelisted = whitelistArr.some((keyword) => baseFileName.includes(keyword));
		let fileName = baseFileName;
		if (removeParens && !isWhitelisted) {
			fileName = baseFileName.replace(/（.*）/g, '');
		}

		switch (fileNameType) {
			case 'BOOK_ID':
				return metaData.bookId;
			case 'BOOK_NAME_AUTHOR':
				if (metaData.duplicate) {
					return `${fileName}-${metaData.author}-${metaData.bookId}`;
				}
				return `${fileName}-${metaData.author}`;
			case 'BOOK_NAME_BOOKID':
				return `${fileName}-${metaData.bookId}`;
			case 'BOOK_NAME':
				if (metaData.duplicate) {
					return `${fileName}-${metaData.bookId}`;
				}
				return fileName;
			default:
				return fileName;
		}
	}

	private getSubFolderPath(metaData: Metadata): string {
		const folderType = getSettings().subFolderType;
		if (folderType === 'title') {
			return metaData.title;
		} else if (folderType === 'category') {
			if (metaData.category) {
				return metaData.category.split('-')[0];
			}
			return metaData.author === '公众号' ? '公众号' : '未分类';
		}
		return '';
	}
}
