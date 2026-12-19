/*
 * Pure state logic for the priorities tracker.
 *
 * The model, in the user's words: each night you set a numbered list of
 * priorities for the next day. The next day you say "I did this for that
 * priority" and it books in. Everything saves by day.
 *
 * So a day owns an ordered list of priorities, and that list changes from
 * day to day. Entries book against a priority on that day's list, or sit
 * off the list when you did something that was never on it.
 *
 * An optional area tag on a priority (God, Family, Work...) carries across
 * days, so growth in an area can be read over time. It is never required.
 *
 * No DOM, no storage. Every mutator returns a new state object. Loaded as a
 * classic script in the browser (window.PriorityStore) and via require() in
 * Node for tests.
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.PriorityStore = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SCHEMA_VERSION = 3;

  function uid(prefix) {
    return prefix + '_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  }

  function pad(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function dateKey(d) {
    const dt = d instanceof Date ? d : new Date(d);
    return dt.getFullYear() + '-' + pad(dt.getMonth() + 1) + '-' + pad(dt.getDate());
  }

  function shiftDateKey(key, days) {
    const [y, m, d] = key.split('-').map(Number);
    return dateKey(new Date(y, m - 1, d + days));
  }

  const DEFAULT_DAY_START = 4;

  // Which day it is for a person, not for a clock. Anything recorded before
  // the day-start hour still belongs to the day that has not been slept on,
  // so a list set at 1am lands on the evening it was actually set.
  function dayKeyNow(startHour, now) {
    const d = now === undefined || now === null ? new Date() : new Date(now);
    const start = typeof startHour === 'number' ? startHour : DEFAULT_DAY_START;
    const key = dateKey(d);
    return d.getHours() < start ? shiftDateKey(key, -1) : key;
  }

  function dayStartHour(state) {
    const v = state && state.settings ? Number(state.settings.dayStartHour) : NaN;
    return Number.isInteger(v) && v >= 0 && v <= 12 ? v : DEFAULT_DAY_START;
  }

  function setDayStartHour(state, hour) {
    const v = Number(hour);
    if (!Number.isInteger(v) || v < 0 || v > 12) return state;
    const s = clone(state);
    s.settings = Object.assign({}, s.settings, { dayStartHour: v });
    return s;
  }

  function clone(state) {
    return JSON.parse(JSON.stringify(state));
  }

  function createDefaultState() {
    return {
      version: SCHEMA_VERSION,
      settings: { dayStartHour: DEFAULT_DAY_START },
      standing: [],
      areas: [],
      template: [],
      plans: {},
      horizons: {},
      logs: [],
      reflections: {},
      applied: {},
    };
  }

  // Smaller pieces of one priority, ticked off as they get done. They belong
  // to the priority they sit under and never take a number of their own.
  function cleanSteps(rawSteps) {
    const out = [];
    for (const st of Array.isArray(rawSteps) ? rawSteps : []) {
      if (!st || typeof st.id !== 'string' || typeof st.title !== 'string') continue;
      out.push({
        id: st.id,
        title: st.title,
        note: typeof st.note === 'string' ? st.note : '',
        done: Boolean(st.done),
      });
    }
    return out;
  }

  function cleanItems(rawItems, areaIds) {
    const out = [];
    for (const it of Array.isArray(rawItems) ? rawItems : []) {
      if (!it || typeof it.id !== 'string' || typeof it.title !== 'string') continue;
      const areaId = typeof it.areaId === 'string' ? it.areaId : (typeof it.tierId === 'string' ? it.tierId : null);
      const item = {
        id: it.id,
        title: it.title,
        note: typeof it.note === 'string' ? it.note : '',
        areaId: areaId && areaIds.has(areaId) ? areaId : null,
      };
      const steps = cleanSteps(it.steps);
      if (steps.length) item.steps = steps;
      out.push(item);
    }
    return out;
  }

  // Steps for an item built from another one. `fresh` gives new ids and
  // clears the ticks, for a copy that starts over. `mine` is the item being
  // replaced, whose ticks carry over by id and then by name.
  function carrySteps(item, source, opts) {
    const theirs = cleanSteps(source && source.steps);
    if (!theirs.length) return item;
    const fresh = opts && opts.fresh;
    const mine = opts && opts.mine ? cleanSteps(opts.mine.steps) : [];
    const doneIds = new Set(mine.filter((st) => st.done).map((st) => st.id));
    const doneNames = new Set(mine.filter((st) => st.done).map((st) => st.title.trim().toLowerCase()));
    item.steps = theirs.map((st) => ({
      id: fresh ? uid('t') : st.id,
      title: st.title,
      note: st.note,
      done: fresh ? false : (doneIds.has(st.id) || doneNames.has(st.title.trim().toLowerCase())),
    }));
    return item;
  }

  // What a list says, ignoring what has been ticked: titles and notes of each
  // item and of its steps, in order.
  function sameWording(a, b) {
    if (a.title !== b.title || a.note !== b.note) return false;
    const x = cleanSteps(a.steps);
    const y = cleanSteps(b.steps);
    return x.length === y.length && x.every((st, i) => st.title === y[i].title && st.note === y[i].note);
  }

  // Accepts version 1 (one standing list), version 2 (per-day plans grouped
  // under categories) and version 3. Older shapes are converted, never lost.
  function normalize(raw) {
    if (!raw || typeof raw !== 'object') return null;

    const rawAreas = Array.isArray(raw.areas) ? raw.areas : (Array.isArray(raw.tiers) ? raw.tiers : null);
    if (!rawAreas) return null;
    const areas = rawAreas
      .filter((a) => a && typeof a.id === 'string' && typeof a.name === 'string')
      .map((a) => ({ id: a.id, name: a.name }));
    const areaIds = new Set(areas.map((a) => a.id));
    const areaName = new Map(areas.map((a) => [a.id, a.name]));

    const legacyV1 = !Array.isArray(raw.template) && Array.isArray(raw.priorities);
    const template = cleanItems(legacyV1 ? raw.priorities : raw.template, areaIds);
    if (!legacyV1 && !Array.isArray(raw.template) && !Array.isArray(raw.priorities)) return null;

    const plans = {};
    if (raw.plans && typeof raw.plans === 'object') {
      for (const date of Object.keys(raw.plans)) plans[date] = cleanItems(raw.plans[date], areaIds);
    }

    const rawLogs = Array.isArray(raw.logs) ? raw.logs : [];

    // Version 1 had no per-day plans: the standing list applied every day.
    if (legacyV1) {
      const dates = new Set();
      for (const l of rawLogs) if (l && typeof l.date === 'string') dates.add(l.date);
      if (raw.reflections && typeof raw.reflections === 'object') {
        for (const d of Object.keys(raw.reflections)) dates.add(d);
      }
      for (const d of dates) if (!plans[d]) plans[d] = template.map((it) => ({ ...it }));
    }

    // Version 2 let an entry sit on a category with no priority of its own.
    // A day's categories were effectively that day's list, so turn each one
    // that carries such entries into a real priority, keeping category order.
    const byDateArea = new Map();
    for (const l of rawLogs) {
      if (!l || typeof l.date !== 'string') continue;
      const itemId = typeof l.itemId === 'string' ? l.itemId : (typeof l.priorityId === 'string' ? l.priorityId : null);
      const plan = plans[l.date] || [];
      if (itemId && plan.some((it) => it.id === itemId)) continue;
      const areaId = typeof l.tierId === 'string' ? l.tierId : (typeof l.areaId === 'string' ? l.areaId : null);
      if (!areaId || !areaIds.has(areaId)) continue;
      if (!byDateArea.has(l.date)) byDateArea.set(l.date, new Set());
      byDateArea.get(l.date).add(areaId);
    }
    const promoted = new Map(); // date -> (areaId -> new item id)
    for (const [date, ids] of byDateArea) {
      if (!plans[date]) plans[date] = [];
      const map = new Map();
      // Follow the order the areas are declared in, which is the order the
      // list was kept in.
      for (const area of areas) {
        if (!ids.has(area.id)) continue;
        const existing = plans[date].find((it) => it.areaId === area.id && it.title === areaName.get(area.id));
        const item = existing || { id: uid('i'), title: areaName.get(area.id), note: '', areaId: area.id };
        if (!existing) plans[date].push(item);
        map.set(area.id, item.id);
      }
      promoted.set(date, map);
    }

    const logs = [];
    for (const l of rawLogs) {
      if (!l || typeof l.id !== 'string' || typeof l.date !== 'string') continue;
      const plan = plans[l.date] || [];
      const wanted = typeof l.itemId === 'string' ? l.itemId : (typeof l.priorityId === 'string' ? l.priorityId : null);
      let item = wanted ? plan.find((it) => it.id === wanted) : null;
      if (!item) {
        const areaId = typeof l.tierId === 'string' ? l.tierId : (typeof l.areaId === 'string' ? l.areaId : null);
        const mapped = areaId && promoted.get(l.date) ? promoted.get(l.date).get(areaId) : null;
        if (mapped) item = plan.find((it) => it.id === mapped) || null;
      }
      logs.push({
        id: l.id,
        date: l.date,
        itemId: item ? item.id : null,
        text: typeof l.text === 'string' ? l.text : '',
        at: typeof l.at === 'number' ? l.at : 0,
      });
    }

    const reflections = {};
    if (raw.reflections && typeof raw.reflections === 'object') {
      for (const key of Object.keys(raw.reflections)) {
        const r = raw.reflections[key];
        if (!r || typeof r !== 'object') continue;
        const scores = {};
        const rawScores = r.scores && typeof r.scores === 'object' ? r.scores : null;
        if (rawScores) {
          const plan = plans[key] || [];
          for (const id of Object.keys(rawScores)) {
            const v = Number(rawScores[id]);
            if (plan.some((it) => it.id === id) && v >= 1 && v <= 5) scores[id] = v;
          }
        }
        const orderNotes = [];
        for (const n of Array.isArray(r.orderNotes) ? r.orderNotes : []) {
          if (!n || typeof n.id !== 'string' || typeof n.text !== 'string') continue;
          orderNotes.push({
            id: n.id,
            text: n.text,
            at: typeof n.at === 'number' ? n.at : 0,
            auto: Boolean(n.auto),
          });
        }
        reflections[key] = {
          scores,
          orderNotes,
          crowdedOut: typeof r.crowdedOut === 'string' ? r.crowdedOut : '',
          note: typeof r.note === 'string' ? r.note : '',
          savedAt: typeof r.savedAt === 'number' ? r.savedAt : 0,
        };
      }
    }

    const rawStart = raw.settings ? Number(raw.settings.dayStartHour) : NaN;
    const settings = {
      dayStartHour: Number.isInteger(rawStart) && rawStart >= 0 && rawStart <= 12 ? rawStart : DEFAULT_DAY_START,
    };

    const standing = [];
    for (const n of Array.isArray(raw.standing) ? raw.standing : []) {
      if (!n || typeof n.id !== 'string' || typeof n.title !== 'string') continue;
      standing.push({ id: n.id, title: n.title, body: typeof n.body === 'string' ? n.body : '' });
    }

    const horizons = cleanHorizons(raw.horizons, areaIds);

    // Which version of each prepared day or stretch was last taken in, so a
    // new one is taken once and a list edited here afterwards is left alone.
    const applied = {};
    if (raw.applied && typeof raw.applied === 'object') {
      for (const k of Object.keys(raw.applied)) {
        if (typeof raw.applied[k] === 'string') applied[k] = raw.applied[k];
      }
    }

    return { version: SCHEMA_VERSION, settings, standing, areas, template, plans, horizons, logs, reflections, applied };
  }

  // ---- Areas (optional tags that carry across days) ----------------------

  function addArea(state, name) {
    const trimmed = String(name || '').trim();
    if (!trimmed) return state;
    const s = clone(state);
    s.areas.push({ id: uid('a'), name: trimmed });
    return s;
  }

  function renameArea(state, areaId, name) {
    const trimmed = String(name || '').trim();
    if (!trimmed) return state;
    const s = clone(state);
    const a = s.areas.find((x) => x.id === areaId);
    if (!a) return state;
    a.name = trimmed;
    return s;
  }

  // Removing an area clears the tag; it never deletes a priority or entry.
  function removeArea(state, areaId) {
    if (!state.areas.some((a) => a.id === areaId)) return state;
    const s = clone(state);
    s.areas = s.areas.filter((a) => a.id !== areaId);
    for (const it of s.template) if (it.areaId === areaId) it.areaId = null;
    for (const date of Object.keys(s.plans)) {
      for (const it of s.plans[date]) if (it.areaId === areaId) it.areaId = null;
    }
    for (const key of Object.keys(s.horizons || {})) {
      for (const it of s.horizons[key]) if (it.areaId === areaId) it.areaId = null;
    }
    return s;
  }

  function areaName(state, areaId) {
    const a = state.areas.find((x) => x.id === areaId);
    return a ? a.name : '';
  }

  // ---- The usual list (seeds a new day) ----------------------------------

  function addTemplateItem(state, title, note, areaId) {
    const trimmed = String(title || '').trim();
    if (!trimmed) return state;
    const s = clone(state);
    s.template.push({
      id: uid('u'),
      title: trimmed,
      note: String(note || '').trim(),
      areaId: areaId && s.areas.some((a) => a.id === areaId) ? areaId : null,
    });
    return s;
  }

  function updateTemplateItem(state, itemId, fields) {
    const s = clone(state);
    const it = s.template.find((x) => x.id === itemId);
    if (!it) return state;
    applyFields(s, it, fields);
    return s;
  }

  function moveTemplateItem(state, itemId, direction) {
    const s = clone(state);
    return swap(s, s.template, itemId, direction) ? s : state;
  }

  function removeTemplateItem(state, itemId) {
    if (!state.template.some((it) => it.id === itemId)) return state;
    const s = clone(state);
    s.template = s.template.filter((it) => it.id !== itemId);
    return s;
  }

  function applyFields(s, item, fields) {
    if (typeof fields.title === 'string' && fields.title.trim()) item.title = fields.title.trim();
    if (typeof fields.note === 'string') item.note = fields.note.trim();
    if ('areaId' in fields) {
      const v = fields.areaId;
      item.areaId = v && s.areas.some((a) => a.id === v) ? v : null;
    }
  }

  function swap(s, list, itemId, direction) {
    const i = list.findIndex((x) => x.id === itemId);
    const j = i + direction;
    if (i < 0 || j < 0 || j >= list.length) return false;
    [list[i], list[j]] = [list[j], list[i]];
    return true;
  }

  // ---- A day's ordered list ----------------------------------------------

  function planFor(state, date) {
    return state.plans[date] || [];
  }

  function hasPlan(state, date) {
    return Array.isArray(state.plans[date]);
  }

  function lastPlannedDate(state, before, lookback) {
    for (let i = 1; i <= (lookback || 30); i++) {
      const d = shiftDateKey(before, -i);
      if (planFor(state, d).length) return d;
    }
    return null;
  }

  function setPlan(state, date, items) {
    const s = clone(state);
    s.plans[date] = cleanItems(items, new Set(s.areas.map((a) => a.id)));
    return s;
  }

  function seedPlanFromTemplate(state, date) {
    return setPlan(state, date, state.template.map((it) => carrySteps({ ...it, id: uid('i'), steps: [] }, it, { fresh: true })));
  }

  function seedPlanFromDate(state, date, sourceDate) {
    return setPlan(state, date, planFor(state, sourceDate).map((it) => carrySteps({ ...it, id: uid('i'), steps: [] }, it, { fresh: true })));
  }

  function clearPlan(state, date) {
    if (!hasPlan(state, date)) return state;
    const s = clone(state);
    delete s.plans[date];
    for (const l of s.logs) if (l.date === date) l.itemId = null;
    if (s.reflections[date]) s.reflections[date].scores = {};
    return s;
  }

  function addPlanItem(state, date, title, note, areaId) {
    const trimmed = String(title || '').trim();
    if (!trimmed) return state;
    const s = clone(state);
    if (!s.plans[date]) s.plans[date] = [];
    s.plans[date].push({
      id: uid('i'),
      title: trimmed,
      note: String(note || '').trim(),
      areaId: areaId && s.areas.some((a) => a.id === areaId) ? areaId : null,
    });
    return s;
  }

  // Insert at a 1-based position, pushing everything at or below it down.
  function insertPlanItem(state, date, position, title, note, areaId) {
    const next = addPlanItem(state, date, title, note, areaId);
    if (next === state) return state;
    const list = next.plans[date];
    const item = list.pop();
    const at = Math.max(0, Math.min(list.length, Number(position) - 1));
    list.splice(at, 0, item);
    return next;
  }

  function updatePlanItem(state, date, itemId, fields) {
    const s = clone(state);
    const it = (s.plans[date] || []).find((x) => x.id === itemId);
    if (!it) return state;
    applyFields(s, it, fields);
    return s;
  }

  function movePlanItem(state, date, itemId, direction) {
    const s = clone(state);
    return swap(s, s.plans[date] || [], itemId, direction) ? s : state;
  }

  // Dropping a priority keeps what was booked against it: those entries move
  // off the list rather than disappearing.
  function removePlanItem(state, date, itemId) {
    if (!planFor(state, date).some((it) => it.id === itemId)) return state;
    const s = clone(state);
    s.plans[date] = s.plans[date].filter((it) => it.id !== itemId);
    for (const l of s.logs) if (l.date === date && l.itemId === itemId) l.itemId = null;
    if (s.reflections[date]) delete s.reflections[date].scores[itemId];
    return s;
  }

  // ---- Steps under a day's priority -------------------------------------

  function addStep(state, date, itemId, title, note) {
    const trimmed = String(title || '').trim();
    if (!trimmed) return state;
    const s = clone(state);
    const it = (s.plans[date] || []).find((x) => x.id === itemId);
    if (!it) return state;
    if (!Array.isArray(it.steps)) it.steps = [];
    it.steps.push({ id: uid('t'), title: trimmed, note: String(note || '').trim(), done: false });
    return s;
  }

  function updateStep(state, date, itemId, stepId, fields) {
    const s = clone(state);
    const it = (s.plans[date] || []).find((x) => x.id === itemId);
    const st = it && Array.isArray(it.steps) ? it.steps.find((x) => x.id === stepId) : null;
    if (!st) return state;
    if (typeof fields.title === 'string' && fields.title.trim()) st.title = fields.title.trim();
    if (typeof fields.note === 'string') st.note = fields.note.trim();
    if ('done' in fields) st.done = Boolean(fields.done);
    return s;
  }

  function removeStep(state, date, itemId, stepId) {
    const it = planFor(state, date).find((x) => x.id === itemId);
    if (!it || !Array.isArray(it.steps) || !it.steps.some((x) => x.id === stepId)) return state;
    const s = clone(state);
    const own = s.plans[date].find((x) => x.id === itemId);
    own.steps = own.steps.filter((x) => x.id !== stepId);
    if (!own.steps.length) delete own.steps;
    return s;
  }

  function promoteToTemplate(state, date, itemId) {
    const it = planFor(state, date).find((x) => x.id === itemId);
    if (!it) return state;
    if (state.template.some((t) => t.title === it.title)) return state;
    const s = clone(state);
    s.template.push({ id: uid('u'), title: it.title, note: it.note, areaId: it.areaId });
    return s;
  }

  // ---- Entries ------------------------------------------------------------

  // `itemId` names a priority on that day's list; null books it off the list.
  function addLog(state, date, itemId, text, now) {
    if (itemId && !planFor(state, date).some((it) => it.id === itemId)) return state;
    const s = clone(state);
    s.logs.push({
      id: uid('l'),
      date,
      itemId: itemId || null,
      text: String(text || '').trim(),
      at: typeof now === 'number' ? now : Date.now(),
    });
    return s;
  }

  function moveLog(state, logId, itemId) {
    const l = state.logs.find((x) => x.id === logId);
    if (!l) return state;
    if (itemId && !planFor(state, l.date).some((it) => it.id === itemId)) return state;
    const s = clone(state);
    s.logs.find((x) => x.id === logId).itemId = itemId || null;
    return s;
  }

  function removeLog(state, logId) {
    if (!state.logs.some((l) => l.id === logId)) return state;
    const s = clone(state);
    s.logs = s.logs.filter((l) => l.id !== logId);
    return s;
  }

  function logsForDate(state, date) {
    return state.logs.filter((l) => l.date === date).sort((a, b) => a.at - b.at);
  }

  function logsForItem(state, date, itemId) {
    return logsForDate(state, date).filter((l) => l.itemId === itemId);
  }

  function offListLogs(state, date) {
    return logsForDate(state, date).filter((l) => !l.itemId);
  }

  // ---- Standing commitments ----------------------------------------------
  //
  // Things that hold every day and are not worked through like a list item,
  // so they never take a number or push a priority down.

  function addStanding(state, title, body) {
    const trimmed = String(title || '').trim();
    if (!trimmed) return state;
    const s = clone(state);
    s.standing.push({ id: uid('s'), title: trimmed, body: String(body || '').trim() });
    return s;
  }

  function updateStanding(state, id, fields) {
    const s = clone(state);
    const n = s.standing.find((x) => x.id === id);
    if (!n) return state;
    if (typeof fields.title === 'string' && fields.title.trim()) n.title = fields.title.trim();
    if (typeof fields.body === 'string') n.body = fields.body.trim();
    return s;
  }

  function moveStanding(state, id, direction) {
    const s = clone(state);
    return swap(s, s.standing, id, direction) ? s : state;
  }

  function removeStanding(state, id) {
    if (!state.standing.some((n) => n.id === id)) return state;
    const s = clone(state);
    s.standing = s.standing.filter((n) => n.id !== id);
    return s;
  }

  // ---- Longer horizons ----------------------------------------------------
  //
  // Priorities that hold for a stretch rather than a day: the rest of a week,
  // the rest of a month, the rest of the year. Each stretch owns one ordered
  // list, keyed by when it starts, so it is written once instead of copied
  // onto every day. Weeks run Monday to Sunday. One more list, 'long', holds
  // what runs past the year (five or ten years out) and has no end date.

  const LONG_KEY = 'long';
  const HORIZON_KEY = /^(week:\d{4}-\d{2}-\d{2}|month:\d{4}-\d{2}|year:\d{4}|long)$/;

  function isHorizonKey(key) {
    return typeof key === 'string' && HORIZON_KEY.test(key);
  }

  function weekStart(date) {
    const [y, m, d] = date.split('-').map(Number);
    const back = (new Date(y, m - 1, d).getDay() + 6) % 7;
    return shiftDateKey(date, -back);
  }

  function weekKey(date) {
    return 'week:' + weekStart(date);
  }

  function monthKey(date) {
    return 'month:' + date.slice(0, 7);
  }

  function yearKey(date) {
    return 'year:' + date.slice(0, 4);
  }

  // The first and last day a stretch covers.
  function horizonSpan(key) {
    if (key === LONG_KEY) return { kind: 'long', from: '0000-01-01', to: '9999-12-31' };
    const [kind, start] = key.split(':');
    if (kind === 'week') return { kind, from: start, to: shiftDateKey(start, 6) };
    if (kind === 'month') {
      const [y, m] = start.split('-').map(Number);
      return { kind, from: start + '-01', to: dateKey(new Date(y, m, 0)) };
    }
    return { kind, from: start + '-01-01', to: start + '-12-31' };
  }

  // The stretches worth planning from a given day: this week and the three
  // after it, this month and the next, this year and the next (to plan it
  // ahead), and the long term.
  function horizonKeysFrom(date) {
    const thisMonth = monthKey(date);
    const [y, m] = date.split('-').map(Number);
    const nextMonth = monthKey(dateKey(new Date(y, m, 1)));
    const weeks = [0, 1, 2, 3].map((i) => weekKey(shiftDateKey(weekStart(date), i * 7)));
    return { week: weeks, month: [thisMonth, nextMonth], year: [yearKey(date), 'year:' + (y + 1)], long: [LONG_KEY] };
  }

  // The stretches a given day falls inside, narrowest first.
  function horizonsCovering(date) {
    return [weekKey(date), monthKey(date), yearKey(date)];
  }

  function cleanHorizonItems(rawItems, areaIds) {
    const done = new Map();
    for (const it of Array.isArray(rawItems) ? rawItems : []) {
      if (it && typeof it.id === 'string') done.set(it.id, Boolean(it.done));
    }
    return cleanItems(rawItems, areaIds).map((it) => ({ ...it, done: done.get(it.id) || false }));
  }

  function cleanHorizons(raw, areaIds) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const key of Object.keys(raw)) {
      if (isHorizonKey(key)) out[key] = cleanHorizonItems(raw[key], areaIds);
    }
    return out;
  }

  function horizonFor(state, key) {
    return (state.horizons && state.horizons[key]) || [];
  }

  function addHorizonItem(state, key, title, note, areaId) {
    const trimmed = String(title || '').trim();
    if (!trimmed || !isHorizonKey(key)) return state;
    const s = clone(state);
    if (!s.horizons) s.horizons = {};
    if (!s.horizons[key]) s.horizons[key] = [];
    s.horizons[key].push({
      id: uid('h'),
      title: trimmed,
      note: String(note || '').trim(),
      areaId: areaId && s.areas.some((a) => a.id === areaId) ? areaId : null,
      done: false,
    });
    return s;
  }

  function updateHorizonItem(state, key, itemId, fields) {
    const s = clone(state);
    const it = horizonFor(s, key).find((x) => x.id === itemId);
    if (!it) return state;
    applyFields(s, it, fields);
    if ('done' in fields) it.done = Boolean(fields.done);
    return s;
  }

  function moveHorizonItem(state, key, itemId, direction) {
    const s = clone(state);
    return swap(s, horizonFor(s, key), itemId, direction) ? s : state;
  }

  function removeHorizonItem(state, key, itemId) {
    if (!horizonFor(state, key).some((it) => it.id === itemId)) return state;
    const s = clone(state);
    s.horizons[key] = s.horizons[key].filter((it) => it.id !== itemId);
    if (!s.horizons[key].length) delete s.horizons[key];
    return s;
  }

  // Put a longer-horizon priority onto one day's list, so it can be booked
  // against there. Nothing happens if that day already has it by name.
  function addHorizonItemToDay(state, key, itemId, date) {
    const it = horizonFor(state, key).find((x) => x.id === itemId);
    if (!it) return state;
    const name = it.title.trim().toLowerCase();
    if (planFor(state, date).some((x) => x.title.trim().toLowerCase() === name)) return state;
    const next = addPlanItem(state, date, it.title, it.note, it.areaId);
    const list = next.plans[date];
    list[list.length - 1] = carrySteps(list[list.length - 1], it, { fresh: true });
    return next;
  }

  // The stretch just before this one, of the same kind: the month before a
  // month, the year before a year. Weeks and the long term have none here.
  function previousHorizonKey(key) {
    const span = horizonSpan(key);
    if (span.kind === 'month') return monthKey(shiftDateKey(span.from, -1));
    if (span.kind === 'year') return yearKey(shiftDateKey(span.from, -1));
    return null;
  }

  // What the stretch before this one left unfinished and this one does not
  // already hold by name.
  function carryableInto(state, key) {
    const prev = previousHorizonKey(key);
    if (!prev) return [];
    const have = new Set(horizonFor(state, key).map((it) => it.title.trim().toLowerCase()));
    return horizonFor(state, prev).filter((it) => !it.done && !have.has(it.title.trim().toLowerCase()));
  }

  // Bring those unfinished priorities forward, after anything already set.
  // The earlier stretch keeps its own record unchanged.
  function carryOverInto(state, key) {
    const items = carryableInto(state, key);
    if (!items.length) return state;
    const s = clone(state);
    if (!s.horizons) s.horizons = {};
    s.horizons[key] = horizonFor(s, key).concat(items.map((it) => ({
      id: uid('h'), title: it.title, note: it.note, areaId: it.areaId, done: false,
    })));
    return s;
  }

  // Whether a day's list already serves a stretch priority: the same name,
  // or something filed under the same area when no other priority in view
  // (peers) shares that area, so one area never vouches for two goals.
  function servedOnDay(state, item, date, peers) {
    const name = item.title.trim().toLowerCase();
    const areaOnly = item.areaId && !(peers || []).some((p) => p.id !== item.id && p.areaId === item.areaId
      && p.title.trim().toLowerCase() !== name);
    return planFor(state, date).some((x) => x.title.trim().toLowerCase() === name || (areaOnly && x.areaId === item.areaId));
  }

  function remapAreas(s, other) {
    const byName = new Map(s.areas.map((a) => [a.name.toLowerCase(), a.id]));
    const remap = new Map();
    for (const a of (other.areas || [])) {
      const key = a.name.toLowerCase();
      if (!byName.has(key)) {
        const id = uid('a');
        s.areas.push({ id, name: a.name });
        byName.set(key, id);
      }
      remap.set(a.id, byName.get(key));
    }
    return remap;
  }

  // Stretches prepared elsewhere that this browser holds nothing for.
  function horizonsAvailableFrom(state, other) {
    if (!other || !other.horizons) return [];
    return Object.keys(other.horizons)
      .filter((key) => horizonFor(other, key).length && !horizonFor(state, key).length)
      .sort();
  }

  // Stretches both sides hold where the prepared version reads differently.
  // Ticking something done here is not a difference.
  function horizonsDifferingFrom(state, other) {
    if (!other || !other.horizons) return [];
    return Object.keys(other.horizons).filter((key) => {
      const mine = horizonFor(state, key);
      const theirs = horizonFor(other, key);
      if (!mine.length || !theirs.length) return false;
      if (mine.length !== theirs.length) return true;
      return mine.some((it, i) => !sameWording(it, theirs[i]));
    }).sort();
  }

  // Take the prepared version of each stretch named, or of every stretch that
  // is new or revised when none are named. What was ticked done here stays
  // ticked, matched by id and then by name.
  function takeHorizonsFrom(state, other, onlyKeys) {
    const keys = onlyKeys || horizonsAvailableFrom(state, other).concat(horizonsDifferingFrom(state, other));
    const wanted = keys.filter((k) => horizonFor(other, k).length);
    if (!wanted.length) return state;
    const s = clone(state);
    if (!s.horizons) s.horizons = {};
    const remap = remapAreas(s, other);
    for (const key of wanted) {
      const mine = horizonFor(s, key);
      const doneIds = new Set(mine.filter((it) => it.done).map((it) => it.id));
      const doneNames = new Set(mine.filter((it) => it.done).map((it) => it.title.trim().toLowerCase()));
      s.horizons[key] = horizonFor(other, key).map((it) => carrySteps({
        id: it.id,
        title: it.title,
        note: it.note,
        areaId: it.areaId && remap.has(it.areaId) ? remap.get(it.areaId) : null,
        done: doneIds.has(it.id) || doneNames.has(it.title.trim().toLowerCase()),
      }, it, { mine: mine.find((x) => x.id === it.id) || mine.find((x) => x.title === it.title) || null }));
    }
    return s;
  }

  // ---- Order notes --------------------------------------------------------
  //
  // A live inversion disappears the moment the skipped priority gets an
  // entry, so what actually happened has to be written down when it happens.
  // These notes are that record, and they stay editable.

  function ensureReflection(s, date) {
    const prev = s.reflections[date];
    if (!prev) s.reflections[date] = { scores: {}, orderNotes: [], crowdedOut: '', note: '', savedAt: 0 };
    else if (!Array.isArray(prev.orderNotes)) prev.orderNotes = [];
    return s.reflections[date];
  }

  function orderNotesFor(state, date) {
    const r = state.reflections[date];
    return r && Array.isArray(r.orderNotes) ? r.orderNotes : [];
  }

  function addOrderNote(state, date, text, opts, now) {
    const trimmed = String(text || '').trim();
    if (!trimmed) return state;
    const s = clone(state);
    ensureReflection(s, date).orderNotes.push({
      id: uid('n'),
      text: trimmed,
      at: typeof now === 'number' ? now : Date.now(),
      auto: Boolean(opts && opts.auto),
    });
    return s;
  }

  function updateOrderNote(state, date, noteId, text) {
    const trimmed = String(text || '').trim();
    if (!trimmed) return state;
    const s = clone(state);
    const n = orderNotesFor(s, date).find((x) => x.id === noteId);
    if (!n) return state;
    n.text = trimmed;
    return s;
  }

  function removeOrderNote(state, date, noteId) {
    if (!orderNotesFor(state, date).some((n) => n.id === noteId)) return state;
    const s = clone(state);
    s.reflections[date].orderNotes = s.reflections[date].orderNotes.filter((n) => n.id !== noteId);
    return s;
  }

  // What to write down when a priority is worked while higher ones are still
  // empty. Returns null when nothing above it was skipped.
  function describeSkippedAbove(state, date, itemId) {
    const items = daySummary(state, date).items;
    const idx = items.findIndex((e) => e.item.id === itemId);
    if (idx < 0) return null;
    const above = items.slice(0, idx).filter((e) => !e.done);
    if (!above.length) return null;
    const me = items[idx];
    const names = above.map((e) => '#' + e.position + ' ' + e.item.title);
    const shown = names.slice(0, 3).join(', ');
    const extra = names.length > 3 ? ' and ' + (names.length - 3) + ' more' : '';
    return 'Worked #' + me.position + ' ' + me.item.title + ' while ' + shown + extra + ' had nothing yet.';
  }

  // ---- Merging in a day from elsewhere ------------------------------------
  //
  // Bringing a prepared day into a browser that is already in use. Only days
  // with no list of their own are added, so nothing already recorded can be
  // overwritten. Areas and standing commitments are matched by name so they
  // are never duplicated.

  function plansAvailableFrom(state, other) {
    if (!other || !other.plans) return [];
    return Object.keys(other.plans)
      .filter((date) => (other.plans[date] || []).length && !planFor(state, date).length)
      .sort();
  }

  // `onlyDates` limits the merge to particular days, for offering a single
  // day where the user is standing rather than all of them at once.
  function addPlansFrom(state, other, onlyDates) {
    const wanted = onlyDates ? new Set(onlyDates) : null;
    const dates = plansAvailableFrom(state, other).filter((d) => !wanted || wanted.has(d));
    const newStanding = (other && other.standing ? other.standing : [])
      .filter((n) => !state.standing.some((x) => x.title.toLowerCase() === n.title.toLowerCase()));
    if (!dates.length && !newStanding.length) return state;

    const s = clone(state);
    const byName = new Map(s.areas.map((a) => [a.name.toLowerCase(), a.id]));
    const remap = new Map();
    for (const a of (other.areas || [])) {
      const key = a.name.toLowerCase();
      if (!byName.has(key)) {
        const id = uid('a');
        s.areas.push({ id, name: a.name });
        byName.set(key, id);
      }
      remap.set(a.id, byName.get(key));
    }

    for (const n of newStanding) {
      s.standing.push({ id: uid('s'), title: n.title, body: n.body });
    }

    for (const date of dates) {
      s.plans[date] = other.plans[date].map((it) => carrySteps({
        id: it.id,
        title: it.title,
        note: it.note,
        areaId: it.areaId && remap.has(it.areaId) ? remap.get(it.areaId) : null,
      }, it));
    }
    return s;
  }

  // Copy a prepared list onto a different day, with fresh ids so the two days
  // stay independent. Used when a list was filed against the wrong date.
  function copyPlanFrom(state, other, fromDate, toDate) {
    const theirs = other && other.plans ? other.plans[fromDate] : null;
    if (!theirs || !theirs.length) return state;
    const s = clone(state);
    const byName = new Map(s.areas.map((a) => [a.name.toLowerCase(), a.id]));
    const remap = new Map();
    for (const a of (other.areas || [])) {
      const key = a.name.toLowerCase();
      if (!byName.has(key)) {
        const id = uid('a');
        s.areas.push({ id, name: a.name });
        byName.set(key, id);
      }
      remap.set(a.id, byName.get(key));
    }
    s.plans[toDate] = theirs.map((it) => carrySteps({
      id: uid('i'),
      title: it.title,
      note: it.note,
      areaId: it.areaId && remap.has(it.areaId) ? remap.get(it.areaId) : null,
    }, it, { fresh: true }));
    return s;
  }

  // Dates where both sides hold a list and the two differ. These are the days
  // a revision would change, so they are offered separately and never applied
  // without being asked for.
  function plansDifferingFrom(state, other) {
    if (!other || !other.plans) return [];
    return Object.keys(other.plans).filter((date) => {
      const mine = planFor(state, date);
      const theirs = other.plans[date] || [];
      if (!mine.length || !theirs.length) return false;
      if (mine.length !== theirs.length) return true;
      return mine.some((it, i) => !sameWording(it, theirs[i]));
    }).sort();
  }

  // ---- Taking prepared lists in automatically ------------------------------
  //
  // A list prepared for today or a later day is what was asked for, so it is
  // taken in on its own the first time it is seen, with no tap. Each prepared
  // version is taken once: change the day here afterwards and it stays as you
  // left it until a newer version is prepared. Days already past are never
  // touched, and what was written against a day stays attached.

  function listPrint(items) {
    return JSON.stringify((items || []).map((it) => [it.title, it.note || '',
      (it.steps || []).map((st) => [st.title, st.note || ''])]));
  }

  function syncFromSeed(state, seed, today) {
    if (!seed) return { state, changed: [] };
    let s = state;
    const applied = Object.assign({}, state.applied || {});
    const changed = [];

    for (const date of Object.keys(seed.plans || {}).sort()) {
      if (date < today) continue;
      const theirs = seed.plans[date];
      if (!theirs || !theirs.length) continue;
      const print = listPrint(theirs);
      const key = 'plan:' + date;
      if (applied[key] === print) continue;
      applied[key] = print;
      if (listPrint(planFor(s, date)) === print) continue;
      s = planFor(s, date).length ? replacePlanFrom(s, seed, date) : addPlansFrom(s, seed, [date]);
      changed.push(date);
    }

    for (const key of Object.keys(seed.horizons || {}).sort()) {
      if (!isHorizonKey(key) || horizonSpan(key).to < today) continue;
      const theirs = horizonFor(seed, key);
      if (!theirs.length) continue;
      const print = listPrint(theirs);
      const akey = 'hz:' + key;
      if (applied[akey] === print) continue;
      applied[akey] = print;
      if (listPrint(horizonFor(s, key)) === print) continue;
      s = takeHorizonsFrom(s, seed, [key]);
      changed.push(key);
    }

    const out = s === state ? clone(state) : s;
    out.applied = applied;
    return { state: out, changed };
  }

  // Swap in a revised list for one day. Entries are re-attached by id, then by
  // title; anything left over moves off the list rather than being deleted.
  function replacePlanFrom(state, other, date) {
    const theirs = other && other.plans ? other.plans[date] : null;
    if (!theirs || !theirs.length) return state;

    const s = clone(state);
    const byName = new Map(s.areas.map((a) => [a.name.toLowerCase(), a.id]));
    const remap = new Map();
    for (const a of (other.areas || [])) {
      const key = a.name.toLowerCase();
      if (!byName.has(key)) {
        const id = uid('a');
        s.areas.push({ id, name: a.name });
        byName.set(key, id);
      }
      remap.set(a.id, byName.get(key));
    }

    const before = planFor(s, date);
    const oldTitleById = new Map(before.map((it) => [it.id, it.title]));
    const mineFor = (it) => before.find((x) => x.id === it.id) || before.find((x) => x.title === it.title) || null;
    s.plans[date] = theirs.map((it) => carrySteps({
      id: it.id,
      title: it.title,
      note: it.note,
      areaId: it.areaId && remap.has(it.areaId) ? remap.get(it.areaId) : null,
    }, it, { mine: mineFor(it) }));

    const ids = new Set(s.plans[date].map((it) => it.id));
    const idByTitle = new Map(s.plans[date].map((it) => [it.title, it.id]));
    for (const l of s.logs) {
      if (l.date !== date || !l.itemId || ids.has(l.itemId)) continue;
      const wasCalled = oldTitleById.get(l.itemId);
      l.itemId = wasCalled && idByTitle.has(wasCalled) ? idByTitle.get(wasCalled) : null;
    }
    if (s.reflections[date]) {
      const scores = {};
      for (const id of Object.keys(s.reflections[date].scores)) {
        if (ids.has(id)) scores[id] = s.reflections[date].scores[id];
      }
      s.reflections[date].scores = scores;
    }
    return s;
  }

  // ---- Evening check-in ---------------------------------------------------

  function saveReflection(state, date, fields, now) {
    const s = clone(state);
    // ensureReflection also guarantees orderNotes exists, so saving a
    // check-in can never quietly drop the day's order record.
    const prev = ensureReflection(s, date);
    const scores = { ...prev.scores };
    if (fields.scores && typeof fields.scores === 'object') {
      const plan = planFor(s, date);
      for (const id of Object.keys(fields.scores)) {
        const v = Number(fields.scores[id]);
        if (plan.some((it) => it.id === id) && v >= 1 && v <= 5) scores[id] = v;
        else delete scores[id];
      }
    }
    s.reflections[date] = {
      scores,
      orderNotes: prev.orderNotes,
      crowdedOut: typeof fields.crowdedOut === 'string' ? fields.crowdedOut.trim() : prev.crowdedOut,
      note: typeof fields.note === 'string' ? fields.note.trim() : prev.note,
      savedAt: typeof now === 'number' ? now : Date.now(),
    };
    return s;
  }

  // ---- Summaries ----------------------------------------------------------

  function daySummary(state, date) {
    const logs = logsForDate(state, date);
    const reflection = state.reflections[date] || null;
    const items = planFor(state, date).map((it, i) => {
      const own = logs.filter((l) => l.itemId === it.id);
      return {
        item: it,
        position: i + 1,
        logs: own,
        done: own.length > 0,
        score: reflection && reflection.scores[it.id] ? reflection.scores[it.id] : null,
      };
    });
    const offList = logs.filter((l) => !l.itemId);
    return {
      date,
      items,
      offList,
      hasPlan: hasPlan(state, date),
      planned: items.length,
      done: items.filter((x) => x.done).length,
      logCount: logs.length,
      reflection,
    };
  }

  function untouchedItems(state, date) {
    return daySummary(state, date).items.filter((x) => !x.done).map((x) => x.item);
  }

  // The failure mode this exists for: something further down the list got
  // attention while something above it got none.
  function inversions(state, date) {
    const items = daySummary(state, date).items;
    const out = [];
    for (let i = 0; i < items.length; i++) {
      if (items[i].done) continue;
      const lower = items.slice(i + 1).find((x) => x.done);
      if (lower) out.push({ neglected: items[i], favored: lower });
    }
    return out;
  }

  function history(state, today, days) {
    const out = [];
    for (let i = 0; i < days; i++) {
      const date = shiftDateKey(today, -i);
      const s = daySummary(state, date);
      if (s.logCount > 0 || s.reflection || s.planned > 0) out.push(s);
    }
    return out;
  }

  function streak(state, today) {
    let count = 0;
    let date = today;
    if (logsForDate(state, date).length === 0) date = shiftDateKey(date, -1);
    while (logsForDate(state, date).length > 0) {
      count++;
      date = shiftDateKey(date, -1);
    }
    return count;
  }

  // ---- Trends -------------------------------------------------------------

  // Where a priority sat, as a share of its list rather than a raw number, so
  // a day of three and a day of fourteen can be compared. The top of any list
  // is 1; the bottom of a long list sits lower than the bottom of a short one.
  function heightOf(position, length) {
    return length > 0 ? (length - position + 1) / length : 0;
  }

  // Reads back over the days: how often something was listed, how high it was
  // put, and how often anything was actually booked against it. The gap
  // between the second and the third is the thing worth seeing.
  function trends(state, today, days) {
    const span = Math.max(1, days || 30);
    const from = shiftDateKey(today, -(span - 1));
    const inRange = (d) => d >= from && d <= today;

    const seen = new Set();
    for (const d of Object.keys(state.plans)) if (inRange(d)) seen.add(d);
    for (const l of state.logs) if (inRange(l.date)) seen.add(l.date);
    for (const d of Object.keys(state.reflections)) if (inRange(d)) seen.add(d);
    const dates = Array.from(seen).sort();

    const areas = new Map();
    const titles = new Map();
    let daysWithList = 0;
    let daysWithEntries = 0;
    let entries = 0;
    let untagged = 0;

    const blank = () => ({
      label: '', days: new Set(), workedDays: new Set(), appearances: 0,
      entries: 0, posSum: 0, heightSum: 0, topThree: 0,
      lastListed: null, lastWorked: null,
    });

    for (const date of dates) {
      const plan = planFor(state, date);
      const logs = logsForDate(state, date);
      if (plan.length) daysWithList++;
      if (logs.length) {
        daysWithEntries++;
        entries += logs.length;
      }

      for (let i = 0; i < plan.length; i++) {
        const it = plan[i];
        const position = i + 1;
        const own = logs.filter((l) => l.itemId === it.id).length;

        const bump = (map, key, label) => {
          if (!map.has(key)) map.set(key, blank());
          const a = map.get(key);
          a.label = label;
          a.days.add(date);
          a.appearances++;
          a.posSum += position;
          a.heightSum += heightOf(position, plan.length);
          if (position <= 3) a.topThree++;
          a.lastListed = date;
          if (own) {
            a.workedDays.add(date);
            a.entries += own;
            a.lastWorked = date;
          }
        };

        if (it.areaId) bump(areas, it.areaId, areaName(state, it.areaId) || 'Untagged');
        else untagged++;
        bump(titles, it.title.trim().toLowerCase(), it.title.trim());
      }
    }

    const shape = (map) => Array.from(map.entries()).map(([key, a]) => ({
      key,
      name: a.label,
      days: a.days.size,
      workedDays: a.workedDays.size,
      appearances: a.appearances,
      entries: a.entries,
      avgPosition: a.posSum / a.appearances,
      avgHeight: a.heightSum / a.appearances,
      topThree: a.topThree,
      lastListed: a.lastListed,
      lastWorked: a.lastWorked,
    }));

    const byHeight = (x, y) => y.avgHeight - x.avgHeight || y.days - x.days
      || x.name.localeCompare(y.name);

    const areaRows = shape(areas).sort(byHeight);
    const titleRows = shape(titles).sort((x, y) => y.days - x.days || byHeight(x, y));

    // Held high but with nothing booked against it. Only meaningful once some
    // days have entries at all, or it would flag everything.
    const gaps = daysWithEntries
      ? areaRows.filter((r) => r.days >= 2 && r.avgHeight >= 0.5 && r.workedDays === 0)
      : [];

    const orderNotes = [];
    for (const date of dates) {
      for (const n of orderNotesFor(state, date)) orderNotes.push({ date, text: n.text, id: n.id });
    }
    orderNotes.reverse();

    return {
      from: dates.length ? dates[0] : from,
      to: today,
      span,
      dates,
      daysWithList,
      daysWithEntries,
      entries,
      untagged,
      streak: streak(state, today),
      areas: areaRows,
      titles: titleRows,
      gaps,
      orderNotes,
    };
  }

  return {
    SCHEMA_VERSION,
    dateKey,
    shiftDateKey,
    dayKeyNow,
    dayStartHour,
    setDayStartHour,
    DEFAULT_DAY_START,
    createDefaultState,
    normalize,
    addArea,
    renameArea,
    removeArea,
    areaName,
    addTemplateItem,
    updateTemplateItem,
    moveTemplateItem,
    removeTemplateItem,
    planFor,
    hasPlan,
    lastPlannedDate,
    setPlan,
    seedPlanFromTemplate,
    seedPlanFromDate,
    clearPlan,
    addPlanItem,
    insertPlanItem,
    updatePlanItem,
    movePlanItem,
    removePlanItem,
    promoteToTemplate,
    addStep,
    updateStep,
    removeStep,
    addLog,
    moveLog,
    removeLog,
    logsForDate,
    logsForItem,
    offListLogs,
    plansAvailableFrom,
    addPlansFrom,
    plansDifferingFrom,
    replacePlanFrom,
    copyPlanFrom,
    addStanding,
    updateStanding,
    moveStanding,
    removeStanding,
    isHorizonKey,
    weekStart,
    weekKey,
    monthKey,
    yearKey,
    LONG_KEY,
    syncFromSeed,
    previousHorizonKey,
    carryableInto,
    carryOverInto,
    servedOnDay,
    horizonSpan,
    horizonKeysFrom,
    horizonsCovering,
    horizonFor,
    addHorizonItem,
    updateHorizonItem,
    moveHorizonItem,
    removeHorizonItem,
    addHorizonItemToDay,
    horizonsAvailableFrom,
    horizonsDifferingFrom,
    takeHorizonsFrom,
    orderNotesFor,
    addOrderNote,
    updateOrderNote,
    removeOrderNote,
    describeSkippedAbove,
    saveReflection,
    daySummary,
    untouchedItems,
    inversions,
    history,
    streak,
    heightOf,
    trends,
  };
});
