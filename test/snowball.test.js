// Snowballs: what the line means, who it is aimed at, and the life of one on the screen.

import test from 'node:test';
import assert from 'node:assert/strict';

import { snowballAt, splatOutline, throwSnowball } from '../src/ui/snowball.js';
import { snowballAim, snowballTarget, snowballItem, matchCommands, SNOWBALL } from '../src/room/commands.js';

const PEOPLE = [
    { id: '1', username: 'moth', displayName: 'Moth', presence: 'online' },
    { id: '2', username: 'vd', displayName: 'Vapor Wave Dan', presence: 'away' },
    { id: '3', username: 'lint', displayName: 'Sam', presence: 'online' },
    { id: '4', username: 'roan', displayName: 'Sam', presence: 'online' },
    { id: '5', username: 'kes', displayName: 'Kestrel', presence: 'offline' },
];
const hit = (body) => snowballTarget(snowballAim(body), PEOPLE);

test('only a line that is /snowball is one', () => {
    assert.equal(snowballAim('/snowball @Moth'), 'Moth');
    assert.equal(snowballAim('  /SNOWBALL   moth '), 'moth');
    assert.equal(snowballAim('/snowball'), '');
    for (const line of ['snowball @Moth', '/snowballs @Moth', '//snowball @Moth', 'a /snowball @Moth', '', null]) {
        assert.equal(snowballAim(line), null, String(line));
    }
});

test('it is aimed by the name on screen, spaces and all, or by the username', () => {
    assert.equal(hit('/snowball @Moth').person.id, '1');
    assert.equal(hit('/snowball @vapor wave dan').person.id, '2', 'away is still here');
    assert.equal(hit('/snowball @vd').person.id, '2', 'what the @ list puts in');
});

test('a name that is nobody, two people, or nobody online is explained', () => {
    assert.match(hit('/snowball').error, /Say who/);
    assert.match(hit('/snowball @ghost').error, /nobody called ghost/);
    assert.match(hit('/snowball @Sam').error, /More than one person/);
    assert.equal(hit('/snowball @lint').person.id, '3', 'and the username settles it');
    assert.match(hit('/snowball @Kestrel').error, /not online/);
});

test('it is offered like any other command', () => {
    assert.deepEqual(matchCommands('sn', [{ name: 'roll' }, SNOWBALL]).map((c) => c.name), ['snowball']);
});

test('its line is local and has an id of its own', () => {
    const a = snowballItem('You', 'threw', 5);
    assert.equal(a.local, true);
    assert.notEqual(a.id, snowballItem('You', 'threw', 5).id);
});

test('it flies, sticks, slides and is gone', () => {
    assert.equal(snowballAt(0).stage, 'flying');
    assert.ok(snowballAt(200).flight > 0 && snowballAt(200).flight < 1);
    const stuck = snowballAt(900);
    assert.deepEqual([stuck.stage, stuck.slide, stuck.alpha], ['splat', 0, 1]);
    assert.ok(snowballAt(3000).slide > 0 && snowballAt(3000).alpha < 1);
    assert.equal(snowballAt(5000).stage, 'gone');
});

test('one that was thrown stays until it is wiped off, and then slides away', () => {
    const waiting = { wipedAt: Infinity };
    for (const t of [2000, 60_000, 24 * 3600_000]) {
        const at = snowballAt(t, waiting);
        assert.deepEqual([at.stage, at.slide, at.alpha], ['splat', 0, 1]);
    }
    const wiped = { wipedAt: 60_000 };
    assert.equal(snowballAt(60_000, wiped).slide, 0, 'from where it was, with no jump');
    assert.ok(snowballAt(60_900, wiped).slide > 0.3);
    assert.equal(snowballAt(62_000, wiped).stage, 'gone');
    // Wiped the moment it landed: it has still to land.
    assert.equal(snowballAt(500, { wipedAt: 450 }).slide, 0);
    assert.equal(snowballAt(4000, { wipedAt: 450 }).stage, 'gone');
    assert.equal(snowballAt(62_000, { wipedAt: 60_000, still: true }).stage, 'gone');
});

test('with reduced motion it only fades in and out where it is', () => {
    for (let t = 0; t < 3300; t += 50) {
        const at = snowballAt(t, { still: true });
        assert.equal(at.stage, 'splat');
        assert.equal(at.slide, 0);
    }
    assert.equal(snowballAt(0, { still: true }).alpha, 0);
});

test('the outline goes once round, and nothing happens where there is no page', () => {
    const o = splatOutline(() => 0.5);
    assert.ok(o.every((p, i) => !i || p.angle > o[i - 1].angle));
    assert.equal(throwSnowball(), false);
});
