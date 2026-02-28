import * as nunjucks from 'nunjucks';
import type { Notebook, RenderTemplate } from './models';
import { getSettings } from './settings';

function addReplaceFilter(env: nunjucks.Environment): void {
	env.addFilter('replace', function (str: string, pattern: any, replacement: string) {
		if (!str) return '';

		if (typeof pattern === 'string') {
			try {
				if (pattern.startsWith('/') && pattern.lastIndexOf('/') > 0) {
					const regexBody = pattern.slice(1, pattern.lastIndexOf('/'));
					const flags = pattern.slice(pattern.lastIndexOf('/') + 1);
					pattern = new RegExp(regexBody, flags);
				} else {
					return str.replaceAll(pattern, replacement);
				}
			} catch {
				return String(str).replaceAll(pattern, replacement);
			}
		}
		if (pattern instanceof RegExp) {
			return String(str).replace(pattern, replacement);
		}
		return String(str).replaceAll(pattern, replacement);
	});
}

export class Renderer {
	private defaultEnv: nunjucks.Environment;

	constructor() {
		this.defaultEnv = new nunjucks.Environment(null, { autoescape: false });
		addReplaceFilter(this.defaultEnv);
	}

	validate(template: string): boolean {
		try {
			nunjucks.renderString(template, {});
			return true;
		} catch (error) {
			console.error('validate weread template error', error);
			return false;
		}
	}

	render(entry: Notebook): string {
		const { metaData, chapterHighlights, bookReview } = entry;

		const context: RenderTemplate = {
			metaData,
			chapterHighlights,
			bookReview
		};

		const settings = getSettings();
		const template = settings.template;
		const trimBlocks = settings.trimBlocks;

		if (trimBlocks) {
			const env = new nunjucks.Environment(null, {
				autoescape: false,
				trimBlocks: true,
				lstripBlocks: true
			});
			addReplaceFilter(env);
			return env.renderString(template, context);
		} else {
			return this.defaultEnv.renderString(template, context);
		}
	}
}
