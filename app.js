/* UI for the priorities tracker. Depends on window.PriorityStore (store.js). */
(function () {
  'use strict';

  const S = window.PriorityStore;
  const STORAGE_KEY = 'priorities-tracker-v1';
  const UI_KEY = 'priorities-tracker-ui';
  const TABS = ['today', 'focus', 'ahead', 'tonight', 'trends', 'history', 'lists'];
  const TREND_RANGES = [
    { days: 7, label: '7 days' },
    { days: 30, label: '30 days' },
    { days: 3650, label: 'All' },
  ];

  // ---- Persistence -------------------------------------------------------

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = S.normalize(JSON.parse(raw));
        if (parsed) return parsed;
      }
    } catch (e) {
      /* storage unavailable or corrupt: fall through */
    }
    return seedState() || S.createDefaultState();
  }

  function seedState() {
    try {
      return window.PRIORITY_SEED ? S.normalize(window.PRIORITY_SEED) : null;
    } catch (e) {
      return null;
    }
  }

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      toast('Could not save. Storage is blocked in this browser.');
    }
  }

  function loadUi() {
    try {
      const raw = localStorage.getItem(UI_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {
      /* ignore */
    }
    return {};
  }

  function persistUi() {
    try {
      localStorage.setItem(UI_KEY, JSON.stringify({ tab: ui.tab, trendDays: ui.trendDays, horizon: ui.horizon, carryDismissed: ui.carryDismissed }));
    } catch (e) {
      /* ignore */
    }
  }

  // ---- State -------------------------------------------------------------

  let state = loadState();

  // Take in any list prepared for today or later that has not been taken in
  // yet, so a list asked for shows up without hunting for an Update button.
  const synced = S.syncFromSeed(state, seedState(), S.dayKeyNow(S.dayStartHour(state)));
  const syncedToday = synced.changed.includes(S.dayKeyNow(S.dayStartHour(state)));
  state = synced.state;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (e) {
    /* storage unavailable: the app still runs from memory */
  }
  const ui = Object.assign({ tab: 'today', trendDays: 30 }, loadUi());
  if (!TABS.includes(ui.tab)) ui.tab = 'today';
  if (!TREND_RANGES.some((r) => r.days === ui.trendDays)) ui.trendDays = 30;
  ui.date = S.dayKeyNow(S.dayStartHour(state));
  ui.adding = null; // priority id (or 'off') whose entry field is open

  function commit(next) {
    if (next === state) return;
    state = next;
    persist();
    render();
  }

  // ---- Helpers -----------------------------------------------------------

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
        else if (k === 'hidden') el.hidden = Boolean(v);
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return el;
  }

  const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
    'August', 'September', 'October', 'November', 'December'];

  function fmtDate(key) {
    const [y, m, d] = key.split('-').map(Number);
    return WEEKDAYS[new Date(y, m - 1, d).getDay()] + ', ' + MONTHS[m - 1] + ' ' + d;
  }

  function fmtShort(key) {
    const [y, m, d] = key.split('-').map(Number);
    return MONTHS[m - 1].slice(0, 3) + ' ' + d;
  }

  // The current day as the user lives it: before the day-start hour, the
  // previous date is still "today", so a list set at 1am lands correctly.
  function today() {
    return S.dayKeyNow(S.dayStartHour(state));
  }

  function relativeName(key) {
    if (key === today()) return 'today';
    if (key === S.shiftDateKey(today(), 1)) return 'tomorrow';
    if (key === S.shiftDateKey(today(), -1)) return 'yesterday';
    return fmtShort(key);
  }

  let toastTimer = null;
  function toast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }

  // ---- Render root -------------------------------------------------------

  const root = document.getElementById('view');

  function render() {
    renderDatebar();
    for (const btn of document.querySelectorAll('.tabs button')) {
      btn.setAttribute('aria-selected', btn.dataset.tab === ui.tab ? 'true' : 'false');
    }
    root.replaceChildren();
    if (ui.tab === 'today') root.appendChild(renderToday());
    else if (ui.tab === 'focus') root.appendChild(renderFocus());
    else if (ui.tab === 'ahead') root.appendChild(renderAhead());
    else if (ui.tab === 'tonight') root.appendChild(renderTonight());
    else if (ui.tab === 'trends') root.appendChild(renderTrends());
    else if (ui.tab === 'history') root.appendChild(renderHistory());
    else root.appendChild(renderLists());

    if (ui.adding) {
      const field = document.getElementById('add-' + ui.adding);
      if (field) field.focus();
    }
  }

  function renderDatebar() {
    const bar = document.getElementById('datebar');
    const parts = [
      h('button', { type: 'button', 'aria-label': 'Previous day', onclick: () => setDate(S.shiftDateKey(ui.date, -1)) }, '‹'),
      h('span', { text: fmtDate(ui.date) }),
      h('button', { type: 'button', 'aria-label': 'Next day', onclick: () => setDate(S.shiftDateKey(ui.date, 1)) }, '›'),
    ];
    if (ui.date !== today()) {
      parts.push(h('button', { type: 'button', class: 'today-link', onclick: () => setDate(today()) }, 'today'));
    }
    bar.replaceChildren(...parts);
  }

  function setDate(key) {
    ui.date = key;
    ui.adding = null;
    render();
  }

  document.querySelector('.tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-tab]');
    if (!btn) return;
    ui.tab = btn.dataset.tab;
    ui.adding = null;
    persistUi();
    render();
  });

  // ---- Today --------------------------------------------------------------

  function renderToday() {
    const date = ui.date;
    const summary = S.daySummary(state, date);

    if (!summary.planned && !summary.logCount) return renderNoList(date);

    const parts = [];

    for (const n of state.standing) {
      parts.push(h('div', { class: 'standing' },
        h('span', { class: 'standing-title', text: n.title }),
        n.body ? h('span', { class: 'standing-body', text: n.body }) : null));
    }

    parts.push(h('p', { class: 'summary', text: summary.done + ' of ' + summary.planned + ' done' }));

    const inv = S.inversions(state, date);
    if (inv.length) {
      const first = inv[0];
      parts.push(h('p', { class: 'alert', text: 'Number ' + first.favored.position + ' got time before number ' + first.neglected.position + '.' }));
    }

    // A revised list for this day belongs here too, not only under Lists.
    const seed = seedState();
    if (seed && S.plansDifferingFrom(state, seed).includes(date)) {
      const revised = seed.plans[date];
      parts.push(h('div', { class: 'revision' },
        h('span', { text: 'A revised list is ready for this day: ' + revised.length + ' priorities.' }),
        h('button', { class: 'btn small', type: 'button', onclick: () => {
          if (!confirm('Update this day to the revised list of ' + revised.length + ' priorities? Everything you have written stays, and anything whose priority is gone moves to the bottom.')) return;
          commit(S.replacePlanFrom(state, seed, date));
          toast('List updated');
        } }, 'Update')));
    }

    const list = h('ol', { class: 'cats' });
    summary.items.forEach((entry) => {
      list.appendChild(renderPriority(entry, date));
    });
    parts.push(list);

    // Anything done that was never on the list.
    const off = summary.offList;
    parts.push(h('div', { class: 'offlist' },
      off.length
        ? h('ul', { class: 'entries' }, off.map((l) => h('li', {},
            h('span', { class: 'bullet off', 'aria-hidden': 'true' }),
            h('span', { class: 'text off', text: l.text || 'did it' }),
            summary.items.length ? bookOntoControl(l, summary.items) : null,
            h('button', { class: 'del', type: 'button', 'aria-label': 'Remove', onclick: () => commit(S.removeLog(state, l.id)) }, '×'))))
        : null,
      ui.adding === 'off'
        ? entryField('off', date, null)
        : h('button', { class: 'add', type: 'button', onclick: () => { ui.adding = 'off'; render(); } },
            off.length ? '+ add another off the list' : '+ something not on the list')));

    parts.push(renderHorizonsFor(date));
    parts.push(renderOrderNotes(date));

    return h('div', {}, parts);
  }

  // Put an off-list entry onto one of the day's priorities. Needed whenever a
  // list is revised and an entry's priority is gone.
  function bookOntoControl(log, items) {
    const sel = h('select', { class: 'bookonto', 'aria-label': 'Book onto a priority', id: 'onto-' + log.id });
    sel.appendChild(h('option', { value: '', text: 'book onto…' }));
    for (const e of items) {
      sel.appendChild(h('option', { value: e.item.id, text: e.position + '. ' + e.item.title }));
    }
    sel.addEventListener('change', () => {
      if (sel.value) commit(S.moveLog(state, log.id, sel.value));
    });
    return sel;
  }

  // The record of how the day actually ran, kept and editable.
  function renderOrderNotes(date) {
    const notes = S.orderNotesFor(state, date);
    const wrap = h('div', { class: 'ordernotes' },
      h('p', { class: 'ordernotes-label', text: 'How the order went' }));

    if (!notes.length) {
      wrap.appendChild(h('p', { class: 'lede', text: 'Nothing out of order recorded yet.' }));
    }

    for (const n of notes) {
      const field = h('input', { type: 'text', id: 'on-' + n.id, value: n.text, 'aria-label': 'Order note' });
      field.addEventListener('change', () => {
        if (!field.value.trim()) { field.value = n.text; return; }
        commit(S.updateOrderNote(state, date, n.id, field.value));
      });
      wrap.appendChild(h('div', { class: 'ordernote' },
        field,
        h('button', { class: 'btn icon danger', type: 'button', 'aria-label': 'Remove note', onclick: () => commit(S.removeOrderNote(state, date, n.id)) }, '×')));
    }

    if (ui.adding === 'note') {
      const input = h('input', { type: 'text', id: 'add-note', placeholder: 'Something you noticed about the order', 'aria-label': 'Add an order note', autocomplete: 'off' });
      const save = () => {
        const text = input.value.trim();
        if (!text) { ui.adding = null; render(); return; }
        commit(S.addOrderNote(state, date, text, { auto: false }));
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); save(); }
        if (e.key === 'Escape') { ui.adding = null; render(); }
      });
      wrap.appendChild(h('div', { class: 'addrow' }, input, h('button', { class: 'btn primary', type: 'button', onclick: save }, 'Save')));
    } else {
      wrap.appendChild(h('button', { class: 'add', type: 'button', onclick: () => { ui.adding = 'note'; render(); } }, '+ note something about the order'));
    }

    return wrap;
  }

  function renderSteps(it, date) {
    const steps = it.steps || [];
    const wrap = h('div', { class: 'steps-wrap' });
    if (steps.length) {
      const doneCount = steps.filter((st) => st.done).length;
      wrap.appendChild(h('p', { class: 'steps-count', text: doneCount + ' of ' + steps.length + ' steps' }));
      wrap.appendChild(h('ul', { class: 'steps' }, steps.map((st) => h('li', { class: st.done ? 'done' : '' },
        h('button', {
          class: 'tick small', type: 'button', 'aria-pressed': st.done ? 'true' : 'false',
          'aria-label': (st.done ? 'Mark not done: ' : 'Mark done: ') + st.title,
          onclick: () => commit(S.updateStep(state, date, it.id, st.id, { done: !st.done })),
        }, st.done ? '✓' : ''),
        h('div', { class: 'step-text' },
          h('span', { class: 'step-title', text: st.title }),
          st.note ? h('span', { class: 'step-note', text: st.note }) : null),
        h('button', { class: 'del', type: 'button', 'aria-label': 'Remove step ' + st.title, onclick: () => commit(S.removeStep(state, date, it.id, st.id)) }, '×')))));
    }
    if (ui.adding === 'step-' + it.id) {
      const input = h('input', { type: 'text', id: 'add-step-' + it.id, placeholder: 'A step under ' + it.title, 'aria-label': 'Add a step', autocomplete: 'off' });
      const save = () => {
        const text = input.value.trim();
        if (!text) { ui.adding = null; render(); return; }
        commit(S.addStep(state, date, it.id, text, ''));
        const again = document.getElementById('add-step-' + it.id);
        if (again) again.focus();
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); save(); }
        if (e.key === 'Escape') { ui.adding = null; render(); }
      });
      wrap.appendChild(h('div', { class: 'addrow' }, input, h('button', { class: 'btn primary', type: 'button', onclick: save }, 'Add')));
    }
    return wrap;
  }

  function renderPriority(entry, date) {
    const it = entry.item;
    const body = h('div', { class: 'cat-body' });

    body.appendChild(renderSteps(it, date));

    if (entry.logs.length) {
      body.appendChild(h('ul', { class: 'entries' }, entry.logs.map((l) => h('li', {},
        h('span', { class: 'bullet', 'aria-hidden': 'true' }),
        h('span', { class: 'text', text: l.text || 'did it' }),
        h('button', { class: 'del', type: 'button', 'aria-label': 'Remove', onclick: () => commit(S.removeLog(state, l.id)) }, '×')))));
    }

    if (ui.adding === it.id) {
      body.appendChild(entryField(it.id, date, it.id));
    } else {
      body.appendChild(h('div', { class: 'add-links' },
        h('button', {
          class: 'add', type: 'button',
          onclick: () => { ui.adding = it.id; render(); },
        }, entry.done ? '+ add another' : '+ I did this'),
        ui.adding === 'step-' + it.id ? null : h('button', {
          class: 'add quiet', type: 'button',
          onclick: () => { ui.adding = 'step-' + it.id; render(); },
        }, '+ step')));
    }

    return h('li', { class: 'cat ' + (entry.done ? 'done' : '') },
      h('div', { class: 'cat-head' },
        h('span', { class: 'num', text: String(entry.position) }),
        h('div', { class: 'title-wrap' },
          h('h2', { text: it.title }),
          it.note ? h('p', { class: 'prio-note', text: it.note }) : null,
          it.areaId ? h('span', { class: 'area', text: S.areaName(state, it.areaId) }) : null),
        h('span', { class: 'mark', 'aria-hidden': 'true', text: entry.done ? '✓' : '' })),
      body);
  }

  function entryField(key, date, itemId) {
    const input = h('input', {
      type: 'text', id: 'add-' + key, placeholder: 'What did you do?',
      'aria-label': 'What did you do', autocomplete: 'off',
    });
    const save = () => {
      const text = input.value.trim();
      if (!text) { ui.adding = null; render(); return; }
      let next = S.addLog(state, date, itemId, text);
      // Write down the order as it actually went. A live warning vanishes the
      // moment the skipped priority gets an entry, so it has to be recorded.
      if (itemId) {
        const observed = S.describeSkippedAbove(next, date, itemId);
        if (observed) next = S.addOrderNote(next, date, observed, { auto: true });
      }
      commit(next);
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); save(); }
      if (e.key === 'Escape') { ui.adding = null; render(); }
    });
    return h('div', { class: 'addrow' }, input, h('button', { class: 'btn primary', type: 'button', onclick: save }, 'Save'));
  }

  function renderNoList(date) {
    const source = S.lastPlannedDate(state, date, 30);
    const seed = seedState();
    // A list prepared for this very day belongs here, where you are standing,
    // not buried in a settings tab.
    const prepared = seed && S.plansAvailableFrom(state, seed).includes(date) ? seed.plans[date] : null;

    const wrap = h('div', { class: 'section' },
      h('h2', { text: 'No list for ' + relativeName(date) }));

    if (prepared) {
      wrap.appendChild(h('p', { class: 'lede', text: 'A list of ' + prepared.length + ' priorities is ready for this day.' }));
      wrap.appendChild(h('ul', { class: 'preview' }, prepared.slice(0, 3).map((it, i) =>
        h('li', { text: (i + 1) + '. ' + it.title }))));
      if (prepared.length > 3) {
        wrap.appendChild(h('p', { class: 'lede', text: 'and ' + (prepared.length - 3) + ' more.' }));
      }
    } else {
      wrap.appendChild(h('p', { class: 'lede', text: 'You set each day’s priorities the night before. Build one now if you want.' }));

      // A list prepared for a different day is easy to miss from here, and a
      // list filed one day off looks exactly like no list at all. Say so.
      const elsewhere = seed ? S.plansAvailableFrom(state, seed).filter((d) => d !== date) : [];
      for (const other of elsewhere) {
        const n = seed.plans[other].length;
        wrap.appendChild(h('div', { class: 'revision' },
          h('span', { text: 'A list of ' + n + ' priorities is ready for ' + relativeName(other) + '.' }),
          h('button', { class: 'btn small', type: 'button', onclick: () => setDate(other) }, 'Open ' + fmtShort(other)),
          h('button', { class: 'btn small', type: 'button', onclick: () => {
            if (!confirm('Use that list for ' + relativeName(date) + ' instead? It stays on ' + fmtShort(other) + ' too.')) return;
            commit(S.copyPlanFrom(state, seed, other, date));
            toast('List used for ' + relativeName(date));
          } }, 'Use it here')));
      }
    }

    wrap.appendChild(h('div', { class: 'actions', style: 'margin-top:14px' },
      prepared
        ? h('button', { class: 'btn primary', type: 'button', onclick: () => {
            commit(S.addPlansFrom(state, seed, [date]));
            toast('List added');
          } }, 'Use this list')
        : null,
      state.template.length
        ? h('button', { class: 'btn ' + (prepared ? '' : 'primary'), type: 'button', onclick: () => commit(S.seedPlanFromTemplate(state, date)) }, 'Use my usual list')
        : null,
      source
        ? h('button', { class: 'btn', type: 'button', onclick: () => commit(S.seedPlanFromDate(state, date, source)) }, 'Copy ' + fmtShort(source))
        : null,
      h('button', { class: 'btn', type: 'button', onclick: () => { ui.tab = 'tonight'; ui.date = S.shiftDateKey(date, -1); persistUi(); render(); } }, 'Set it now')));

    return h('div', {}, wrap, renderHorizonsFor(date));
  }

  // ---- Longer horizons ----------------------------------------------------

  function daysLeft(from, to) {
    const [y1, m1, d1] = from.split('-').map(Number);
    const [y2, m2, d2] = to.split('-').map(Number);
    return Math.round((new Date(y2, m2 - 1, d2) - new Date(y1, m1 - 1, d1)) / 86400000) + 1;
  }

  // What a stretch is called, seen from a given day.
  function horizonName(key, from) {
    const span = S.horizonSpan(key);
    if (span.kind === 'long') return 'Long term';
    if (span.kind === 'week') {
      const here = S.weekKey(from);
      if (key === here) return 'This week';
      if (key === S.weekKey(S.shiftDateKey(S.weekStart(from), 7))) return 'Next week';
      return 'Week of ' + fmtShort(span.from);
    }
    if (span.kind === 'month') return MONTHS[Number(span.from.slice(5, 7)) - 1];
    return span.from.slice(0, 4);
  }

  // A short line saying how much of the stretch is left from a given day.
  function horizonReach(key, from) {
    const span = S.horizonSpan(key);
    if (span.kind === 'long') return 'No end date';
    if (from > span.to) return 'Over';
    const start = from < span.from ? span.from : from;
    const n = daysLeft(start, span.to);
    if (span.kind === 'week') {
      return (from < span.from ? fmtShort(span.from) + ' to ' : 'Through ') + fmtDate(span.to).replace(/,.*$/, '') + ', ' + fmtShort(span.to);
    }
    return n + (n === 1 ? ' day left' : ' days left') + (from < span.from ? ', from ' + fmtShort(span.from) : '');
  }

  function openAhead(key) {
    ui.tab = 'ahead';
    ui.horizon = key;
    ui.adding = null;
    persistUi();
    render();
  }

  // Offer prepared week, month and year lists that are new or have changed.
  function horizonRevisionBar() {
    const seed = seedState();
    if (!seed) return null;
    const fresh = S.horizonsAvailableFrom(state, seed);
    const changed = S.horizonsDifferingFrom(state, seed);
    const keys = fresh.concat(changed).filter((k) => S.horizonSpan(k).to >= today());
    if (!keys.length) return null;
    const names = keys.map((k) => horizonName(k, today()));
    return h('div', { class: 'revision' },
      h('span', { text: (changed.length ? 'Updated' : 'Prepared') + ' priorities are ready for ' + names.join(', ') + '.' }),
      h('button', { class: 'btn small', type: 'button', onclick: () => {
        if (changed.length && !confirm('Update ' + names.join(', ') + '? Anything you ticked done stays ticked.')) return;
        commit(S.takeHorizonsFrom(state, seed, keys));
        toast('Updated');
      } }, changed.length ? 'Update' : 'Add'));
  }

  // The week, month and year a day sits in, under that day's own list.
  function renderHorizonsFor(date) {
    const wrap = h('div', { class: 'horizons' });
    const bar = horizonRevisionBar();
    if (bar) wrap.appendChild(bar);

    const onDay = new Set(S.planFor(state, date).map((it) => it.title.trim().toLowerCase()));
    let shown = 0;

    // The long term sits under every day too, so each day's list is read
    // against where it is all heading.
    for (const key of S.horizonsCovering(date).concat(S.LONG_KEY)) {
      const items = S.horizonFor(state, key);
      const title = horizonName(key, date);
      const heading = h('div', { class: 'hz-head' },
        h('h3', { text: ['week', 'long'].includes(S.horizonSpan(key).kind) ? title : (date === today() ? 'Rest of ' : '') + title }),
        h('span', { class: 'hz-reach', text: horizonReach(key, date) }),
        h('button', { class: 'btn small', type: 'button', onclick: () => openAhead(key) }, items.length ? 'Edit' : 'Set'));

      if (!items.length) {
        wrap.appendChild(h('div', { class: 'hz empty' }, heading));
        continue;
      }
      shown += items.length;

      wrap.appendChild(h('div', { class: 'hz' }, heading,
        h('ul', { class: 'hz-list' }, items.map((it) => {
          const there = onDay.has(it.title.trim().toLowerCase());
          return h('li', { class: it.done ? 'done' : '' },
            h('button', {
              class: 'tick', type: 'button', 'aria-pressed': it.done ? 'true' : 'false',
              'aria-label': (it.done ? 'Mark not done: ' : 'Mark done: ') + it.title,
              onclick: () => commit(S.updateHorizonItem(state, key, it.id, { done: !it.done })),
            }, it.done ? '✓' : ''),
            h('div', { class: 'hz-text' },
              h('span', { class: 'hz-title', text: it.title }),
              it.note ? h('span', { class: 'hz-note', text: it.note }) : null),
            there
              ? h('span', { class: 'hz-on', text: 'on the list' })
              : h('button', { class: 'btn small', type: 'button', 'aria-label': 'Put ' + it.title + ' on ' + relativeName(date) + '’s list', onclick: () => {
                  commit(S.addHorizonItemToDay(state, key, it.id, date));
                  toast('Added to ' + relativeName(date));
                } }, '+ ' + relativeName(date)));
        }))));
    }

    if (!shown) {
      wrap.insertBefore(h('p', { class: 'lede', text: 'Nothing set for the longer stretches yet. Set what matters for the rest of the week, the month, or the year.' }), wrap.querySelector('.hz'));
    }
    return wrap;
  }

  function renderAhead() {
    const from = today();
    const keys = S.horizonKeysFrom(from);
    const all = keys.week.concat(keys.month, keys.year, keys.long);
    if (!all.includes(ui.horizon)) ui.horizon = keys.week[0];
    const key = ui.horizon;
    const span = S.horizonSpan(key);
    const items = S.horizonFor(state, key);

    const chip = (k) => h('button', {
      type: 'button',
      'aria-pressed': k === key ? 'true' : 'false',
      onclick: () => { ui.horizon = k; ui.adding = null; persistUi(); render(); },
    }, horizonName(k, from) + (S.horizonFor(state, k).length ? ' · ' + S.horizonFor(state, k).length : ''));

    const wrap = h('div', {});
    const bar = horizonRevisionBar();
    if (bar) wrap.appendChild(bar);

    wrap.appendChild(h('div', { class: 'hz-picker' },
      h('div', { class: 'hz-group' }, h('span', { class: 'hz-label', text: 'Week' }), h('div', { class: 'chips' }, keys.week.map(chip))),
      h('div', { class: 'hz-group' }, h('span', { class: 'hz-label', text: 'Month' }), h('div', { class: 'chips' }, keys.month.map(chip))),
      h('div', { class: 'hz-group' }, h('span', { class: 'hz-label', text: 'Year' }), h('div', { class: 'chips' }, keys.year.map(chip))),
      h('div', { class: 'hz-group' }, h('span', { class: 'hz-label', text: 'Beyond' }), h('div', { class: 'chips' }, keys.long.map(chip)))));

    const lede = span.kind === 'week'
      ? 'What matters for ' + (key === S.weekKey(from) ? 'the rest of this week' : 'that week') + ', Monday to Sunday. ' + horizonReach(key, from) + '.'
      : span.kind === 'month'
        ? 'What matters for ' + (key === S.monthKey(from) ? 'the rest of ' : 'all of ') + horizonName(key, from) + '. ' + horizonReach(key, from) + '.'
        : span.kind === 'year'
          ? (key === S.yearKey(from)
            ? 'What matters from now to the end of the year. ' + horizonReach(key, from) + '.'
            : 'What matters for all of ' + horizonName(key, from) + ', planned ahead. ' + horizonReach(key, from) + '.')
          : 'What runs past this year: the five and ten year goals. They show on Focus, not under each day.';

    const section = h('div', { class: 'section' },
      h('h2', { text: span.kind === 'year' && key === S.yearKey(from) ? 'Rest of ' + horizonName(key, from) : horizonName(key, from) }),
      h('p', { class: 'lede', text: span.kind === 'long' ? lede : lede + ' In order, and they show under each day they cover.' }));

    const list = h('ol', { class: 'plan-list' }, items.map((it, i) => {
      const title = h('input', { type: 'text', id: 'hz-' + it.id, value: it.title, 'aria-label': 'Priority ' + (i + 1) });
      title.addEventListener('change', () => commit(S.updateHorizonItem(state, key, it.id, { title: title.value })));
      const note = h('input', { type: 'text', class: 'note', id: 'hzn-' + it.id, value: it.note, placeholder: 'Note (optional)', 'aria-label': 'Note for ' + it.title });
      note.addEventListener('change', () => commit(S.updateHorizonItem(state, key, it.id, { note: note.value })));
      return h('li', { class: 'plan-item hz-item' + (it.done ? ' done' : '') },
        h('button', {
          class: 'tick', type: 'button', 'aria-pressed': it.done ? 'true' : 'false',
          'aria-label': (it.done ? 'Mark not done: ' : 'Mark done: ') + it.title,
          onclick: () => commit(S.updateHorizonItem(state, key, it.id, { done: !it.done })),
        }, it.done ? '✓' : String(i + 1)),
        h('div', { class: 'fields' }, title, note),
        h('div', { class: 'ctl' },
          h('button', { class: 'btn icon', type: 'button', 'aria-label': 'Move up', disabled: i === 0, onclick: () => commit(S.moveHorizonItem(state, key, it.id, -1)) }, '↑'),
          h('button', { class: 'btn icon', type: 'button', 'aria-label': 'Move down', disabled: i === items.length - 1, onclick: () => commit(S.moveHorizonItem(state, key, it.id, 1)) }, '↓'),
          h('button', { class: 'btn icon danger', type: 'button', 'aria-label': 'Remove', onclick: () => commit(S.removeHorizonItem(state, key, it.id)) }, '×')));
    }));
    section.appendChild(list);

    if (!items.length) {
      section.appendChild(h('p', { class: 'lede empty', text: 'Nothing here yet.' }));
    }

    const add = h('input', { type: 'text', id: 'hzadd', placeholder: 'Add a priority', 'aria-label': 'Add a priority' });
    const addNote = h('input', { type: 'text', id: 'hzaddnote', placeholder: 'Note (optional)', 'aria-label': 'Note' });
    const submit = () => {
      if (!add.value.trim()) return;
      commit(S.addHorizonItem(state, key, add.value, addNote.value, null));
      const again = document.getElementById('hzadd');
      if (again) again.focus();
    };
    add.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
    addNote.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
    section.appendChild(h('div', { class: 'addrow', style: 'margin-top:12px' }, add, addNote, h('button', { class: 'btn', type: 'button', onclick: submit }, 'Add')));

    wrap.appendChild(section);
    return wrap;
  }

  // ---- Focus --------------------------------------------------------------
  //
  // The month, the rest of the year and the long term on one screen, to read
  // rather than edit: what to keep in front of you beyond today.

  function renderFocus() {
    const from = today();
    const keys = S.horizonKeysFrom(from);
    const thisMonth = keys.month[0];
    const nextMonth = keys.month[1];
    const shown = [thisMonth];
    // Near the end of a month, next month is close enough to keep in view.
    if (daysLeft(from, S.horizonSpan(thisMonth).to) <= 7 && S.horizonFor(state, nextMonth).length) shown.push(nextMonth);
    shown.push(keys.year[0]);
    // Next year is worth keeping in view once it has anything set for it.
    if (keys.year[1] && S.horizonFor(state, keys.year[1]).length) shown.push(keys.year[1]);
    shown.push(keys.long[0]);
    const peers = shown.flatMap((k) => S.horizonFor(state, k).filter((it) => !it.done));

    const wrap = h('div', {});
    const bar = horizonRevisionBar();
    if (bar) wrap.appendChild(bar);

    wrap.appendChild(h('div', { class: 'section' },
      h('h2', { text: 'Focus' }),
      h('p', { class: 'lede', text: 'What to keep in front of you beyond today: this month, the rest of the year, and the long term.' })));

    // How well today's list lines up with the month and the year.
    const open = [keys.month[0], keys.year[0]].flatMap((k) => S.horizonFor(state, k).filter((it) => !it.done));
    if (open.length && S.hasPlan(state, from)) {
      const missing = open.filter((it) => !S.servedOnDay(state, it, from, peers));
      const names = [...new Set(missing.map((it) => it.title))];
      wrap.appendChild(h('p', { class: names.length ? 'alert' : 'summary', text: names.length
        ? 'Not on today’s list: ' + names.join(', ') + '.'
        : 'Today’s list covers every open priority for the month and the year.' }));
    }

    for (const key of shown) {
      const span = S.horizonSpan(key);
      const items = S.horizonFor(state, key);
      const name = horizonName(key, from);
      const title = span.kind === 'year' ? (key === keys.year[0] ? 'Rest of ' + name : 'Next year · ' + name)
        : span.kind === 'month' && key === thisMonth ? 'This month · ' + name
          : span.kind === 'month' ? 'Next month · ' + name
            : name;
      const left = items.filter((it) => !it.done).length;
      const reach = horizonReach(key, from) + (items.length && left < items.length ? ' · ' + (items.length - left) + ' of ' + items.length + ' done' : '');

      const card = h('div', { class: 'focus-card' + (items.length ? '' : ' empty') },
        h('div', { class: 'hz-head' },
          h('h3', { text: title }),
          h('span', { class: 'hz-reach', text: reach }),
          h('button', { class: 'btn small', type: 'button', onclick: () => openAhead(key) }, items.length ? 'Edit' : 'Set')));

      const carry = S.carryableInto(state, key);
      const prevKey = S.previousHorizonKey(key);
      const dismissed = (ui.carryDismissed || []).includes(key);
      if (carry.length && !dismissed) {
        const prevName = span.kind === 'year' ? prevKey.slice(5) : horizonName(prevKey, from);
        card.appendChild(h('div', { class: 'revision carry' },
          h('span', { text: carry.length + (carry.length === 1 ? ' priority' : ' priorities') + ' from ' + prevName + ' not ticked done: ' + carry.map((it) => it.title).join(', ') + '.' }),
          h('div', { class: 'actions' },
            h('button', { class: 'btn small primary', type: 'button', onclick: () => { commit(S.carryOverInto(state, key)); toast('Carried over'); } }, 'Carry over'),
            h('button', { class: 'btn small', type: 'button', onclick: () => {
              ui.carryDismissed = (ui.carryDismissed || []).concat(key).slice(-12);
              persistUi();
              render();
            } }, 'Leave them'))));
      }

      if (!items.length) {
        card.appendChild(h('p', { class: 'lede', text: 'Nothing set yet.' }));
      } else {
        card.appendChild(h('ol', { class: 'hz-list focus-list' }, items.map((it, i) => h('li', { class: it.done ? 'done' : '' },
          h('button', {
            class: 'tick', type: 'button', 'aria-pressed': it.done ? 'true' : 'false',
            'aria-label': (it.done ? 'Mark not done: ' : 'Mark done: ') + it.title,
            onclick: () => commit(S.updateHorizonItem(state, key, it.id, { done: !it.done })),
          }, it.done ? '✓' : String(i + 1)),
          h('div', { class: 'hz-text' },
            h('span', { class: 'hz-title', text: it.title }),
            it.note ? h('span', { class: 'hz-note', text: it.note }) : null),
          it.done ? null
            : S.servedOnDay(state, it, from, peers)
              ? h('span', { class: 'hz-on', text: 'on today' })
              : h('button', { class: 'btn small', type: 'button', 'aria-label': 'Put ' + it.title + ' on today’s list', onclick: () => {
                  commit(S.addHorizonItemToDay(state, key, it.id, from));
                  toast('Added to today');
                } }, '+ Today')))));
      }
      wrap.appendChild(card);
    }
    return wrap;
  }

  // ---- Tonight ------------------------------------------------------------

  function renderTonight() {
    const date = ui.date;
    return h('div', {}, renderPlanner(S.shiftDateKey(date, 1), date), renderCheckin(date));
  }

  function renderPlanner(target, from) {
    const items = S.planFor(state, target);

    const wrap = h('div', { class: 'section' },
      h('h2', { text: 'Priorities for ' + relativeName(target) }),
      h('p', { class: 'lede', text: 'In order. Number one is what wins the day.' }));

    const seedActions = [];
    if (S.planFor(state, from).length) {
      seedActions.push(h('button', { class: 'btn small', type: 'button', onclick: () => {
        if (!items.length || confirm('Replace the list for ' + relativeName(target) + '?')) {
          commit(S.seedPlanFromDate(state, target, from));
          toast('Copied ' + relativeName(from));
        }
      } }, 'Copy ' + relativeName(from)));
    }
    if (state.template.length) {
      seedActions.push(h('button', { class: 'btn small', type: 'button', onclick: () => {
        if (!items.length || confirm('Replace the list for ' + relativeName(target) + '?')) {
          commit(S.seedPlanFromTemplate(state, target));
          toast('Loaded your usual list');
        }
      } }, 'Use usual list'));
    }
    if (seedActions.length) wrap.appendChild(h('div', { class: 'actions', style: 'margin-top:12px' }, seedActions));

    const list = h('ol', { class: 'plan-list' }, items.map((it, i) => {
      const title = h('input', { type: 'text', id: 'plan-' + it.id, value: it.title, 'aria-label': 'Priority ' + (i + 1) });
      title.addEventListener('change', () => commit(S.updatePlanItem(state, target, it.id, { title: title.value })));
      return h('li', { class: 'plan-item' },
        h('span', { class: 'num', text: String(i + 1) }),
        title,
        h('div', { class: 'ctl' },
          h('button', { class: 'btn icon', type: 'button', 'aria-label': 'Move up', disabled: i === 0, onclick: () => commit(S.movePlanItem(state, target, it.id, -1)) }, '↑'),
          h('button', { class: 'btn icon', type: 'button', 'aria-label': 'Move down', disabled: i === items.length - 1, onclick: () => commit(S.movePlanItem(state, target, it.id, 1)) }, '↓'),
          h('button', { class: 'btn icon danger', type: 'button', 'aria-label': 'Remove', onclick: () => commit(S.removePlanItem(state, target, it.id)) }, '×')));
    }));
    wrap.appendChild(list);

    const add = h('input', { type: 'text', id: 'planadd', placeholder: 'Add a priority', 'aria-label': 'Add a priority' });
    const submit = () => {
      if (!add.value.trim()) return;
      commit(S.addPlanItem(state, target, add.value, '', null));
      const again = document.getElementById('planadd');
      if (again) again.focus();
    };
    add.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
    wrap.appendChild(h('div', { class: 'addrow', style: 'margin-top:12px' }, add, h('button', { class: 'btn', type: 'button', onclick: submit }, 'Add')));

    return wrap;
  }

  function renderCheckin(date) {
    const summary = S.daySummary(state, date);
    if (!summary.planned && !summary.logCount) return h('div', {});

    const existing = summary.reflection;
    const draft = {
      scores: existing ? { ...existing.scores } : {},
      crowdedOut: existing ? existing.crowdedOut : '',
      note: existing ? existing.note : '',
    };

    const recap = h('div', { class: 'recap' }, summary.items.map((e) => h('div', { class: 'recap-row' },
      h('span', { class: 'name', text: e.position + '. ' + e.item.title }),
      h('span', { class: 'items-text ' + (e.logs.length ? '' : 'none'), text: e.logs.length ? e.logs.map((l) => l.text || 'did it').join(' · ') : 'nothing' }))));

    const scoreGrid = h('div', { class: 'score-grid' }, summary.items.map((e) => {
      const segs = h('div', { class: 'segs', role: 'group', 'aria-label': 'Score for ' + e.item.title });
      for (let v = 1; v <= 5; v++) {
        segs.appendChild(h('button', {
          type: 'button',
          'aria-pressed': draft.scores[e.item.id] === v ? 'true' : 'false',
          onclick: () => {
            draft.scores[e.item.id] = draft.scores[e.item.id] === v ? 0 : v;
            for (const b of segs.children) b.setAttribute('aria-pressed', b.textContent === String(draft.scores[e.item.id]) ? 'true' : 'false');
          },
        }, String(v)));
      }
      return h('div', { class: 'score-row' }, h('span', { class: 'name', text: e.item.title }), segs);
    }));

    const crowded = h('textarea', { id: 'crowded', rows: '2' });
    crowded.value = draft.crowdedOut;
    const note = h('textarea', { id: 'note', rows: '3' });
    note.value = draft.note;

    const save = () => {
      commit(S.saveReflection(state, date, { scores: draft.scores, crowdedOut: crowded.value, note: note.value }));
      toast('Saved');
    };

    return h('div', { class: 'section' },
      h('h2', { text: 'How ' + relativeName(date) + ' went' }),
      recap,
      summary.planned ? h('p', { class: 'lede', style: 'margin-top:18px', text: 'Score each one from 1 to 5. Tap again to clear.' }) : null,
      summary.planned ? scoreGrid : null,
      h('div', { class: 'field' },
        h('label', { for: 'crowded', text: 'Did anything lower crowd out something higher?' }),
        crowded),
      h('div', { class: 'field' },
        h('label', { for: 'note', text: 'Notes' }),
        note),
      h('div', { class: 'actions', style: 'margin-top:16px' },
        h('button', { class: 'btn primary', type: 'button', onclick: save }, 'Save'),
        existing ? h('span', { class: 'saved-note', text: 'saved' }) : null));
  }

  // ---- History ------------------------------------------------------------

  function renderHistory() {
    const days = S.history(state, today(), 60);
    if (!days.length) {
      return h('div', {}, h('p', { class: 'lede', style: 'margin-top:18px', text: 'Nothing recorded yet.' }));
    }

    const list = h('ul', { class: 'history' }, days.map((d) => {
      const dots = h('span', { class: 'dots' }, d.items.map((e) =>
        h('i', { class: 'dot ' + (e.done ? 'on' : ''), title: e.position + '. ' + e.item.title })));
      const rows = d.items.map((e) => h('div', { class: 'recap-row' },
        h('span', { class: 'name', text: e.position + '. ' + e.item.title + (e.score ? ' · ' + e.score + '/5' : '') }),
        h('span', { class: 'items-text ' + (e.logs.length ? '' : 'none'), text: e.logs.length ? e.logs.map((l) => l.text || 'did it').join(' · ') : 'nothing' })));
      if (d.offList.length) {
        rows.push(h('div', { class: 'recap-row' },
          h('span', { class: 'name', text: 'Off the list' }),
          h('span', { class: 'items-text', text: d.offList.map((l) => l.text || 'did it').join(' · ') })));
      }
      const r = d.reflection;
      return h('li', {},
        h('details', { class: 'day' },
          h('summary', {},
            h('span', { class: 'date', text: fmtShort(d.date) }),
            dots,
            h('span', { class: 'meta', text: d.done + '/' + d.planned })),
          h('div', { class: 'day-body' },
            rows,
            S.orderNotesFor(state, d.date).length
              ? h('div', {}, h('div', { class: 'q', text: 'How the order went' }),
                  h('ul', { class: 'plainlist' }, S.orderNotesFor(state, d.date).map((n) => h('li', { text: n.text }))))
              : null,
            r && r.crowdedOut ? h('div', {}, h('div', { class: 'q', text: 'Crowded out' }), r.crowdedOut) : null,
            r && r.note ? h('div', {}, h('div', { class: 'q', text: 'Notes' }), r.note) : null,
            h('div', { class: 'actions' },
              h('button', { class: 'btn small', type: 'button', onclick: () => { ui.date = d.date; ui.tab = 'today'; persistUi(); render(); } }, 'Open')))));
    }));

    return h('div', {}, list);
  }

  // ---- Trends -------------------------------------------------------------

  // One bar row: a thin mark anchored at the left, with its number spelled out
  // beside it so the length is never the only way to read the value.
  function barRow(name, fraction, label, sub, hint) {
    const pct = Math.max(0, Math.min(1, fraction)) * 100;
    return h('div', { class: 'trow', title: hint || null },
      h('div', { class: 'tname', text: name }),
      h('div', { class: 'tvalue', text: label }),
      // Nothing draws nothing: a zero gets an empty track, never a stub that
      // would read as a little bit of something.
      h('div', { class: 'ttrack' },
        pct > 0 ? h('i', { class: 'tbar', style: 'width:' + pct.toFixed(1) + '%' }) : null),
      sub ? h('div', { class: 'tsub', text: sub }) : null);
  }

  function statTile(figure, caption) {
    return h('div', { class: 'tile' },
      h('div', { class: 'figure', text: String(figure) }),
      h('div', { class: 'caption', text: caption }));
  }

  function placeOf(row) {
    const p = row.avgPosition;
    return 'usually #' + (Math.abs(p - Math.round(p)) < 0.05 ? Math.round(p) : p.toFixed(1));
  }

  function dayCount(n) {
    return n + (n === 1 ? ' day' : ' days');
  }

  function renderTrends() {
    const t = S.trends(state, today(), ui.trendDays);
    const wrap = h('div', {});

    wrap.appendChild(h('div', { class: 'ranges' }, TREND_RANGES.map((r) =>
      h('button', {
        type: 'button',
        'aria-pressed': r.days === ui.trendDays ? 'true' : 'false',
        onclick: () => { ui.trendDays = r.days; persistUi(); render(); },
      }, r.label))));

    if (!t.dates.length) {
      wrap.appendChild(h('p', { class: 'lede', style: 'margin-top:18px',
        text: 'Nothing to read back yet. Set a list for a day and book what you did, and the picture builds from there.' }));
      return wrap;
    }

    wrap.appendChild(h('p', { class: 'range',
      text: fmtShort(t.from) + ' – ' + fmtShort(t.to) }));

    wrap.appendChild(h('div', { class: 'tiles' },
      statTile(t.daysWithList, t.daysWithList === 1 ? 'day with a list' : 'days with a list'),
      statTile(t.daysWithEntries, t.daysWithEntries === 1 ? 'day with entries' : 'days with entries'),
      statTile(t.entries, t.entries === 1 ? 'entry booked' : 'entries booked'),
      statTile(t.streak, 'day streak')));

    // What gets put high. The bar is the average place on the list measured as
    // a share of that list, so a day of three and a day of fourteen compare.
    if (t.areas.length) {
      wrap.appendChild(h('div', { class: 'section' },
        h('h2', { text: 'What you put first' }),
        h('p', { class: 'lede', text: 'How high each one sits, measured against the length of that day’s list so a day of three and a day of fourteen compare.' })));
      wrap.appendChild(h('div', { class: 'trends' }, t.areas.map((a) =>
        barRow(a.name, a.avgHeight, placeOf(a), 'on ' + dayCount(a.days),
          a.name + ': listed on ' + dayCount(a.days) + ', average place ' + a.avgPosition.toFixed(1)))));
    }

    // Where the attention actually went. Empty until entries exist, and said
    // plainly rather than drawn as a row of zeroes.
    wrap.appendChild(h('div', { class: 'section' },
      h('h2', { text: 'Where the time went' }),
      h('p', { class: 'lede', text: 'How often something was booked against each one, out of the days it was on the list.' })));

    if (!t.daysWithEntries) {
      wrap.appendChild(h('p', { class: 'lede empty',
        text: 'Nothing booked in this stretch, so there is nothing to weigh against the order yet. Tap “I did this” on a priority and this fills in.' }));
    } else {
      const worked = t.areas.slice().sort((x, y) =>
        (y.workedDays / y.days) - (x.workedDays / x.days) || y.entries - x.entries);
      wrap.appendChild(h('div', { class: 'trends' }, worked.map((a) =>
        barRow(a.name, a.days ? a.workedDays / a.days : 0,
          a.workedDays + ' of ' + a.days,
          a.entries ? a.entries + (a.entries === 1 ? ' entry' : ' entries') : 'nothing yet',
          a.name + ': worked on ' + dayCount(a.workedDays) + ' of the ' + dayCount(a.days) + ' it was listed'))));

      if (t.gaps.length) {
        wrap.appendChild(h('div', { class: 'gap' },
          h('div', { class: 'q', text: 'Held high, nothing recorded' }),
          h('p', { text: t.gaps.map((g) => g.name).join(', ') + ' — in the top half of the list most days, with nothing booked against ' + (t.gaps.length === 1 ? 'it' : 'them') + ' yet.' })));
      }
    }

    if (t.titles.length) {
      const repeat = t.titles.filter((x) => x.days > 1);
      if (repeat.length) {
        wrap.appendChild(h('div', { class: 'section' },
          h('h2', { text: 'What keeps coming back' }),
          h('p', { class: 'lede', text: 'The priorities you have written down more than once, by name.' })));
        wrap.appendChild(h('ul', { class: 'recur' }, repeat.slice(0, 14).map((x) =>
          h('li', {},
            h('span', { class: 'rname', text: x.name }),
            h('span', { class: 'rmeta', text: dayCount(x.days) + ' · ' + placeOf(x) })))));
      }
    }

    if (t.orderNotes.length) {
      wrap.appendChild(h('div', { class: 'section' },
        h('h2', { text: 'How the order went' }),
        h('p', { class: 'lede', text: 'The times something further down got worked while something above it had nothing.' })));
      wrap.appendChild(h('ul', { class: 'tnotes' }, t.orderNotes.slice(0, 10).map((n) =>
        h('li', {},
          h('span', { class: 'when', text: fmtShort(n.date) }),
          h('span', { text: n.text })))));
    }

    if (t.untagged) {
      wrap.appendChild(h('p', { class: 'lede empty',
        text: t.untagged + (t.untagged === 1 ? ' priority has' : ' priorities have') + ' no area tag, so ' + (t.untagged === 1 ? 'it is' : 'they are') + ' counted by name only. Tag them in Lists to fold them in.' }));
    }

    return wrap;
  }

  // ---- Lists --------------------------------------------------------------

  function renderLists() {
    const wrap = h('div', {});
    const seed = seedState();
    // Days prepared elsewhere that this browser has no list for. Adding them
    // cannot disturb a day you have already started.
    const available = seed ? S.plansAvailableFrom(state, seed) : [];
    // Days this browser already holds, where the prepared version has since
    // been revised.
    const revised = seed ? S.plansDifferingFrom(state, seed) : [];

    wrap.appendChild(h('div', { class: 'section' },
      h('h2', { text: 'Your usual list' }),
      h('p', { class: 'lede', text: 'The priorities that come back most days. Load it when setting a day, then change what that day needs.' })));

    const list = h('ol', { class: 'plan-list' }, state.template.map((it, i) => {
      const title = h('input', { type: 'text', id: 'ut-' + it.id, value: it.title, 'aria-label': 'Priority' });
      title.addEventListener('change', () => commit(S.updateTemplateItem(state, it.id, { title: title.value })));
      return h('li', { class: 'plan-item' },
        h('span', { class: 'num', text: String(i + 1) }),
        title,
        h('div', { class: 'ctl' },
          h('button', { class: 'btn icon', type: 'button', 'aria-label': 'Move up', disabled: i === 0, onclick: () => commit(S.moveTemplateItem(state, it.id, -1)) }, '↑'),
          h('button', { class: 'btn icon', type: 'button', 'aria-label': 'Move down', disabled: i === state.template.length - 1, onclick: () => commit(S.moveTemplateItem(state, it.id, 1)) }, '↓'),
          h('button', { class: 'btn icon danger', type: 'button', 'aria-label': 'Remove', onclick: () => commit(S.removeTemplateItem(state, it.id)) }, '×')));
    }));
    wrap.appendChild(list);

    const add = h('input', { type: 'text', id: 'usualadd', placeholder: 'Add to the usual list' });
    const submit = () => {
      if (!add.value.trim()) return;
      commit(S.addTemplateItem(state, add.value, '', null));
      const again = document.getElementById('usualadd');
      if (again) again.focus();
    };
    add.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
    wrap.appendChild(h('div', { class: 'addrow', style: 'margin-top:12px' }, add, h('button', { class: 'btn', type: 'button', onclick: submit }, 'Add')));

    const fileInput = h('input', { type: 'file', id: 'import-file', accept: 'application/json', hidden: true });
    fileInput.addEventListener('change', () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = S.normalize(JSON.parse(String(reader.result)));
          if (!parsed) throw new Error('bad');
          if (confirm('Replace everything in this browser with the imported file?')) {
            commit(parsed);
            toast('Imported');
          }
        } catch (e) {
          toast('That file is not a valid export.');
        }
        fileInput.value = '';
      };
      reader.readAsText(file);
    });

    wrap.appendChild(h('div', { class: 'section' },
      h('h2', { text: 'Always true' }),
      h('p', { class: 'lede', text: 'Commitments that hold every day. They show at the top of each day without taking a number or pushing a priority down.' })));

    for (const n of state.standing) {
      const title = h('input', { type: 'text', id: 'st-' + n.id, value: n.title, 'aria-label': 'Commitment' });
      title.addEventListener('change', () => commit(S.updateStanding(state, n.id, { title: title.value })));
      const body = h('input', { type: 'text', class: 'note', id: 'sb-' + n.id, value: n.body, placeholder: 'What it means for you', 'aria-label': 'What it means' });
      body.addEventListener('change', () => commit(S.updateStanding(state, n.id, { body: body.value })));
      wrap.appendChild(h('div', { class: 'standing-edit' },
        h('div', { class: 'fields' }, title, body),
        h('button', { class: 'btn icon danger', type: 'button', 'aria-label': 'Remove', onclick: () => commit(S.removeStanding(state, n.id)) }, '×')));
    }

    const stTitle = h('input', { type: 'text', id: 'standingadd', placeholder: 'Add a standing commitment' });
    const stBody = h('input', { type: 'text', id: 'standingaddbody', placeholder: 'What it means (optional)' });
    const addStanding = () => {
      if (!stTitle.value.trim()) return;
      commit(S.addStanding(state, stTitle.value, stBody.value));
    };
    stTitle.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addStanding(); } });
    stBody.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addStanding(); } });
    wrap.appendChild(h('div', { class: 'addrow', style: 'margin-top:12px' },
      stTitle, stBody, h('button', { class: 'btn', type: 'button', onclick: addStanding }, 'Add')));

    const hourInput = h('input', {
      type: 'number', id: 'daystart', min: '0', max: '12',
      value: String(S.dayStartHour(state)), 'aria-label': 'Hour the day rolls over',
    });
    hourInput.addEventListener('change', () => {
      const next = S.setDayStartHour(state, hourInput.value);
      if (next === state) { hourInput.value = String(S.dayStartHour(state)); toast('Pick an hour from 0 to 12.'); return; }
      commit(next);
      toast('The day now rolls over at ' + S.dayStartHour(next) + ':00');
    });
    hourInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); hourInput.blur(); } });

    wrap.appendChild(h('div', { class: 'section' },
      h('h2', { text: 'When the day ends' }),
      h('p', { class: 'lede', text: 'If you write things up after midnight, they should still count for the day you just lived. Anything recorded before this hour belongs to the day before.' }),
      h('div', { class: 'daystart' },
        h('label', { for: 'daystart', text: 'Roll over at' }),
        hourInput,
        h('span', { class: 'status', text: 'o\u2019clock. Set 0 to use midnight.' }))));

    wrap.appendChild(h('div', { class: 'section' },
      h('h2', { text: 'Your data' }),
      h('p', { class: 'lede', text: available.length
        ? 'Everything is stored in this browser only. There ' + (available.length === 1 ? 'is 1 prepared day' : 'are ' + available.length + ' prepared days') + ' to add: ' + available.map(fmtShort).join(', ') + '. Adding leaves every day you have already started untouched.'
        : 'Everything is stored in this browser only. Export now and then.' }),
      h('div', { class: 'data-tools' },
        h('button', { class: 'btn', type: 'button', onclick: exportJson }, 'Export'),
        h('button', { class: 'btn', type: 'button', onclick: () => fileInput.click() }, 'Import'),
        available.length
          ? h('button', { class: 'btn primary', type: 'button', onclick: () => {
              ui.date = available[available.length - 1];
              ui.tab = 'today';
              persistUi();
              commit(S.addPlansFrom(state, seed));
              toast(available.length === 1 ? 'Added 1 day' : 'Added ' + available.length + ' days');
            } }, available.length === 1 ? 'Add 1 prepared day' : 'Add ' + available.length + ' prepared days')
          : null,
        revised.length
          ? h('button', { class: 'btn', type: 'button', onclick: () => {
              if (!confirm('Update the list for ' + revised.map(fmtShort).join(', ') + '? Entries you have already written stay, and any whose priority is gone move to the bottom of the day.')) return;
              let next = state;
              for (const d of revised) next = S.replacePlanFrom(next, seed, d);
              ui.date = revised[revised.length - 1];
              ui.tab = 'today';
              persistUi();
              commit(next);
              toast('List updated');
            } }, revised.length === 1 ? 'Update ' + fmtShort(revised[0]) + '\u2019s list' : 'Update ' + revised.length + ' lists')
          : null,
        seed && seed.logs.length && !state.logs.length
          ? h('button', { class: 'btn', type: 'button', onclick: () => {
              if (confirm('Replace everything in this browser with the bundled data?')) {
                ui.tab = 'today';
                persistUi();
                commit(seed);
                toast('Loaded');
              }
            } }, 'Replace with starting data')
          : null,
        fileInput,
        h('span', { class: 'status', text: state.logs.length + ' entries stored.' }))));

    return wrap;
  }

  function exportJson() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: 'priorities-' + S.dateKey(new Date()) + '.json' });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  render();
  if (syncedToday) toast('Today’s list is updated');
})();
