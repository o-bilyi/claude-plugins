import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentModel } from './config.mjs';
import { lessonsFor } from './lessons.mjs';
import { testsFirst } from './plan.mjs';
import { addEvent, outerName, planPath, runItem, writeRun } from './runstate.mjs';

export const WC = fileURLToPath(new URL('../wc.mjs', import.meta.url));

const ANSWERS = ['continue', 'accept', 'stop'];

export const CHOICES = ['fix', 'keep', ...ANSWERS];

const MEANS = {
	fix: 'fix: at an item question, fix the findings of the item in the same item',
	continue:
		'continue: go on; your words go to the agent, with one more round when the rounds are used',
	keep: 'keep: at a plan question, keep the plan as it is; your words go to the implementer (for a missing file, to the reviewer, and no agent starts)',
	accept: 'accept: end the run as ACCEPTED (at a red question: accept the changed tests)',
	stop: 'stop: end the run as FAIL (at an item question: as STOPPED, with the items that are done)',
};

// The meaning of a choice that is different at one kind of question.
const MEANS_OF = {
	holds: {
		continue:
			'continue: the (holds) mark is wrong: the test must fail before the code, and the code makes it pass',
		keep: 'keep: the (holds) mark is right; your words go to the implementer',
	},
	spec: {
		continue:
			'continue: apply the drops whose S-IDs are in your words (for example "S1 S3"); "none" keeps every entry',
	},
	lessons: {
		continue:
			'continue: write the lessons whose IDs are in your words (for example "L1 L3"); "none" writes no lesson',
	},
	test: {
		continue:
			'continue: the user agrees that the test is wrong: the implementer changes it with the words of the user',
		keep: 'keep: the user does not agree: the test stays as it is; your words go to the implementer',
	},
	plan: {
		continue:
			'continue: the user agrees with the change: the planner writes a new item from the reason and the words of the user',
	},
};

// The choices that fit each kind of question.
export const VALID = {
	preflight: ['continue', 'stop'],
	plan: ['continue', 'keep', 'stop'],
	test: ['continue', 'keep', 'stop'],
	finding: ['continue', 'stop'],
	check: ['continue', 'stop'],
	environment: ANSWERS,
	cause: ['continue', 'stop'],
	item: ['fix', 'continue', 'stop'],
	red: ANSWERS,
	round: ANSWERS,
	review: ANSWERS,
	holds: ['continue', 'keep', 'stop'],
	lessons: ['continue'],
	spec: ['continue'],
	api: ['continue', 'stop'],
};

export const FIX = 'implementer-fix';

const CALL_AGENT =
	'Call the Agent tool with AGENT as `subagent_type`, NAME as `name`, MODEL as `model` when it is there, and PROMPT as `prompt`.';

let shown = 0;
let extra = [];

// A line that the next action prints before its WHY line.
export const addLine = line => extra.push(line);

// Prints one action: its name, its fields, the WHY line, and a body that comes last. A call of `next`
// or `decide` prints one action only.
export function show(type, fields, why, body) {
	if (shown++) throw new Error(`a second action (${type})`);
	const lines = [`ACTION: ${type}`];
	for (const [key, value] of Object.entries(fields)) if (value) lines.push(`${key}: ${value}`);
	lines.push(...extra, `WHY: ${why}`);
	if (body) lines.push(body);
	console.log(lines.join('\n'));
	return 0;
}

// `next` and `decide` start with no action shown.
export function resetShown() {
	shown = 0;
	extra = [];
}

export const implementerName = task => {
	if (task === 'final') return FIX;
	return task ? `implementer-${task}` : 'implementer';
};

export const roundLimit = (c, run) => c.config.process.maxRounds + run.extraRounds;

// A message body goes to a file in the `messages` folder. The agent gets one line that names the file.
// A filled prompt of more than LONG_PROMPT lines goes to a file too.
const LONG_PROMPT = 20;

function stash(c, run, name, text, suffix = '') {
	const file = join(
		c.dir,
		'messages',
		`${outerName(run, name)}-${(run.events ?? []).length}${suffix}.md`
	);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, text);
	return file;
}

export const brief = (c, run, name, text) =>
	`Read the file ${stash(c, run, name, text)}. It has the full message.`;

export function promptLine(c, run, name, prompt, label = outerName(run, name)) {
	if (prompt.split('\n').length <= LONG_PROMPT) return prompt;
	return `You are ${label}. Read the file ${stash(c, run, name, prompt, '-prompt')}. It has your full prompt.`;
}

// `prompt` is a function of the run: the start is in the events before the prompt names the agent.
export function sendAgent(c, run, { agent, name, stage, why, prompt, message }) {
	// The planner of a replan ends with `item --set`, not with a `result`: nothing waits for its name.
	Object.assign(run, { stage, awaiting: agent === 'planner' ? [] : [name], message });
	addEvent(run, 'agent', name);
	writeRun(c.dir, run);
	return show(
		'agent',
		{
			AGENT: `workflow-core:${agent}`,
			NAME: outerName(run, name),
			// A fix round starts a new implementer on opus.
			MODEL: agent === 'implementer' && run.round > 0 ? 'opus' : agentModel(c.config, agent),
		},
		why,
		`${CALL_AGENT}\nPROMPT:\n${promptLine(c, run, name, prompt(run))}`
	);
}

export function sendMessage(c, run, { name, stage, why, text }) {
	Object.assign(run, { stage, awaiting: [name], message: { name, text } });
	addEvent(run, 'message', name);
	writeRun(c.dir, run);
	const to = outerName(run, name);
	return show(
		'message',
		{ TO: to },
		why,
		`MESSAGE:\n${brief(c, run, name, text)}\n\nSend this with SendMessage to ${to}. If that agent is lost, run \`node "${WC}" next --fresh\`.`
	);
}

export function showAsk(run) {
	return show(
		'ask',
		{ QUESTION: run.ask.question },
		run.ask.why,
		[
			'Show the question to the user. Then run one of these, with the words of the user on stdin:',
			...VALID[run.ask.kind].map(
				choice =>
					`- node "${WC}" next decide ${choice} -   (${(MEANS_OF[run.ask.kind] ?? MEANS)[choice] ?? MEANS[choice]})`
			),
		].join('\n')
	);
}

// A duration differs between two runs of the same check.
const DURATION = /\bduration_ms [\d.]+|\b\d+(?:\.\d+)?m?s\b/g;

// The same for the same question of the same item.
const askKey = (item, kind, text) =>
	createHash('sha256')
		.update(JSON.stringify([item ?? null, kind, text.replace(DURATION, '')]))
		.digest('hex');

// `resume` is the message that `decide continue` sends to the implementer, with one more round.
// `same` is the text of the key: a question with raw output gives the part that no new run changes.
export function ask(c, run, kind, question, why, resume, same = question) {
	run.ask = { kind, question, why, ...(resume && { resume }) };
	run.asked = true;
	addEvent(run, 'ask', `${kind}: ${question.split('\n')[0]}`, {
		key: askKey(run.item, kind, same),
	});
	writeRun(c.dir, run);
	return showAsk(run);
}

export function showAgents(blocks, why) {
	return show(
		'agents',
		{ START: `all ${blocks.length} agents below, in one message, so that they run in parallel` },
		why,
		`${CALL_AGENT} Put all the Agent calls in one message.\n\n${blocks.map(b => b.text).join('\n\n')}`
	);
}

export const repoLines = model =>
	Object.entries(model.repos)
		.map(([key, repo]) => `- repo ${key}: \`git -C ${repo.path}\``)
		.join('\n');

export const promptBase = (c, run) => ({
	wc: WC,
	planFile: planPath(c.dir),
	repos: repoLines(c.model),
	dirty: (run.dirty ?? []).join(', ') || 'none',
});

export const inItems = run => Boolean(run.items?.length);

export const itemRecord = run => run.items?.find(i => i.id === run.item);

// The item of the run that is current: null in a run without items and at `final`.
export const currentItem = (c, run) => (inItems(run) ? runItem(c.dir, c.plan, run) : null);

export const summaries = run =>
	run.items
		.filter(i => i.state === 'done' && i.summary)
		.map(i => `- ${i.id}: ${i.summary}`)
		.join('\n') || 'none';

// The lessons for `role` and the unit of the item (of the Tests first unit, or the first unit without
// items).
export function lessonLines(c, item, role) {
	const unit = item?.unit ?? testsFirst(c.plan)?.unit ?? Object.keys(c.model.units)[0];
	return lessonsFor(c.model.root, unit, role).join(' ') || 'none';
}
