// Film lookup. Data comes from OMDb, which serves IMDb ratings and vote counts.
// Everything that knows about the provider is in `api`, so it can be swapped.
(() => {
  const KEY = 'omdb-key';
  const BUILT_IN_KEY = '3e012763'; // public by design; anyone can override it in Settings
  const SETTINGS = 'settings-v3';
  const DEFAULT_FRAME = 1.5; // In Frame needs a threshold, so it falls back to Medium Cool
  const NAMED = { 2: 'Easy Rider', 1.5: 'Medium Cool', 1: 'Hard Knocks', 0.5: "Razor's Edge" };
  const WIDEST = 5;
  const LOG = 'films-played-v1';
  const MIN_VOTES = 1000;
  const MIN_RUNTIME = 40;

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };

  const $ = id => document.getElementById(id);
  const verdict = $('verdict'), ruling = $('ruling'), actions = $('film-actions'),
    keep = $('keep-anchor'), newAnchor = $('new-anchor'),
    dialog = $('settings'), fields = $('settings-form').elements;

  let apiKey = store.get(KEY) || BUILT_IN_KEY;
  let settings = { mode: 'inframe', threshold: 0, ceiling: 8.5, floor: 6, start: 1 };
  try { Object.assign(settings, JSON.parse(store.get(SETTINGS))); } catch {}
  let played = []; // { id, title, year, rating, votes, runtime, poster, correct, drift }
  try { played = JSON.parse(store.get(LOG)) || []; } catch {}
  let guess = null; // the film on the right, not yet kept or promoted
  let auto = null; // a guess that was just promoted on its own, kept so it can be undone

  const cache = new Map();

  const api = {
    async get(params, signal) {
      const query = new URLSearchParams(params).toString();
      if (cache.has(query)) return cache.get(query);
      const res = await fetch(`https://www.omdbapi.com/?${query}&apikey=${encodeURIComponent(apiKey)}`,
        { signal });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) throw new Error(`${data.Error || 'OMDb rejected the API key.'} You can add your own key in Settings.`);
      if (!res.ok) throw new Error('OMDb is not responding. Try again.');
      if (data.Response !== 'False') cache.set(query, data);
      return data;
    },
    async search(term, signal) {
      const data = await this.get({ s: term, type: 'movie' }, signal);
      if (data.Search) return data.Search;
      // Short titles such as "Up" are too broad to search, so ask for an exact title
      if (data.Error === 'Too many results.') {
        const one = await this.get({ t: term, type: 'movie' }, signal);
        if (one.Title) return [one];
      }
      return [];
    },
    film(id, signal) { return this.get({ i: id }, signal); },
  };

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  const anchorFilm = () => played.findLast(p => p.correct);

  // The rule checks the app can make on its own. Franchises stay with the table.
  function problems(film) {
    const votes = parseInt(String(film.imdbVotes).replace(/,/g, ''), 10);
    const minutes = parseInt(film.Runtime, 10);
    const list = [];
    if (played.some(p => p.id === film.imdbID)) list.push('Already played this game.');
    if (!(parseFloat(film.imdbRating) >= 0)) list.push('No IMDb rating.');
    else if (!(votes >= MIN_VOTES)) list.push('Fewer than 1,000 votes.');
    if (minutes < MIN_RUNTIME) list.push('Under 40 minutes, so it is a short.');
    return list;
  }

  const record = (film, correct, drift = 0) => ({
    drift,
    id: film.imdbID, title: film.Title, year: film.Year, rating: film.imdbRating,
    votes: film.imdbVotes, runtime: film.Runtime, poster: film.Poster, correct,
  });

  const tenths = n => Math.round(n * 10) / 10;
  // How far a guess may stray from the anchor. 0 = no limit.
  const limit = () => settings.threshold || (settings.mode === 'inframe' ? DEFAULT_FRAME : 0);

  // 1 = must go higher, -1 = must go lower, 0 = either way
  function direction() {
    if (settings.mode === 'ascending') return 1;
    if (settings.mode === 'descending') return -1;
    if (settings.mode === 'drift') return played.at(-1)?.drift || 0;
    if (settings.mode !== 'switchback') return 0;
    // Replay the anchors, so undo and changed settings are always respected
    return played.filter(p => p.correct).reduce((dir, p) => {
      const r = parseFloat(p.rating);
      return r >= settings.ceiling ? -1 : r <= settings.floor ? 1 : dir;
    }, settings.start);
  }

  function judge(anchorRating, rating, issues) {
    const diff = tenths(parseFloat(rating) - parseFloat(anchorRating));
    if (issues.length) return { result: 'miss', text: 'Miss · not eligible, lose a take' };
    if (diff === 0) return { result: 'tie', text: 'Dead on · clutch, win back a take' };
    const dir = direction();
    if (dir && Math.sign(diff) !== dir) return { result: 'miss', text: 'Miss · wrong way, lose a take' };
    const max = limit();
    if (max && Math.abs(diff) > max) return { result: 'miss', text: 'Miss · outside the threshold, lose a take' };
    return { result: 'correct', text: 'Correct · new anchor' };
  }

  function targetText(anchor) {
    if (!anchor) return 'Search for a film to set the anchor.';
    const dir = direction(), max = limit(), r = parseFloat(anchor.rating);
    const way = dir > 0 ? 'higher' : dir < 0 ? 'lower' : settings.mode === 'drift' ? 'either way (sets the direction)' : 'either way';
    const range = max
      ? ` (${(dir > 0 ? r : Math.max(0, tenths(r - max))).toFixed(1)} to ${(dir < 0 ? r : Math.min(10, tenths(r + max))).toFixed(1)})`
      : '';
    return `Next guess: ${way} from ${anchor.rating}${range}`;
  }

  // The chip on the table, and only the options the chosen mode uses in Settings
  function renderOptions() {
    const max = limit();
    const radio = fields.mode.value = settings.mode;
    const name = document.querySelector(`[name=mode][value="${radio}"] + span`).textContent;
    $('mode-chip').textContent = max ? `${name} · ±${max.toFixed(1)}` : name;
    $('threshold').querySelector('output').textContent = max ? max.toFixed(1) : 'Off';
    $('threshold').querySelector('.stepper-label').textContent =
      `Threshold${NAMED[max] ? ` · ${NAMED[max]}` : ''}`;
    $('switchback-options').hidden = settings.mode !== 'switchback';
  }

  function filmBlock(f, issues = []) {
    const frame = el('div', { className: 'frame' });
    frame.style.viewTransitionName = `film-${f.id}`; // lets a promoted poster glide across
    if (/^https:/.test(f.poster)) {
      frame.append(el('img', { src: f.poster, alt: '', width: 300, height: 450, decoding: 'async',
        onerror() { this.remove(); } }));
    }
    frame.append(el('div', { className: 'film-rating', textContent: f.rating }));
    return el('div', { className: 'film' }, frame,
      el('div', { className: 'film-title', textContent: `${f.title} (${f.year})` }),
      el('div', { className: 'films-note', textContent: f.votes ? `${f.votes} votes · ${f.runtime}` : '' }),
      ...issues.map(text => el('div', { className: 'film-warn', textContent: text })));
  }

  // One search column. Each has its own request and status, so they never cancel each other.
  function makeSide(root, onFilm) {
    const form = root.querySelector('form'), input = root.querySelector('input'),
      status = root.querySelector('[role=status]'), results = root.querySelector('.results'),
      slot = root.querySelector('.film-slot');
    let request = null, debounce = 0;

    const say = text => { status.textContent = text; status.hidden = !text; };
    function cancel() {
      clearTimeout(debounce);
      request?.abort();
      results.replaceChildren();
      say('');
    }
    async function run(task) {
      request = new AbortController();
      try {
        await task(request.signal);
      } catch (err) {
        if (err.name === 'AbortError') return;
        say(err instanceof TypeError ? 'Could not reach OMDb. Check your connection.' : err.message);
      }
    }
    function pick(id) {
      cancel();
      say('Loading…');
      run(async signal => {
        const film = await api.film(id, signal);
        if (!film.imdbID) return say(film.Error || 'Could not load that film.');
        say('');
        input.value = '';
        onFilm(film, say);
      });
    }
    function search() {
      const term = input.value.trim();
      cancel();
      if (term.length < 2) return;
      say('Searching…');
      run(async signal => {
        const films = await api.search(term, signal);
        say(films.length ? '' : 'No film found. Try the full title.');
        results.replaceChildren(...films.slice(0, 6).map(f => el('li', {},
          el('button', { type: 'button', onclick: () => pick(f.imdbID) },
            el('span', { textContent: f.Title }),
            el('span', { textContent: f.Year })))));
      });
    }

    input.addEventListener('input', () => {
      clearTimeout(debounce);
      debounce = setTimeout(search, 400); // the free key has a daily request limit
    });
    form.addEventListener('submit', e => { e.preventDefault(); search(); });

    return {
      input,
      show(node) { slot.replaceChildren(...(node ? [node] : [])); },
      clear() { cancel(); input.value = ''; },
    };
  }

  // Left: picking a film makes it the anchor straight away
  const left = makeSide($('side-anchor'), (film, say) => {
    const issues = problems(film);
    if (issues.length) return say(`${film.Title} can't be the anchor. ${issues.join(' ')}`);
    auto = null;
    played.push(record(film, true, played.at(-1)?.drift));
    guess = null;
    right.clear();
    renderFilms();
    right.input.focus({ preventScroll: true });
  });

  // Right: picking a film only shows it, ready to compare
  const right = makeSide($('side-next'), film => {
    guess = { film, issues: problems(film) };
    auto = null;
    renderFilms();
    const anchor = anchorFilm();
    const call = judge(anchor.rating, film.imdbRating, guess.issues);
    if (call.result !== 'correct') return; // misses and ties wait for the table
    auto = { guess, text: `Correct · new anchor, ${compareText(anchor.rating, film.imdbRating).replace('the anchor', `${anchor.title} (${anchor.rating})`)}` };
    settle(true);
  });

  function compareText(a, b) {
    const diff = Math.round((parseFloat(b) - parseFloat(a)) * 10) / 10;
    if (Number.isNaN(diff)) return '';
    if (diff === 0) return 'Dead on: exact tie';
    return `${Math.abs(diff).toFixed(1)} ${diff > 0 ? 'higher' : 'lower'} than the anchor`;
  }

  function renderFilms() {
    store.set(LOG, JSON.stringify(played));
    const anchor = anchorFilm();
    left.show(anchor && filmBlock(anchor));
    right.input.disabled = !anchor;
    right.show(guess && filmBlock(record(guess.film), guess.issues));

    renderOptions();
    $('target').textContent = targetText(anchor);
    const call = anchor && guess ? judge(anchor.rating, guess.film.imdbRating, guess.issues) : null;
    ruling.hidden = !call;
    ruling.textContent = call?.text || '';
    ruling.className = `ruling ${call?.result || ''}`;
    // Highlight the button that matches the call. The table can still overrule it.
    newAnchor.classList.toggle('primary', call?.result === 'correct');
    keep.classList.toggle('primary', !!call && call.result !== 'correct');
    verdict.textContent = anchor && guess ? compareText(anchor.rating, guess.film.imdbRating) : '';
    verdict.hidden = !verdict.textContent;
    const rail = $('rail');
    rail.hidden = verdict.hidden;
    if (!rail.hidden) {
      rail.style.setProperty('--a', parseFloat(anchor.rating));
      rail.style.setProperty('--b', parseFloat(guess.film.imdbRating));
    }
    if (auto && !guess) {
      ruling.hidden = false;
      ruling.textContent = auto.text;
      ruling.className = 'ruling correct';
    }
    $('undo-auto').hidden = !auto || !!guess;
    actions.hidden = !guess;
    newAnchor.disabled = !!guess?.issues.length;

    $('played').hidden = !played.length;
    $('played-count').textContent = `Films played (${played.length})`;
    $('played-list').replaceChildren(...played.map(p =>
      el('li', { textContent: `${p.title} (${p.year}) · ${p.rating}${p.correct ? ' · anchor' : ''}` })));
  }

  // Drift: a correct guess locks the direction, a miss frees it, a tie changes nothing
  function driftAfter(promote) {
    const diff = tenths(parseFloat(guess.film.imdbRating) - parseFloat(anchorFilm().rating));
    const current = played.at(-1)?.drift || 0;
    if (diff === 0 && !guess.issues.length) return current;
    return promote ? current || Math.sign(diff) || 0 : 0;
  }

  function settle(promote) {
    if (!guess) return;
    const drift = driftAfter(promote);
    // A repeat is already on the list, so it is only cleared from the screen
    if (!played.some(p => p.id === guess.film.imdbID)) played.push(record(guess.film, promote, drift));
    else played.at(-1).drift = drift;
    guess = null;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (promote && !still && document.startViewTransition) document.startViewTransition(renderFilms);
    else renderFilms();
  }

  function resetColumns() {
    guess = null;
    auto = null;
    left.clear();
    right.clear();
  }

  // Back to the side-by-side comparison, as if nothing had been decided
  $('undo-auto').addEventListener('click', () => {
    if (!auto) return;
    played.pop();
    guess = auto.guess;
    auto = null;
    renderFilms();
  });
  $('keep-anchor').addEventListener('click', () => settle(false));
  newAnchor.addEventListener('click', () => settle(true));
  // ---- mode and settings ----
  function saveSettings() {
    store.set(SETTINGS, JSON.stringify(settings));
    renderFilms();
  }
  $('threshold').addEventListener('click', e => {
    const button = e.target.closest('[data-step]');
    if (!button) return;
    // In Frame cannot go unlimited, so it stops at the narrowest step
    const floor = settings.mode === 'inframe' ? 0.5 : 0;
    settings.threshold = Math.min(WIDEST, Math.max(floor, tenths(limit() + Number(button.dataset.step))));
    saveSettings();
  });

  function openSettings() {
    fields.ceiling.value = settings.ceiling;
    fields.floor.value = settings.floor;
    fields.start.value = settings.start;
    fields.key.value = apiKey === BUILT_IN_KEY ? '' : apiKey;
    dialog.showModal();
  }
  $('settings-btn').addEventListener('click', openSettings);
  $('mode-chip').addEventListener('click', openSettings);

  // Changes apply as they are made
  $('settings-form').addEventListener('change', e => {
    const { name, value } = e.target;
    if (name === 'mode') settings.mode = value;
    if (name === 'start') settings.start = Number(value);
    if (name === 'ceiling' || name === 'floor') {
      const next = { ...settings, [name]: Math.min(10, Math.max(0, e.target.valueAsNumber)) };
      if (next.floor < next.ceiling) settings = next; // ignores blanks and crossed limits
      else e.target.value = settings[name];
    }
    if (name === 'key') {
      const key = value.trim();
      store.set(KEY, key);
      apiKey = key || BUILT_IN_KEY;
      cache.clear();
    }
    saveSettings();
  });

  // Any take lost on the cards frees the Drift direction too
  document.addEventListener('take:lost', () => {
    if (!played.length) return;
    played.at(-1).drift = 0;
    renderFilms();
  });

  $('undo-film').addEventListener('click', () => { played.pop(); resetColumns(); renderFilms(); });
  document.addEventListener('game:reset', () => { played = []; resetColumns(); renderFilms(); });

  renderFilms();
})();
