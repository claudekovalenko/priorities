const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../store.js');

const DAY = '2026-09-21';
const NEXT = '2026-09-22';

// A fixture with a usual list, so tests do not depend on the shipped defaults.
function seeded() {
  let s = S.createDefaultState();
  s = S.addArea(s, 'God');
  s = S.addArea(s, 'Family');
  const god = s.areas[0].id;
  const family = s.areas[1].id;
  s = S.addTemplateItem(s, 'Prayer', 'Before the phone.', god);
  s = S.addTemplateItem(s, 'Time with family', '', family);
  s = S.addTemplateItem(s, 'Train', '', null);
  s = S.addTemplateItem(s, 'Coursework', '', null);
  return s;
}

function planned(date) {
  return S.seedPlanFromTemplate(seeded(), date || DAY);
}

function itemTitled(state, date, title) {
  return S.planFor(state, date).find((it) => it.title === title);
}

test('a fresh state has no areas, no usual list and no days', () => {
  const s = S.createDefaultState();
  assert.deepEqual(s.areas, []);
  assert.deepEqual(s.template, []);
  assert.deepEqual(s.plans, {});
  assert.equal(s.logs.length, 0);
});

test('dateKey and shiftDateKey use local calendar days', () => {
  assert.equal(S.dateKey(new Date(2026, 8, 21, 23, 59)), '2026-09-21');
  assert.equal(S.shiftDateKey('2026-03-01', -1), '2026-02-28');
  assert.equal(S.shiftDateKey('2026-12-31', 1), '2027-01-01');
});

test('a day holds an ordered list, seeded from the usual list with fresh ids', () => {
  const s = planned(NEXT);
  const plan = S.planFor(s, NEXT);
  assert.deepEqual(plan.map((it) => it.title), ['Prayer', 'Time with family', 'Train', 'Coursework']);
  assert.equal(plan.some((it) => s.template.some((u) => u.id === it.id)), false, 'ids are not shared');
  assert.equal(S.hasPlan(s, DAY), false, 'other days are untouched');
});

test('two days hold independent lists', () => {
  let s = planned(DAY);
  s = S.seedPlanFromTemplate(s, NEXT);
  s = S.removePlanItem(s, NEXT, itemTitled(s, NEXT, 'Coursework').id);
  assert.equal(S.planFor(s, NEXT).length, 3);
  assert.equal(S.planFor(s, DAY).length, 4);
});

test('editing a day never rewrites the usual list, and the reverse holds', () => {
  let s = planned(NEXT);
  const it = itemTitled(s, NEXT, 'Train');
  s = S.updatePlanItem(s, NEXT, it.id, { title: 'Swim' });
  assert.ok(s.template.some((u) => u.title === 'Train'), 'usual list unchanged');
  const usual = s.template.find((u) => u.title === 'Train');
  s = S.updateTemplateItem(s, usual.id, { title: 'Lift' });
  assert.equal(itemTitled(s, NEXT, 'Swim').id, it.id, 'the day keeps what it was set to');
});

test('addPlanItem appends and insertPlanItem slides one in at a position', () => {
  let s = planned(DAY);
  s = S.addPlanItem(s, DAY, 'Last thing', '', null);
  assert.equal(S.planFor(s, DAY)[4].title, 'Last thing');
  s = S.insertPlanItem(s, DAY, 2, 'Slid in at two', '', null);
  assert.deepEqual(S.planFor(s, DAY).map((it) => it.title),
    ['Prayer', 'Slid in at two', 'Time with family', 'Train', 'Coursework', 'Last thing']);
  s = S.insertPlanItem(s, DAY, 99, 'Past the end', '', null);
  assert.equal(S.planFor(s, DAY)[6].title, 'Past the end', 'a position past the end lands last');
  assert.equal(S.addPlanItem(s, DAY, '   ', '', null), s, 'a blank title is a no-op');
});

test('movePlanItem reorders within the day and stops at the ends', () => {
  let s = planned(DAY);
  const train = itemTitled(s, DAY, 'Train');
  s = S.movePlanItem(s, DAY, train.id, -1);
  assert.deepEqual(S.planFor(s, DAY).map((it) => it.title), ['Prayer', 'Train', 'Time with family', 'Coursework']);
  const first = S.planFor(s, DAY)[0];
  assert.equal(S.movePlanItem(s, DAY, first.id, -1), s, 'cannot move above the top');
});

test('entries book against a priority on that day’s list', () => {
  const s = planned(DAY);
  const it = itemTitled(s, DAY, 'Prayer');
  const next = S.addLog(s, DAY, it.id, 'Read Psalm 23', 1000);
  assert.equal(s.logs.length, 0, 'input is never mutated');
  assert.deepEqual(
    { date: next.logs[0].date, itemId: next.logs[0].itemId, text: next.logs[0].text },
    { date: DAY, itemId: it.id, text: 'Read Psalm 23' }
  );
  assert.equal(S.daySummary(next, DAY).done, 1);
});

test('an entry with no priority sits off the list', () => {
  const s = S.addLog(planned(DAY), DAY, null, 'Unplanned errand', 1);
  assert.equal(s.logs[0].itemId, null);
  assert.deepEqual(S.offListLogs(s, DAY).map((l) => l.text), ['Unplanned errand']);
  assert.equal(S.daySummary(s, DAY).done, 0, 'it completes nothing on the list');
  assert.equal(S.daySummary(s, DAY).logCount, 1);
});

test('a priority from another day cannot be booked against this one', () => {
  let s = planned(DAY);
  s = S.seedPlanFromTemplate(s, NEXT);
  const other = itemTitled(s, NEXT, 'Train');
  assert.equal(S.addLog(s, DAY, other.id, 'ran', 1), s);
});

test('moveLog re-books an entry, and null moves it off the list', () => {
  let s = planned(DAY);
  const prayer = itemTitled(s, DAY, 'Prayer');
  const course = itemTitled(s, DAY, 'Coursework');
  s = S.addLog(s, DAY, course.id, 'read a chapter', 1);
  const id = s.logs[0].id;
  s = S.moveLog(s, id, prayer.id);
  assert.equal(s.logs[0].itemId, prayer.id);
  s = S.moveLog(s, id, null);
  assert.equal(s.logs[0].itemId, null);
  assert.equal(S.moveLog(s, id, 'ghost'), s);
});

test('entries are scoped to their day and ordered by time', () => {
  let s = planned(DAY);
  s = S.seedPlanFromTemplate(s, NEXT);
  const a = itemTitled(s, DAY, 'Train');
  const b = itemTitled(s, NEXT, 'Train');
  s = S.addLog(s, DAY, a.id, 'later', 200);
  s = S.addLog(s, DAY, a.id, 'earlier', 100);
  s = S.addLog(s, NEXT, b.id, 'other day', 50);
  assert.deepEqual(S.logsForItem(s, DAY, a.id).map((l) => l.text), ['earlier', 'later']);
  assert.deepEqual(S.logsForDate(s, NEXT).map((l) => l.text), ['other day']);
});

test('daySummary numbers the list and reports what is done', () => {
  let s = planned(DAY);
  const prayer = itemTitled(s, DAY, 'Prayer');
  s = S.addLog(s, DAY, prayer.id, 'psalms', 1);
  s = S.addLog(s, DAY, prayer.id, 'more', 2);
  s = S.addLog(s, DAY, null, 'off list', 3);
  const sum = S.daySummary(s, DAY);
  assert.equal(sum.planned, 4);
  assert.equal(sum.done, 1);
  assert.equal(sum.logCount, 3);
  assert.equal(sum.offList.length, 1);
  assert.deepEqual(sum.items.map((e) => e.position), [1, 2, 3, 4]);
  assert.equal(sum.items[0].logs.length, 2);
  assert.equal(sum.items[1].done, false);
});

test('untouchedItems names what was planned but never booked', () => {
  let s = planned(DAY);
  s = S.addLog(s, DAY, itemTitled(s, DAY, 'Prayer').id, '', 1);
  assert.deepEqual(S.untouchedItems(s, DAY).map((it) => it.title), ['Time with family', 'Train', 'Coursework']);
});

test('inversions flag something lower down getting time before something above', () => {
  let s = planned(DAY);
  s = S.addLog(s, DAY, itemTitled(s, DAY, 'Coursework').id, 'homework', 1);
  const inv = S.inversions(s, DAY);
  assert.equal(inv.length, 3, 'the three above it were all skipped');
  assert.equal(inv[0].neglected.position, 1);
  assert.equal(inv[0].favored.position, 4);
});

test('a day worked top to bottom has no inversions', () => {
  let s = planned(DAY);
  for (const it of S.planFor(s, DAY)) s = S.addLog(s, DAY, it.id, '', 1);
  assert.deepEqual(S.inversions(s, DAY), []);
  assert.deepEqual(S.untouchedItems(s, DAY), []);
});

test('dropping a priority keeps its entries, moved off the list', () => {
  let s = planned(DAY);
  const it = itemTitled(s, DAY, 'Prayer');
  s = S.addLog(s, DAY, it.id, 'prayed', 1);
  s = S.saveReflection(s, DAY, { scores: { [it.id]: 4 } });
  s = S.removePlanItem(s, DAY, it.id);
  assert.equal(s.logs.length, 1);
  assert.equal(s.logs[0].itemId, null);
  assert.deepEqual(s.reflections[DAY].scores, {}, 'its score goes with it');
});

test('areas are optional tags; removing one clears the tag but keeps the work', () => {
  let s = planned(DAY);
  const god = s.areas.find((a) => a.name === 'God').id;
  assert.equal(itemTitled(s, DAY, 'Prayer').areaId, god);
  assert.equal(S.areaName(s, god), 'God');
  s = S.addLog(s, DAY, itemTitled(s, DAY, 'Prayer').id, 'prayed', 1);
  s = S.removeArea(s, god);
  assert.equal(itemTitled(s, DAY, 'Prayer').areaId, null);
  assert.equal(S.planFor(s, DAY).length, 4, 'the priority survives');
  assert.equal(s.logs.length, 1, 'the entry survives');
  assert.equal(s.template.find((u) => u.title === 'Prayer').areaId, null);
});

test('renameArea and addArea manage the tag vocabulary', () => {
  let s = S.addArea(seeded(), 'Work');
  const id = s.areas[2].id;
  s = S.renameArea(s, id, 'Work development');
  assert.equal(S.areaName(s, id), 'Work development');
  assert.equal(S.addArea(s, '  '), s, 'a blank name is a no-op');
});

test('a one-off can be promoted onto the usual list, without duplicating', () => {
  let s = planned(DAY);
  s = S.addPlanItem(s, DAY, 'Call my brother', '', null);
  const it = itemTitled(s, DAY, 'Call my brother');
  s = S.promoteToTemplate(s, DAY, it.id);
  s = S.promoteToTemplate(s, DAY, it.id);
  assert.equal(s.template.filter((u) => u.title === 'Call my brother').length, 1);
});

test('saveReflection keeps scores in range, tied to that day’s priorities', () => {
  let s = planned(DAY);
  const prayer = itemTitled(s, DAY, 'Prayer');
  const train = itemTitled(s, DAY, 'Train');
  s = S.saveReflection(s, DAY, {
    scores: { [prayer.id]: 4, [train.id]: 9, ghost: 3 },
    crowdedOut: '  Coursework pushed out the workout ',
    note: 'tired',
  }, 500);
  assert.deepEqual(s.reflections[DAY].scores, { [prayer.id]: 4 });
  assert.equal(s.reflections[DAY].crowdedOut, 'Coursework pushed out the workout');
  s = S.saveReflection(s, DAY, { note: 'second pass' });
  assert.deepEqual(s.reflections[DAY].scores, { [prayer.id]: 4 }, 'fields left out are kept');
  assert.equal(s.reflections[DAY].note, 'second pass');
});

test('history covers days that were planned, booked, or checked in', () => {
  let s = S.seedPlanFromTemplate(seeded(), '2026-09-19');
  s = S.addLog(s, '2026-09-19', itemTitled(s, '2026-09-19', 'Train').id, 'ran', 1);
  s = S.saveReflection(s, '2026-09-17', { note: 'quiet day' });
  s = S.seedPlanFromTemplate(s, '2026-09-16');
  assert.deepEqual(S.history(s, DAY, 7).map((d) => d.date), ['2026-09-19', '2026-09-17', '2026-09-16']);
});

test('streak counts consecutive days with entries, ending today or yesterday', () => {
  let s = seeded();
  for (const d of ['2026-09-19', '2026-09-20', DAY]) s = S.seedPlanFromTemplate(s, d);
  const at = (d) => itemTitled(s, d, 'Prayer').id;
  s = S.addLog(s, '2026-09-20', at('2026-09-20'), '', 1);
  s = S.addLog(s, '2026-09-19', at('2026-09-19'), '', 1);
  assert.equal(S.streak(s, DAY), 2);
  s = S.addLog(s, DAY, at(DAY), '', 1);
  assert.equal(S.streak(s, DAY), 3);
  assert.equal(S.streak(seeded(), DAY), 0);
});

test('clearPlan removes a day’s list and frees its entries', () => {
  let s = planned(DAY);
  const it = itemTitled(s, DAY, 'Train');
  s = S.addLog(s, DAY, it.id, 'ran', 1);
  s = S.clearPlan(s, DAY);
  assert.equal(S.hasPlan(s, DAY), false);
  assert.equal(s.logs[0].itemId, null, 'the entry survives, off the list');
});

test('normalize repairs a loaded blob and rejects garbage', () => {
  assert.equal(S.normalize(null), null);
  assert.equal(S.normalize({ areas: 'x' }), null);
  const raw = {
    version: 3,
    areas: [{ id: 'a', name: 'A' }, { bad: true }],
    template: [{ id: 'u1', title: 'U', areaId: 'a' }, { id: 'u2', title: 'Untagged', areaId: 'ghost' }],
    plans: { [DAY]: [{ id: 'i1', title: 'P', areaId: 'a' }, { nope: 1 }] },
    logs: [
      { id: 'l1', date: DAY, itemId: 'i1', text: 'x', at: 5 },
      { id: 'l2', date: DAY, itemId: 'ghost', text: 'falls off the list' },
      { id: 'l3', date: DAY, text: 'already off the list' },
    ],
    reflections: { [DAY]: { scores: { i1: 3, ghost: 5 }, note: 'n' }, junk: 5 },
  };
  const s = S.normalize(raw);
  assert.equal(s.areas.length, 1);
  assert.equal(s.template.length, 2);
  assert.equal(s.template[1].areaId, null, 'an unknown tag is dropped, the priority is kept');
  assert.equal(S.planFor(s, DAY).length, 1);
  assert.deepEqual(s.logs.map((l) => l.id), ['l1', 'l2', 'l3'], 'no entry is ever discarded');
  assert.equal(s.logs[1].itemId, null);
  assert.deepEqual(s.reflections[DAY].scores, { i1: 3 });
  assert.deepEqual(Object.keys(s.reflections), [DAY]);
});

test('version 2 data migrates: each day’s categories become that day’s list', () => {
  const v2 = {
    version: 2,
    tiers: [{ id: 't_god', name: 'God' }, { id: 't_fam', name: 'Family' }, { id: 't_school', name: 'School' }],
    template: [],
    plans: {},
    logs: [
      { id: 'l1', date: DAY, tierId: 't_god', itemId: null, text: 'prayed', at: 1 },
      { id: 'l2', date: DAY, tierId: 't_fam', itemId: null, text: 'texted Mom', at: 2 },
      { id: 'l3', date: DAY, tierId: 't_fam', itemId: null, text: 'called home', at: 3 },
    ],
    reflections: { [DAY]: { tierScores: { t_god: 5 }, note: 'good day' } },
  };
  const s = S.normalize(v2);
  assert.equal(s.version, 3);
  assert.deepEqual(S.planFor(s, DAY).map((it) => it.title), ['God', 'Family'],
    'only the categories that carried entries become priorities, in order');
  const sum = S.daySummary(s, DAY);
  assert.equal(sum.done, 2);
  assert.equal(sum.logCount, 3);
  assert.equal(sum.offList.length, 0, 'every entry found its priority');
  assert.deepEqual(sum.items[1].logs.map((l) => l.text), ['texted Mom', 'called home']);
  assert.equal(s.reflections[DAY].note, 'good day');
  assert.deepEqual(s.areas.map((a) => a.name), ['God', 'Family', 'School'], 'categories survive as tags');
});

test('version 2 days that already had priorities keep them', () => {
  const v2 = {
    version: 2,
    tiers: [{ id: 't_god', name: 'God' }],
    template: [],
    plans: { [DAY]: [{ id: 'i1', tierId: 't_god', title: 'Morning prayer' }] },
    logs: [
      { id: 'l1', date: DAY, tierId: 't_god', itemId: 'i1', text: 'psalms', at: 1 },
      { id: 'l2', date: DAY, tierId: 't_god', itemId: null, text: 'prayed in the car', at: 2 },
    ],
    reflections: {},
  };
  const s = S.normalize(v2);
  const titles = S.planFor(s, DAY).map((it) => it.title);
  assert.deepEqual(titles, ['Morning prayer', 'God'], 'the category entry gains a priority of its own');
  const sum = S.daySummary(s, DAY);
  assert.equal(sum.logCount, 2);
  assert.equal(sum.offList.length, 0);
});

test('version 1 data migrates through to the flat model', () => {
  const v1 = {
    version: 1,
    tiers: [{ id: 't_faith', name: 'Faith' }],
    priorities: [{ id: 'p_prayer', tierId: 't_faith', title: 'Morning prayer', note: '' }],
    logs: [{ id: 'l1', priorityId: 'p_prayer', date: DAY, text: 'psalms', at: 5 }],
    reflections: {},
  };
  const s = S.normalize(v1);
  assert.equal(s.version, 3);
  assert.deepEqual(S.planFor(s, DAY).map((it) => it.title), ['Morning prayer']);
  assert.equal(S.daySummary(s, DAY).done, 1);
});

test('a round trip through JSON preserves state', () => {
  let s = planned(DAY);
  const it = itemTitled(s, DAY, 'Prayer');
  s = S.addLog(s, DAY, it.id, 'x', 1);
  s = S.addLog(s, DAY, null, 'y', 2);
  s = S.saveReflection(s, DAY, { scores: { [it.id]: 5 } }, 2);
  assert.deepEqual(S.normalize(JSON.parse(JSON.stringify(s))), s);
});

test('the day rolls over at the day-start hour, not midnight', () => {
  const before = new Date(2026, 8, 22, 1, 0);   // 1am Tuesday
  const after = new Date(2026, 8, 22, 9, 0);    // 9am Tuesday
  const evening = new Date(2026, 8, 21, 23, 30); // late Monday
  assert.equal(S.dayKeyNow(4, before), '2026-09-21', 'a 1am entry still belongs to Monday');
  assert.equal(S.dayKeyNow(4, after), '2026-09-22');
  assert.equal(S.dayKeyNow(4, evening), '2026-09-21');
  assert.equal(S.dayKeyNow(0, before), '2026-09-22', 'a zero hour means plain midnight');
  assert.equal(S.dayKeyNow(undefined, before), '2026-09-21', 'the default is used when unset');
});

test('the day-start hour is stored, validated and defaulted', () => {
  const s = S.createDefaultState();
  assert.equal(S.dayStartHour(s), S.DEFAULT_DAY_START);
  assert.equal(S.dayStartHour(S.setDayStartHour(s, 6)), 6);
  assert.equal(S.dayStartHour(S.setDayStartHour(s, 0)), 0);
  assert.equal(S.setDayStartHour(s, 13), s, 'out of range is a no-op');
  assert.equal(S.setDayStartHour(s, -1), s);
  assert.equal(S.setDayStartHour(s, 'nope'), s);
  assert.equal(S.dayStartHour(S.normalize(JSON.parse(JSON.stringify(S.setDayStartHour(s, 5))))), 5, 'it survives a round trip');
  assert.equal(S.dayStartHour(S.normalize({ areas: [], template: [], settings: { dayStartHour: 99 } })), S.DEFAULT_DAY_START);
});

test('standing commitments are managed apart from the numbered list', () => {
  let s = S.addStanding(S.createDefaultState(), 'Purity', 'Almost all my time with others.');
  assert.equal(s.standing.length, 1);
  assert.equal(s.standing[0].body, 'Almost all my time with others.');
  s = S.addStanding(s, 'Rest', '');
  s = S.moveStanding(s, s.standing[1].id, -1);
  assert.deepEqual(s.standing.map((n) => n.title), ['Rest', 'Purity']);
  s = S.updateStanding(s, s.standing[1].id, { title: 'Purity and fellowship' });
  assert.equal(s.standing[1].title, 'Purity and fellowship');
  assert.equal(S.addStanding(s, '   ', ''), s, 'a blank title is a no-op');
  assert.deepEqual(S.planFor(s, DAY), [], 'it never touches a day’s list');
  s = S.removeStanding(s, s.standing[0].id);
  assert.deepEqual(s.standing.map((n) => n.title), ['Purity and fellowship']);
});

test('describeSkippedAbove names what was passed over, or nothing', () => {
  let s = planned(DAY);
  const items = S.planFor(s, DAY);
  assert.equal(S.describeSkippedAbove(s, DAY, items[0].id), null, 'the top can never skip anything');

  s = S.addLog(s, DAY, items[2].id, 'ran', 1);
  const text = S.describeSkippedAbove(s, DAY, items[2].id);
  assert.match(text, /^Worked #3 Train while #1 Prayer, #2 Time with family had nothing yet\.$/);

  // Once the ones above are covered, the same entry skips nothing.
  let t = planned(DAY);
  t = S.addLog(t, DAY, items[0].id, '', 1);
  t = S.addLog(t, DAY, items[1].id, '', 2);
  t = S.addLog(t, DAY, items[2].id, '', 3);
  assert.equal(S.describeSkippedAbove(t, DAY, items[2].id), null);
  assert.equal(S.describeSkippedAbove(t, DAY, 'ghost'), null);
});

test('describeSkippedAbove summarises a long tail rather than listing it all', () => {
  let s = planned(DAY);
  s = S.addPlanItem(s, DAY, 'Fifth', '', null);
  const items = S.planFor(s, DAY);
  s = S.addLog(s, DAY, items[4].id, 'late', 1);
  assert.match(S.describeSkippedAbove(s, DAY, items[4].id), /and 1 more had nothing yet\.$/);
});

test('order notes are recorded, editable and removable, and survive a round trip', () => {
  let s = planned(DAY);
  assert.deepEqual(S.orderNotesFor(s, DAY), []);

  s = S.addOrderNote(s, DAY, 'Worked #4 before #1.', { auto: true }, 100);
  s = S.addOrderNote(s, DAY, 'Felt rushed all morning.', { auto: false }, 200);
  const notes = S.orderNotesFor(s, DAY);
  assert.equal(notes.length, 2);
  assert.equal(notes[0].auto, true);
  assert.equal(notes[1].auto, false);

  s = S.updateOrderNote(s, DAY, notes[0].id, '  Worked the essay before prayer.  ');
  assert.equal(S.orderNotesFor(s, DAY)[0].text, 'Worked the essay before prayer.');
  assert.equal(S.updateOrderNote(s, DAY, notes[0].id, '   '), s, 'a blank edit is a no-op');
  assert.equal(S.addOrderNote(s, DAY, '  ', {}, 1), s);

  assert.deepEqual(S.normalize(JSON.parse(JSON.stringify(s))), s);

  s = S.removeOrderNote(s, DAY, notes[0].id);
  assert.deepEqual(S.orderNotesFor(s, DAY).map((n) => n.text), ['Felt rushed all morning.']);
});

test('order notes stay put even after the skipped priority is caught up', () => {
  let s = planned(DAY);
  const items = S.planFor(s, DAY);
  s = S.addLog(s, DAY, items[3].id, 'coursework', 1);
  s = S.addOrderNote(s, DAY, S.describeSkippedAbove(s, DAY, items[3].id), { auto: true }, 2);
  assert.equal(S.inversions(s, DAY).length, 3);

  // Catching up clears the live warning, but the record of the day remains.
  for (const it of items.slice(0, 3)) s = S.addLog(s, DAY, it.id, 'later', 3);
  assert.deepEqual(S.inversions(s, DAY), [], 'nothing is out of order any more');
  assert.equal(S.orderNotesFor(s, DAY).length, 1, 'but what happened is still written down');
});

test('an order note can be kept on a day with no check-in saved', () => {
  let s = S.addOrderNote(planned(DAY), DAY, 'noticed something', { auto: false }, 1);
  assert.equal(s.reflections[DAY].note, '', 'the rest of the check-in stays empty');
  s = S.saveReflection(s, DAY, { note: 'tired' });
  assert.equal(S.orderNotesFor(s, DAY).length, 1, 'saving a check-in keeps the notes');
  assert.equal(s.reflections[DAY].note, 'tired');
});

test('a prepared day can be added without disturbing what is already recorded', () => {
  let mine = S.createDefaultState();
  mine = S.addArea(mine, 'Ministry');
  mine = S.setPlan(mine, DAY, []);
  mine = S.addPlanItem(mine, DAY, 'My own plan', '', null);
  mine = S.addLog(mine, DAY, S.planFor(mine, DAY)[0].id, 'already done', 1);

  let bundle = S.createDefaultState();
  bundle = S.addArea(bundle, 'ministry');   // same area, different casing
  bundle = S.addArea(bundle, 'Health');
  bundle = S.addStanding(bundle, 'Purity', 'with others');
  bundle = S.setPlan(bundle, DAY, []);
  bundle = S.addPlanItem(bundle, DAY, 'Would have clobbered', '', null);
  bundle = S.setPlan(bundle, NEXT, []);
  bundle = S.addPlanItem(bundle, NEXT, 'Fresh day', '', bundle.areas[1].id);

  assert.deepEqual(S.plansAvailableFrom(mine, bundle), [NEXT], 'only the day with no list of its own');

  const merged = S.addPlansFrom(mine, bundle);
  assert.deepEqual(S.planFor(merged, DAY).map((i) => i.title), ['My own plan'], 'the started day is left alone');
  assert.equal(merged.logs.length, 1, 'nothing recorded is lost');
  assert.deepEqual(S.planFor(merged, NEXT).map((i) => i.title), ['Fresh day']);
  assert.deepEqual(merged.standing.map((n) => n.title), ['Purity']);
  assert.deepEqual(merged.areas.map((a) => a.name), ['Ministry', 'Health'], 'areas match by name, never duplicated');
  assert.equal(S.areaName(merged, S.planFor(merged, NEXT)[0].areaId), 'Health', 'the tag is remapped to this browser’s area');
});

test('adding prepared days is a no-op when there is nothing new', () => {
  let s = S.createDefaultState();
  s = S.setPlan(s, DAY, []);
  s = S.addPlanItem(s, DAY, 'Mine', '', null);
  let bundle = S.createDefaultState();
  bundle = S.setPlan(bundle, DAY, []);
  bundle = S.addPlanItem(bundle, DAY, 'Theirs', '', null);
  assert.deepEqual(S.plansAvailableFrom(s, bundle), []);
  assert.equal(S.addPlansFrom(s, bundle), s);
  assert.deepEqual(S.plansAvailableFrom(s, null), []);
});

test('an empty prepared day is not offered', () => {
  const s = S.createDefaultState();
  let bundle = S.createDefaultState();
  bundle = S.setPlan(bundle, DAY, []);
  assert.deepEqual(S.plansAvailableFrom(s, bundle), [], 'a day set to an empty list has nothing to add');
});

test('a revised list keeps every entry, by id, by title, or off the list', () => {
  let s = S.createDefaultState();
  s = S.setPlan(s, DAY, [
    { id: 'i1', title: 'Reaching out to disciples', note: '', areaId: null },
    { id: 'i2', title: 'Building relationships with brothers', note: '', areaId: null },
    { id: 'i3', title: 'Fun', note: '', areaId: null },
  ]);
  s = S.addLog(s, DAY, 'i1', 'texted two guys', 1);
  s = S.addLog(s, DAY, 'i2', 'coffee with Austin', 2);
  s = S.addLog(s, DAY, 'i3', 'watched a game', 3);
  s = S.saveReflection(s, DAY, { scores: { i1: 4, i2: 3 } });

  let revised = S.createDefaultState();
  revised = S.setPlan(revised, DAY, [
    { id: 'i1', title: 'Disciples and brothers', note: 'merged', areaId: null },
    { id: 'i3', title: 'Fun', note: '', areaId: null },
  ]);

  assert.deepEqual(S.plansDifferingFrom(s, revised), [DAY]);
  assert.deepEqual(S.plansAvailableFrom(s, revised), [], 'a day already in use is never silently replaced');

  const out = S.replacePlanFrom(s, revised, DAY);
  const sum = S.daySummary(out, DAY);
  assert.deepEqual(sum.items.map((e) => e.item.title), ['Disciples and brothers', 'Fun']);
  assert.deepEqual(sum.items[0].logs.map((l) => l.text), ['texted two guys'], 'kept by id through a rename');
  assert.deepEqual(sum.items[1].logs.map((l) => l.text), ['watched a game'], 'kept by title');
  assert.deepEqual(sum.offList.map((l) => l.text), ['coffee with Austin'], 'the absorbed one moves off the list');
  assert.equal(out.logs.length, 3, 'nothing is ever deleted');
  assert.deepEqual(out.reflections[DAY].scores, { i1: 4 }, 'a score for a priority that is gone goes with it');
});

test('an off-list entry can be booked back onto a priority', () => {
  let s = S.createDefaultState();
  s = S.setPlan(s, DAY, [{ id: 'i1', title: 'Disciples and brothers', note: '', areaId: null }]);
  s = S.addLog(s, DAY, null, 'coffee with Austin', 1);
  assert.equal(S.daySummary(s, DAY).offList.length, 1);
  s = S.moveLog(s, s.logs[0].id, 'i1');
  const sum = S.daySummary(s, DAY);
  assert.equal(sum.offList.length, 0);
  assert.deepEqual(sum.items[0].logs.map((l) => l.text), ['coffee with Austin']);
});

test('an unchanged prepared day is not offered as a revision', () => {
  let s = S.createDefaultState();
  s = S.setPlan(s, DAY, [{ id: 'i1', title: 'God', note: 'x', areaId: null }]);
  let same = S.createDefaultState();
  same = S.setPlan(same, DAY, [{ id: 'i1', title: 'God', note: 'x', areaId: null }]);
  assert.deepEqual(S.plansDifferingFrom(s, same), []);
  assert.equal(S.replacePlanFrom(s, S.createDefaultState(), DAY), s, 'nothing to apply is a no-op');
});

test('a prepared day can be added one date at a time', () => {
  let mine = S.createDefaultState();
  let bundle = S.createDefaultState();
  bundle = S.setPlan(bundle, DAY, [{ id: 'a', title: 'First day', note: '', areaId: null }]);
  bundle = S.setPlan(bundle, NEXT, [{ id: 'b', title: 'Second day', note: '', areaId: null }]);

  const one = S.addPlansFrom(mine, bundle, [NEXT]);
  assert.deepEqual(S.planFor(one, NEXT).map((i) => i.title), ['Second day']);
  assert.deepEqual(S.planFor(one, DAY), [], 'the day not asked for is left out');
  assert.deepEqual(S.plansAvailableFrom(one, bundle), [DAY], 'the other stays on offer');

  const both = S.addPlansFrom(mine, bundle);
  assert.equal(Object.keys(both.plans).length, 2, 'with no dates given, all are added');
  assert.equal(S.addPlansFrom(mine, bundle, ['2026-01-01']), mine, 'a date with nothing prepared is a no-op');
});

test('a prepared list can be copied onto a different day', () => {
  let mine = S.createDefaultState();
  mine = S.addArea(mine, 'Work');
  let bundle = S.createDefaultState();
  bundle = S.addArea(bundle, 'work');    // same area, different casing
  bundle = S.setPlan(bundle, NEXT, [
    { id: 'b1', title: 'The Lord', note: 'Word and prayer', areaId: bundle.areas[0].id },
    { id: 'b2', title: 'Family', note: '', areaId: null },
  ]);

  const out = S.copyPlanFrom(mine, bundle, NEXT, DAY);
  assert.deepEqual(S.planFor(out, DAY).map((i) => i.title), ['The Lord', 'Family']);
  assert.equal(S.planFor(out, DAY)[0].note, 'Word and prayer');
  assert.equal(S.planFor(out, DAY)[0].id === 'b1', false, 'fresh ids keep the days independent');
  assert.equal(S.areaName(out, S.planFor(out, DAY)[0].areaId), 'Work', 'the area matches by name');
  assert.deepEqual(out.areas.map((a) => a.name), ['Work'], 'no duplicate area');
  assert.equal(S.copyPlanFrom(mine, bundle, '2026-01-01', DAY), mine, 'nothing prepared is a no-op');
});

// ---- Trends ---------------------------------------------------------------

test('a place on the list is measured as a share of that list', () => {
  assert.equal(S.heightOf(1, 3), 1, 'the top of any list is 1');
  assert.equal(S.heightOf(1, 14), 1);
  // Last of three sits higher than last of fourteen: being at the bottom of a
  // long list is further down than being at the bottom of a short one.
  assert.ok(S.heightOf(3, 3) > S.heightOf(14, 14));
  assert.equal(S.heightOf(2, 4), 0.75);
  assert.equal(S.heightOf(1, 0), 0, 'an empty list has no height');
});

test('trends read how high each area sits and how often it was worked', () => {
  let s = S.createDefaultState();
  s = S.addArea(s, 'God');
  s = S.addArea(s, 'Seminary');
  const god = s.areas[0].id;
  const sem = s.areas[1].id;

  // Two days. God is first both times and never worked; seminary is last both
  // times and gets an entry on the second day.
  s = S.setPlan(s, DAY, [
    { id: 'd1', title: 'God', note: '', areaId: god },
    { id: 'd2', title: 'Seminary', note: '', areaId: sem },
  ]);
  s = S.setPlan(s, NEXT, [
    { id: 'n1', title: 'God', note: '', areaId: god },
    { id: 'n2', title: 'Essay', note: '', areaId: sem },
  ]);
  s = S.addLog(s, NEXT, 'n2', 'Wrote two pages');

  const t = S.trends(s, NEXT, 30);
  assert.deepEqual(t.dates, [DAY, NEXT]);
  assert.equal(t.daysWithList, 2);
  assert.equal(t.daysWithEntries, 1);
  assert.equal(t.entries, 1);

  const [first, second] = t.areas;
  assert.equal(first.name, 'God', 'the area put highest comes first');
  assert.equal(first.avgHeight, 1);
  assert.equal(first.avgPosition, 1);
  assert.equal(first.days, 2);
  assert.equal(first.workedDays, 0);

  assert.equal(second.name, 'Seminary');
  assert.equal(second.days, 2);
  assert.equal(second.workedDays, 1);
  assert.equal(second.entries, 1);
  assert.equal(second.lastWorked, NEXT);

  // Titles are counted separately, keeping the casing last written.
  const god2 = t.titles.find((x) => x.key === 'god');
  assert.equal(god2.name, 'God');
  assert.equal(god2.days, 2);
  assert.equal(t.titles.find((x) => x.key === 'essay').days, 1);
});

test('an area listed twice in one day still counts as one day', () => {
  let s = S.createDefaultState();
  s = S.addArea(s, 'Work');
  const work = s.areas[0].id;
  s = S.setPlan(s, DAY, [
    { id: 'a', title: 'Social media', note: '', areaId: work },
    { id: 'b', title: 'MLS', note: '', areaId: work },
  ]);
  s = S.addLog(s, DAY, 'a', 'Posted');
  s = S.addLog(s, DAY, 'b', 'Pulled the listings');

  const row = S.trends(s, DAY, 30).areas[0];
  assert.equal(row.days, 1, 'two priorities on one day is still one day');
  assert.equal(row.appearances, 2, 'both appearances count towards the average place');
  assert.equal(row.workedDays, 1);
  assert.equal(row.entries, 2, 'but both entries count');
});

test('the held-high gap only appears once something has been booked', () => {
  let s = S.createDefaultState();
  s = S.addArea(s, 'God');
  s = S.addArea(s, 'Work');
  const god = s.areas[0].id;
  const work = s.areas[1].id;
  for (const d of [DAY, NEXT]) {
    s = S.setPlan(s, d, [
      { id: d + '1', title: 'God', note: '', areaId: god },
      { id: d + '2', title: 'Work', note: '', areaId: work },
    ]);
  }

  assert.deepEqual(S.trends(s, NEXT, 30).gaps, [], 'with no entries at all, nothing is flagged');

  s = S.addLog(s, NEXT, NEXT + '2', 'Shipped it');
  const gaps = S.trends(s, NEXT, 30).gaps;
  assert.deepEqual(gaps.map((g) => g.name), ['God'],
    'the one put first with nothing against it is the one worth seeing');
});

test('trends only read the days inside the range', () => {
  let s = S.createDefaultState();
  s = S.addArea(s, 'God');
  const god = s.areas[0].id;
  s = S.setPlan(s, DAY, [{ id: 'd', title: 'God', note: '', areaId: god }]);
  s = S.setPlan(s, NEXT, [{ id: 'n', title: 'God', note: '', areaId: god }]);

  assert.deepEqual(S.trends(s, NEXT, 1).dates, [NEXT], 'a one-day range is just that day');
  assert.equal(S.trends(s, NEXT, 1).areas[0].days, 1);
  assert.equal(S.trends(s, NEXT, 2).areas[0].days, 2);

  const empty = S.trends(S.createDefaultState(), NEXT, 30);
  assert.deepEqual(empty.dates, []);
  assert.deepEqual(empty.areas, []);
  assert.equal(empty.daysWithList, 0);
});

test('trends carry the order notes, newest first', () => {
  let s = S.createDefaultState();
  s = S.setPlan(s, DAY, [{ id: 'a', title: 'God', note: '', areaId: null }]);
  s = S.addOrderNote(s, DAY, 'Older note');
  s = S.addOrderNote(s, NEXT, 'Newer note');

  const notes = S.trends(s, NEXT, 30).orderNotes;
  assert.deepEqual(notes.map((n) => n.text), ['Newer note', 'Older note']);
  assert.equal(notes[0].date, NEXT);
});

test('a priority with no area is counted by name but not folded into an area', () => {
  let s = S.createDefaultState();
  s = S.addArea(s, 'God');
  s = S.setPlan(s, DAY, [
    { id: 'a', title: 'God', note: '', areaId: s.areas[0].id },
    { id: 'b', title: 'Rest', note: '', areaId: null },
  ]);

  const t = S.trends(s, DAY, 30);
  assert.equal(t.untagged, 1);
  assert.deepEqual(t.areas.map((a) => a.name), ['God'], 'the untagged one is not an area');
  assert.ok(t.titles.some((x) => x.name === 'Rest'), 'but it is still counted by name');
});

// ---- Longer horizons -------------------------------------------------------

test('weeks run Monday to Sunday, months and years by the calendar', () => {
  assert.equal(S.weekStart('2026-11-17'), '2026-11-16', 'a Tuesday belongs to the Monday before');
  assert.equal(S.weekStart('2026-11-22'), '2026-11-16', 'Sunday closes the week');
  assert.equal(S.weekStart('2026-11-16'), '2026-11-16');
  assert.equal(S.weekKey('2026-11-01'), 'week:2026-10-26', 'a week can start in the month before');
  assert.equal(S.monthKey('2026-11-17'), 'month:2026-11');
  assert.equal(S.yearKey('2026-11-17'), 'year:2026');
  assert.deepEqual(S.horizonSpan('week:2026-11-16'), { kind: 'week', from: '2026-11-16', to: '2026-11-22' });
  assert.deepEqual(S.horizonSpan('month:2026-02'), { kind: 'month', from: '2026-02-01', to: '2026-02-28' });
  assert.deepEqual(S.horizonSpan('year:2026'), { kind: 'year', from: '2026-01-01', to: '2026-12-31' });
  assert.equal(S.horizonSpan('long').kind, 'long');
  assert.ok(S.horizonSpan('long').to > '2100-01-01', 'the long term never runs out');
});

test('from any day, four weeks, two months and the year are open to plan', () => {
  const k = S.horizonKeysFrom('2026-12-20');
  assert.deepEqual(k.week, ['week:2026-12-14', 'week:2026-12-21', 'week:2026-12-28', 'week:2027-01-04']);
  assert.deepEqual(k.month, ['month:2026-12', 'month:2027-01'], 'next month crosses the year');
  assert.deepEqual(k.year, ['year:2026', 'year:2027'], 'next year can be planned ahead');
  assert.deepEqual(k.long, ['long']);
  assert.deepEqual(S.horizonsCovering('2026-11-17'), ['week:2026-11-16', 'month:2026-11', 'year:2026']);
});

test('a stretch holds its own ordered list that can be edited, ticked and reordered', () => {
  let s = seeded();
  const key = 'month:2026-11';
  s = S.addHorizonItem(s, key, 'Find a home church', 'Until I find one.', s.areas[0].id);
  s = S.addHorizonItem(s, key, 'Strength', '', null);
  s = S.addHorizonItem(s, 'month:nope', 'Ignored', '', null);
  assert.equal(Object.keys(s.horizons).length, 1, 'a malformed key is refused');

  const [church, strength] = S.horizonFor(s, key);
  assert.equal(church.done, false);
  s = S.updateHorizonItem(s, key, church.id, { done: true, note: 'Visited two.' });
  s = S.moveHorizonItem(s, key, strength.id, -1);
  assert.deepEqual(S.horizonFor(s, key).map((it) => it.title), ['Strength', 'Find a home church']);
  assert.equal(S.horizonFor(s, key)[1].done, true);
  assert.equal(S.horizonFor(s, key)[1].note, 'Visited two.');

  s = S.removeHorizonItem(s, key, strength.id);
  s = S.removeHorizonItem(s, key, church.id);
  assert.equal(key in s.horizons, false, 'an emptied stretch is dropped');
});

test('unfinished priorities can be carried into the next month or year, once', () => {
  let s = seeded();
  s = S.addHorizonItem(s, 'month:2026-11', 'Social media prep', 'Purity checkpoints.', null);
  s = S.addHorizonItem(s, 'month:2026-11', 'Done already', '', null);
  s = S.updateHorizonItem(s, 'month:2026-11', S.horizonFor(s, 'month:2026-11')[1].id, { done: true });
  s = S.addHorizonItem(s, 'year:2026', 'Figure out church', '', null);
  assert.equal(S.previousHorizonKey('month:2027-01'), 'month:2026-12');
  assert.equal(S.previousHorizonKey('year:2027'), 'year:2026');
  assert.equal(S.previousHorizonKey('long'), null);

  assert.deepEqual(S.carryableInto(s, 'month:2026-12').map((it) => it.title), ['Social media prep'], 'done ones stay behind');
  s = S.carryOverInto(s, 'month:2026-12');
  const moved = S.horizonFor(s, 'month:2026-12')[0];
  assert.equal(moved.note, 'Purity checkpoints.');
  assert.notEqual(moved.id, S.horizonFor(s, 'month:2026-11')[0].id, 'a fresh copy');
  assert.equal(S.horizonFor(s, 'month:2026-11').length, 2, 'November keeps its record');
  assert.equal(S.carryableInto(s, 'month:2026-12').length, 0, 'not offered twice');
  assert.equal(S.carryOverInto(s, 'month:2026-12'), s);

  s = S.carryOverInto(s, 'year:2027');
  assert.deepEqual(S.horizonFor(s, 'year:2027').map((it) => it.title), ['Figure out church']);
});

test('a day serves a stretch priority by name or by area', () => {
  let s = planned(DAY);
  const area = s.areas[0].id;
  s = S.addHorizonItem(s, 'year:2026', 'Some goal', '', area);
  s = S.addHorizonItem(s, 'year:2026', 'Unrelated', '', null);
  const [goal, other] = S.horizonFor(s, 'year:2026');
  s = S.addPlanItem(s, DAY, 'Something under that area', '', area);
  assert.equal(S.servedOnDay(s, goal, DAY), true);
  assert.equal(S.servedOnDay(s, other, DAY), false);
  s = S.addHorizonItem(s, 'long', 'Second goal, same area', '', area);
  const peers = S.horizonFor(s, 'year:2026').concat(S.horizonFor(s, 'long'));
  assert.equal(S.servedOnDay(s, peers[2], DAY, peers), false, 'a shared area does not count for either');
  assert.equal(S.servedOnDay(s, goal, DAY, peers), false);
});

test('the long term holds its own list and survives a round trip', () => {
  let s = seeded();
  s = S.addHorizonItem(s, 'long', 'Develop disciples', 'Five to ten years.', null);
  assert.equal(S.horizonFor(s, 'long')[0].title, 'Develop disciples');
  const back = S.normalize(JSON.parse(JSON.stringify(s)));
  assert.deepEqual(back.horizons, s.horizons);
  assert.equal(S.horizonsCovering('2026-11-19').includes('long'), false, 'it is not tied to any day');
});

test('a stretch priority can be put on one day, once', () => {
  let s = planned(DAY);
  s = S.addHorizonItem(s, 'week:2026-09-21', 'Digital cleanup', 'Every day but Sunday.', null);
  const it = S.horizonFor(s, 'week:2026-09-21')[0];
  s = S.addHorizonItemToDay(s, 'week:2026-09-21', it.id, DAY);
  const added = itemTitled(s, DAY, 'Digital cleanup');
  assert.ok(added);
  assert.equal(added.note, 'Every day but Sunday.');
  assert.notEqual(added.id, it.id, 'the day gets its own copy');
  assert.equal(S.addHorizonItemToDay(s, 'week:2026-09-21', it.id, DAY), s, 'not added twice');
});

test('horizons survive a round trip, and removing an area clears their tag', () => {
  let s = seeded();
  const god = s.areas[0].id;
  s = S.addHorizonItem(s, 'year:2026', 'Review goals and rhythms', '', god);
  s = S.updateHorizonItem(s, 'year:2026', S.horizonFor(s, 'year:2026')[0].id, { done: true });
  const back = S.normalize(JSON.parse(JSON.stringify(s)));
  assert.deepEqual(back.horizons, s.horizons);
  assert.deepEqual(S.normalize({ version: 3, areas: [], template: [] }).horizons, {}, 'older data has none');
  s = S.removeArea(s, god);
  assert.equal(S.horizonFor(s, 'year:2026')[0].areaId, null);
});

test('prepared stretches are offered when new or revised, and keep what was ticked', () => {
  let mine = seeded();
  mine = S.addHorizonItem(mine, 'month:2026-11', 'Strength', '', null);
  mine = S.updateHorizonItem(mine, 'month:2026-11', S.horizonFor(mine, 'month:2026-11')[0].id, { done: true });

  let theirs = seeded();
  theirs = S.addHorizonItem(theirs, 'month:2026-11', 'Find a home church', '', theirs.areas[1].id);
  theirs = S.addHorizonItem(theirs, 'month:2026-11', 'Strength', '', null);
  theirs = S.addHorizonItem(theirs, 'year:2026', 'Review goals', '', null);

  assert.deepEqual(S.horizonsAvailableFrom(mine, theirs), ['year:2026']);
  assert.deepEqual(S.horizonsDifferingFrom(mine, theirs), ['month:2026-11']);

  const next = S.takeHorizonsFrom(mine, theirs);
  assert.deepEqual(S.horizonFor(next, 'month:2026-11').map((it) => [it.title, it.done]),
    [['Find a home church', false], ['Strength', true]]);
  assert.equal(S.areaName(next, S.horizonFor(next, 'month:2026-11')[0].areaId), 'Family', 'areas match by name');
  assert.equal(S.horizonFor(next, 'year:2026').length, 1);
  assert.deepEqual(S.horizonsDifferingFrom(next, theirs), [], 'nothing left to offer');

  const ticked = S.updateHorizonItem(next, 'year:2026', S.horizonFor(next, 'year:2026')[0].id, { done: true });
  assert.deepEqual(S.horizonsDifferingFrom(ticked, theirs), [], 'ticking done is not a revision');
});

// ---- Taking prepared lists in automatically --------------------------------

test('a list prepared for today or later is taken in once, with no tap', () => {
  let s = planned('2026-12-19');
  s = S.addLog(s, '2026-12-19', S.planFor(s, '2026-12-19')[0].id, 'Prayed', 1);
  const seed = JSON.parse(JSON.stringify(s));
  seed.plans['2026-12-19'] = [
    { id: 'i_new1', title: S.planFor(s, '2026-12-19')[0].title, note: 'First.', areaId: null },
    { id: 'i_new2', title: 'Podcast', note: '', areaId: null },
  ];
  seed.plans['2026-12-20'] = [{ id: 'i_new3', title: 'Church', note: '', areaId: null }];
  seed.plans['2026-12-18'] = [{ id: 'i_old', title: 'Yesterday, changed', note: '', areaId: null }];
  seed.horizons = { 'month:2026-12': [{ id: 'h_1', title: 'Dentist', note: '', areaId: null, done: false }] };

  const first = S.syncFromSeed(s, seed, '2026-12-19');
  s = first.state;
  assert.deepEqual(S.planFor(s, '2026-12-19').map((it) => it.title), [seed.plans['2026-12-19'][0].title, 'Podcast']);
  assert.equal(S.planFor(s, '2026-12-20')[0].title, 'Church', 'a later day with nothing set gets it too');
  assert.equal(S.planFor(s, '2026-12-18').length, 0, 'a day already past is left alone');
  assert.equal(S.horizonFor(s, 'month:2026-12')[0].title, 'Dentist');
  assert.equal(S.logsForDate(s, '2026-12-19').length, 1, 'what was written stays');
  assert.ok(first.changed.includes('2026-12-19'));

  // Edited here afterwards: the same prepared version is not forced back.
  s = S.addPlanItem(s, '2026-12-19', 'My own addition', '', null);
  const again = S.syncFromSeed(s, seed, '2026-12-19');
  assert.equal(again.changed.length, 0);
  assert.equal(S.planFor(again.state, '2026-12-19').length, 3);

  // A newer prepared version is taken in.
  seed.plans['2026-12-19'].push({ id: 'i_new4', title: 'Family', note: '', areaId: null });
  const third = S.syncFromSeed(again.state, seed, '2026-12-19');
  assert.deepEqual(third.changed, ['2026-12-19']);
  assert.equal(S.planFor(third.state, '2026-12-19').at(-1).title, 'Family');

  // The record survives a save and load.
  const back = S.normalize(JSON.parse(JSON.stringify(third.state)));
  assert.equal(S.syncFromSeed(back, seed, '2026-12-19').changed.length, 0);
});

// ---- Steps under a priority ------------------------------------------------

test('a priority holds steps that can be added, ticked, edited and removed', () => {
  let s = planned(DAY);
  const course = itemTitled(s, DAY, 'Coursework');
  s = S.addStep(s, DAY, course.id, 'Practice tests', 'Two or three.');
  s = S.addStep(s, DAY, course.id, 'Moodle', '');
  s = S.addStep(s, DAY, course.id, '  ', '');
  let steps = itemTitled(s, DAY, 'Coursework').steps;
  assert.deepEqual(steps.map((x) => [x.title, x.note, x.done]), [['Practice tests', 'Two or three.', false], ['Moodle', '', false]]);

  s = S.updateStep(s, DAY, course.id, steps[1].id, { done: true, title: 'Fill in Moodle' });
  steps = itemTitled(s, DAY, 'Coursework').steps;
  assert.deepEqual(steps.map((x) => [x.title, x.done]), [['Practice tests', false], ['Fill in Moodle', true]]);
  assert.equal(S.daySummary(s, DAY).done, 0, 'a tick is not an entry');

  s = S.removeStep(s, DAY, course.id, steps[0].id);
  s = S.removeStep(s, DAY, course.id, steps[1].id);
  assert.equal('steps' in itemTitled(s, DAY, 'Coursework'), false, 'no empty list is left behind');
  assert.equal('steps' in itemTitled(s, DAY, 'Prayer'), false, 'items without steps carry none');
});

test('steps survive a round trip and copy onto a new day unticked', () => {
  let s = planned(DAY);
  const id = itemTitled(s, DAY, 'Coursework').id;
  s = S.addStep(s, DAY, id, 'Vocab', '');
  s = S.updateStep(s, DAY, id, itemTitled(s, DAY, 'Coursework').steps[0].id, { done: true });
  assert.deepEqual(S.normalize(JSON.parse(JSON.stringify(s))).plans, s.plans);

  s = S.seedPlanFromDate(s, NEXT, DAY);
  const copied = itemTitled(s, NEXT, 'Coursework').steps;
  assert.equal(copied.length, 1);
  assert.equal(copied[0].done, false);
  assert.notEqual(copied[0].id, itemTitled(s, DAY, 'Coursework').steps[0].id);
});

test('a revised day that adds steps is offered, and ticks carry over', () => {
  let mine = planned(DAY);
  const id = itemTitled(mine, DAY, 'Coursework').id;
  mine = S.addStep(mine, DAY, id, 'Moodle', '');
  mine = S.updateStep(mine, DAY, id, itemTitled(mine, DAY, 'Coursework').steps[0].id, { done: true });

  const bundle = JSON.parse(JSON.stringify(mine));
  const theirs = bundle.plans[DAY].find((it) => it.title === 'Coursework');
  theirs.steps = [{ id: 'x1', title: 'Practice tests', note: '', done: false }, { id: 'x2', title: 'Moodle', note: '', done: false }];

  assert.deepEqual(S.plansDifferingFrom(mine, bundle), [DAY]);
  const next = S.replacePlanFrom(mine, bundle, DAY);
  assert.deepEqual(itemTitled(next, DAY, 'Coursework').steps.map((x) => [x.title, x.done]),
    [['Practice tests', false], ['Moodle', true]]);

  const ticked = S.updateStep(next, DAY, id, 'x1', { done: true });
  assert.deepEqual(S.plansDifferingFrom(ticked, bundle), [], 'ticking is not a revision');
});
