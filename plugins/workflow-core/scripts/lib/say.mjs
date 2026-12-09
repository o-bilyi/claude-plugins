// Checks and renders a message to the user: short points and one question.

import { DEFAULT_LIMITS } from './config.mjs';

const KINDS = ['understand', 'ask', 'report'];

// Inline code counts as one word.
function countWords(text) {
	return text
		.replace(/`[^`]*`/g, 'CODE')
		.split(/\s+/)
		.filter(Boolean).length;
}

export function say(kind, message, limits = DEFAULT_LIMITS) {
	if (message === null || typeof message !== 'object' || Array.isArray(message)) {
		return { issues: ['message must be a JSON object'] };
	}
	const { points = [], question, details } = message;
	const issues = [];
	if (!KINDS.includes(kind)) issues.push(`kind must be one of ${KINDS.join(', ')}`);
	if (!Array.isArray(points) || !points.every(p => typeof p === 'string')) {
		issues.push('points must be an array of strings');
	}
	for (const [name, value] of [
		['question', question],
		['details', details],
	]) {
		if (value !== undefined && typeof value !== 'string') issues.push(`${name} must be a string`);
	}
	if (issues.length) return { issues };
	if (points.length > limits.points) issues.push(`points: ${points.length} > ${limits.points}`);
	points.forEach((p, i) => {
		const count = countWords(p);
		if (count > limits.words) issues.push(`words: point ${i + 1} has ${count} > ${limits.words}`);
	});
	if (question !== undefined && countWords(question) > limits.words) {
		issues.push(`words: question has ${countWords(question)} > ${limits.words}`);
	}
	if (points.some(p => p.includes('?')) || (kind !== 'report' && !question)) {
		issues.push('one question: put it in `question`, not in a point; understand and ask need one');
	}
	const lines = points.map(p => `- ${p}`);
	if (question) lines.push('', `**${question}**`);
	return { issues, text: lines.join('\n') };
}
