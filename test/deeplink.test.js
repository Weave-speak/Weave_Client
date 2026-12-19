// weave:// parsing: browser-supplied input, allow-list rules, null for everything else.

import test from 'node:test';
import assert from 'node:assert/strict';

import { parseDeepLink, parseHashRoute } from '../src/server/deeplink.js';

test('the invite link the server mints parses to its parts', () => {
    const got = parseDeepLink('weave://join?server=https%3A%2F%2Fweave.example.com&code=ab12-cd34');
    assert.deepEqual(got, { verb: 'join', server: 'https://weave.example.com', code: 'AB12-CD34' });
});

test('a bare host works too, and the code is normalised upward', () => {
    const got = parseDeepLink('weave://join?server=weave.example.com&code=abcd');
    assert.equal(got.server, 'weave.example.com');
    assert.equal(got.code, 'ABCD');
});

test('everything not exactly a join link is null, never a guess', () => {
    for (const bad of [
        null,
        '',
        'not a url',
        'https://join?server=x&code=abcd',            // wrong protocol
        'weave://open?server=x&code=abcd',            // wrong verb
        'weave://join?code=abcd',                     // no server
        'weave://join?server=x',                      // no code
        'weave://join?server=x&code=ab cd',           // whitespace in code
        'weave://join?server=x&code=<script>',        // markup in code
        'weave://join?server=ho<st&code=abcd',        // markup in server
        `weave://join?server=${'x'.repeat(300)}&code=abcd`,
    ]) {
        assert.equal(parseDeepLink(bad), null, JSON.stringify(bad).slice(0, 60));
    }
});

test('a hash route names a screen, and an invite code only when it looks like one', () => {
    assert.deepEqual(parseHashRoute(''), { route: 'signin', code: null });
    assert.deepEqual(parseHashRoute('#/forgot'), { route: 'forgot', code: null });
    assert.deepEqual(parseHashRoute('#/register?code=abcd-1234'), { route: 'register', code: 'ABCD-1234' });
    // A bad code still reaches the screen, where the right one can be typed.
    assert.deepEqual(parseHashRoute('#/register?code=%3Cimg%20src%3Dx%3E'), { route: 'register', code: null });
});
