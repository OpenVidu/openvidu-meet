export const meta = {
	name: 'bug-hunt',
	description:
		'Hunt and verify bugs of one OpenSpec capability; with fix, also fix them in a worktree for a draft PR',
	whenToUse:
		'Only when the user asks for a bug hunt. args: { capability: "<openspec/specs folder>", hunters?: ["bug-hunter", "adversary", "test-gap"], maxFindings?: 3, fix?: false }. To fix what an earlier run found, resume that run (resumeFromRunId) with fix: true: the hunt replays from cache.',
	phases: [
		{
			title: 'Scout',
			detail: 'one cheap agent maps the capability and prepares the shared worktree',
			model: 'sonnet'
		},
		{ title: 'Hunt', detail: 'the chosen hunters, in the shared worktree' },
		{ title: 'Reproduce', detail: 'one cheap agent runs each finding three times', model: 'haiku' },
		{ title: 'Verify', detail: 'finding-verifier judges the findings that reproduce' },
		{ title: 'Fix', detail: 'only with fix: one implementer' },
		{ title: 'Review', detail: 'only with fix: change-reviewer' }
	]
};

const capability = args?.capability;

if (!capability) throw new Error('args.capability is required: a folder of openspec/specs, e.g. "locked-room"');

const HUNTERS = ['bug-hunter', 'adversary', 'test-gap'];
const hunters = args?.hunters ?? HUNTERS;

if (hunters.length === 0 || hunters.some((name) => !HUNTERS.includes(name))) {
	throw new Error(`args.hunters must be a non-empty subset of ${HUNTERS.join(', ')}`);
}

const maxFindings = args?.maxFindings ?? 3;
const fix = args?.fix ?? false;
const SEVERITY = ['blocker', 'major', 'minor'];
const LEDGER = `.claude/bug-hunt/${capability}.md`;
// Six stacks receive LiveKit webhooks (ports 6100-6105): never more than three agents hold one at a time.
const STACKS_AT_ONCE = 3;

const MAP = {
	type: 'object',
	properties: {
		capabilityExists: { type: 'boolean' },
		worktree: { type: 'string', description: 'absolute path of the shared worktree, ready (doctor --fix passed)' },
		deploymentUsable: { type: 'boolean' },
		map: {
			type: 'string',
			description:
				'scenarios, invariants, source files with their key functions, existing tests per scenario, test commands'
		},
		known: { type: 'string', description: 'the ledger entries: findings already confirmed, fixed or refuted' }
	},
	required: ['capabilityExists', 'worktree', 'deploymentUsable', 'map', 'known']
};

const FINDINGS = {
	type: 'object',
	properties: {
		findings: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					title: { type: 'string' },
					severity: { type: 'string', enum: SEVERITY },
					requirement: { type: 'string', description: 'the spec requirement or invariant it breaks' },
					causeFile: { type: 'string', description: 'repo-relative path' },
					causeLine: { type: 'integer' },
					case: { type: 'string', description: 'state and inputs, then the wrong result' },
					testPath: { type: 'string', description: 'repo-relative path of the failing test it wrote' },
					testName: { type: 'string' },
					command: {
						type: 'string',
						description: 'the command that runs only that test, <stack> for the stack'
					},
					failure: { type: 'string', description: 'the failing assertion and how many runs failed' }
				},
				required: [
					'title',
					'severity',
					'requirement',
					'causeFile',
					'causeLine',
					'case',
					'testPath',
					'testName',
					'command',
					'failure'
				]
			}
		},
		unproven: { type: 'array', items: { type: 'string' } },
		uncoveredScenarios: { type: 'array', items: { type: 'string' } },
		testsAdded: {
			type: 'array',
			items: { type: 'string' },
			description: 'repo-relative paths of passing tests it wrote'
		}
	},
	required: ['findings', 'unproven']
};

const RUNS = {
	type: 'object',
	properties: {
		tests: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					index: { type: 'integer', description: 'the number of the test in the list' },
					failed: { type: 'integer', description: 'how many of the three runs failed' },
					assertion: { type: 'string', description: 'the failing assertion, verbatim, or empty' }
				},
				required: ['index', 'failed', 'assertion']
			}
		}
	},
	required: ['tests']
};

const VERDICT = {
	type: 'object',
	properties: {
		confirmed: { type: 'boolean' },
		decidedBy: { type: 'string', enum: ['reproduction', 'test-validity', 'spec', 'cause'] },
		evidence: { type: 'string' },
		severity: { type: 'string', enum: SEVERITY },
		causeFile: { type: 'string' },
		causeLine: { type: 'integer' }
	},
	required: ['confirmed', 'decidedBy', 'evidence']
};

const FIX = {
	type: 'object',
	properties: {
		fixed: { type: 'array', items: { type: 'string' } },
		notFixed: {
			type: 'array',
			items: {
				type: 'object',
				properties: { title: { type: 'string' }, why: { type: 'string' } },
				required: ['title', 'why']
			}
		},
		verify: { type: 'string', description: 'the last line of ./meet.sh verify' },
		testsRun: { type: 'string', description: 'the affected tests run and their result' },
		levelRaised: { type: 'boolean', description: 'a fix needs a spec or contract change, so it was not made' }
	},
	required: ['fixed', 'notFixed', 'verify', 'testsRun', 'levelRaised']
};

phase('Scout');
const scout = await agent(
	`Prepare a bug hunt on the capability ${capability} of OpenVidu Meet. Change no product code.\n` +
		`1. If openspec/specs/${capability}/spec.md does not exist, set capabilityExists to false and stop.\n` +
		`2. Create a worktree from origin/main at .claude/worktrees/bug-hunt-${capability} on the branch ` +
		`bug-hunt/${capability} (add -2, -3... to both when taken) and run ./meet.sh doctor --fix in it; ` +
		`deploymentUsable is whether no FAIL line is left. Return its absolute path.\n` +
		`3. Map the capability for the hunters, as terse notes: its scenarios and invariants, the source files and key ` +
		`functions that implement them (scripts/dev/test-areas.mjs and ./meet.sh affected help), the tests that ` +
		`cover each scenario, and the command that runs one unit or integration test file.\n` +
		`4. Copy into known the entries of ${LEDGER} if it exists, or leave it empty.`,
	{ label: 'scout', phase: 'Scout', model: 'sonnet', effort: 'medium', schema: MAP }
);

if (!scout) throw new Error('the scout failed');

if (!scout.capabilityExists) throw new Error(`openspec/specs/${capability} does not exist`);

const context =
	`Capability: ${capability} (openspec/specs/${capability}/spec.md). Work only in the worktree ${scout.worktree}, ` +
	`which is ready: do not run doctor or install. ` +
	(scout.deploymentUsable ? '' : 'The local deployment is not usable: unit tests only. ') +
	`\n\nMap of the capability:\n${scout.map}\n\nAlready known, do not report again:\n${scout.known || 'nothing'}`;

phase('Hunt');
const hunts = await parallel(
	hunters.map(
		(agentType) => () =>
			agent(
				`${context}\n\nYour stack name is "bh-${agentType}". Write only new test files, with "${agentType}" in their ` +
					`name, and never edit product code or another test. Report at most ${maxFindings} findings, most severe first.`,
				{ label: agentType, phase: 'Hunt', agentType, schema: FINDINGS }
			).then((result) => result && { ...result, source: agentType })
	)
);
const reports = hunts.filter(Boolean);
const near = (a, b) => a.causeFile === b.causeFile && Math.abs(a.causeLine - b.causeLine) <= 5;
const unique = [];

for (const finding of reports
	.flatMap((report) => report.findings.map((each) => ({ ...each, source: report.source })))
	.sort((a, b) => SEVERITY.indexOf(a.severity) - SEVERITY.indexOf(b.severity))) {
	if (!unique.some((kept) => near(kept, finding))) unique.push(finding);
}

const candidates = unique.slice(0, maxFindings);
const dropped = unique.slice(maxFindings).map(({ title, severity, source }) => ({ title, severity, source }));

log(`${unique.length} distinct findings from ${reports.length} hunters; checking ${candidates.length}`);

if (dropped.length > 0) log(`over maxFindings, not checked: ${dropped.map(({ title }) => title).join('; ')}`);

const inBatches = async (items, run) => {
	const results = [];

	for (let start = 0; start < items.length; start += STACKS_AT_ONCE) {
		const batch = items.slice(start, start + STACKS_AT_ONCE);
		results.push(...(await parallel(batch.map((item, offset) => () => run(item, offset)))));
	}

	return results;
};

phase('Reproduce');
const runs =
	candidates.length > 0
		? await agent(
				`In the worktree ${scout.worktree}, run each of these tests three times, one test after the other, each ` +
					`time sending the output to a file and reading only the result and the failing assertion. Use the ` +
					`stack name "bh-repro": when a command needs a stack, run ./meet.sh stack up bh-repro before it and ` +
					`./meet.sh stack down bh-repro at the end. Change no file. Return one entry per test, with its number.\n\n` +
					candidates
						.map(
							({ testPath, testName, command }, index) =>
								`${index}. ${testPath} — ${testName}\n   Command: ${command}`
						)
						.join('\n'),
				{ label: 'reproduce', phase: 'Reproduce', model: 'haiku', effort: 'low', schema: RUNS }
			)
		: null;
const reproduced = candidates.map((finding, index) => ({
	finding,
	runs: runs?.tests.find((test) => test.index === index)
}));

const verdicts = [];

for (const { finding, runs } of reproduced) {
	if (runs && runs.failed === 0) {
		verdicts.push({
			finding,
			verdict: { confirmed: false, decidedBy: 'reproduction', evidence: '0 of 3 runs failed' }
		});
	}
}

phase('Verify');
const toJudge = reproduced.filter(({ runs }) => !runs || runs.failed > 0);
const judged = await inBatches(toJudge, ({ finding, runs }, offset) => {
	const { title, severity, requirement, causeFile, causeLine, testPath, testName, command } = finding;
	const reproduction = runs
		? `Reproduction already done: ${runs.failed} of 3 runs failed with: ${runs.assertion}`
		: 'The reproduction could not be run: start at step 1.';

	return agent(
		`Refute this bug report. ${context}\n\nYour stack name is "bh-verify-${offset}". ${reproduction}\n\n` +
			JSON.stringify(
				{ title, severity, requirement, causeFile, causeLine, testPath, testName, command },
				null,
				2
			),
		{ label: `verify: ${title}`, phase: 'Verify', agentType: 'finding-verifier', schema: VERDICT }
	).then((verdict) => ({ finding, verdict }));
});
verdicts.push(...judged.filter(Boolean));

const confirmed = verdicts
	.filter(({ verdict }) => verdict?.confirmed)
	.map(({ finding, verdict }) => ({
		...finding,
		severity: verdict.severity ?? finding.severity,
		causeFile: verdict.causeFile ?? finding.causeFile,
		causeLine: verdict.causeLine ?? finding.causeLine,
		evidence: verdict.evidence
	}));
const refuted = verdicts
	.filter(({ verdict }) => !verdict?.confirmed)
	.map(({ finding, verdict }) => ({
		title: finding.title,
		source: finding.source,
		testPath: finding.testPath,
		decidedBy: verdict?.decidedBy ?? 'verifier failed',
		evidence: verdict?.evidence ?? ''
	}));
const ledger = [
	...confirmed.map(({ title, causeFile, causeLine }) => `- confirmed: ${title} (${causeFile}:${causeLine})`),
	...refuted.map(({ title, decidedBy, evidence }) => `- refuted by ${decidedBy}: ${title}: ${evidence}`)
];
const report = {
	capability,
	worktree: scout.worktree,
	ledgerFile: LEDGER,
	ledger,
	confirmed,
	refuted,
	dropped,
	unproven: reports.flatMap((each) => each.unproven.map((text) => `${each.source}: ${text}`)),
	uncoveredScenarios: reports.flatMap((each) => each.uncoveredScenarios ?? []),
	testsAdded: reports.flatMap((each) => each.testsAdded ?? []),
	deploymentUsable: scout.deploymentUsable
};

log(`${confirmed.length} confirmed, ${refuted.length} refuted`);

if (!fix || (confirmed.length === 0 && report.testsAdded.length === 0)) return report;

phase('Fix');
const files = confirmed.map(({ causeFile }) => causeFile);
const implementer = files.every((file) => file.startsWith('meet-ce/backend/'))
	? 'backend-implementer'
	: files.every((file) => file.startsWith('meet-ce/frontend/'))
		? 'frontend-implementer'
		: 'general-purpose';
const fixed = await agent(
	`Fix these confirmed bugs of the capability ${capability}, level code of the root CLAUDE.md. Work only in the ` +
		`worktree ${scout.worktree}; your stack name is "bh-fix". It holds the hunters' new test files: delete those of ` +
		`refuted findings (${JSON.stringify(refuted.map(({ testPath }) => testPath))}) and every other new test that is ` +
		`neither a confirmed finding's nor one of ${JSON.stringify(report.testsAdded)}. Move each kept test next to the ` +
		`tests of its area, following their conventions, then make the smallest fix that makes each confirmed one pass. ` +
		`When a fix would change a spec, a public contract or persisted data, do not make it: list it in notFixed and ` +
		`set levelRaised. Run ./meet.sh verify until it passes and the affected tests on your stack, stack down at the ` +
		`end. Do not commit.\n\n${JSON.stringify(confirmed, null, 2)}`,
	{ label: implementer, phase: 'Fix', agentType: implementer, schema: FIX }
);

if (!fixed) return { ...report, fix: null };

phase('Review');
const review = await agent(
	`Review the uncommitted diff of the worktree ${scout.worktree} against origin/main: bug fixes of the capability ` +
		`${capability}, level code (no OpenSpec change). Work only in that worktree; use stack name "bh-review". ` +
		`The implementer already ran ./meet.sh verify (${fixed.verify}) and these tests: ${fixed.testsRun}. Do not ` +
		`run them again; run only an affected test they leave out.`,
	{ label: 'change-reviewer', phase: 'Review', agentType: 'change-reviewer' }
);

return { ...report, fix: fixed, review };
