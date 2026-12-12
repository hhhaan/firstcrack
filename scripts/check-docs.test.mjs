import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkDocs } from './check-docs.mjs';

const check = (files) => checkDocs(new Set(Object.keys(files)), (file) => files[file]);

test('resolves tracked relative links from each document and ignores external URLs and code', () => {
    assert.deepEqual(
        check({
            'README.md': '[docs](docs/) [web](https://example.org) [above](#intro)',
            'docs/README.md': '[`guide`](agent/first%20steps.md#start)',
            'docs/agent/first steps.md': [
                '[home](../../README.md)',
                '![image](../demo.png "title")',
                '[guide]: <first steps.md>',
                '`[sample](missing.md)`',
                '~~~md',
                '[example](missing.md)',
                '~~~',
            ].join('\n'),
            'docs/demo.png': '',
        }),
        [],
    );
});

test('reports stale paths, untracked targets and documents linked only in a code block', () => {
    assert.deepEqual(
        check({
            'docs/README.md': '```\n[old](new.md)\n```\n[missing](private.md)',
            'docs/new.md': '[old](../src/deleted.ts#L12)\n[bad](a%zz)',
        }),
        [
            'docs/README.md:4 missing or non-relative repository link private.md',
            'docs/new.md:1 missing or non-relative repository link ../src/deleted.ts#L12',
            'docs/new.md:2 invalid URL encoding in a%zz',
            'docs/README.md needs a link to docs/new.md',
        ],
    );
});

test('requires the task index itself', () => {
    assert.deepEqual(check({}), ['Missing docs/README.md']);
});
