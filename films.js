// Film lookup. Data comes from OMDb, which serves IMDb ratings and vote counts.
// Everything that knows about the provider is in `api`, so it can be swapped.
(() => {
  const KEY = 'omdb-key';
  const LOG = 'films-played-v1';
  const MIN_VOTES = 1000;
  const MIN_RUNTIME = 40;

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };

  const $ = id => document.getElementById(id);
  const keyForm = $('key-form'), keyInput = $('key-input'), searchForm = $('search-form'),
    input = $('search-input'), statusEl = $('films-status'), results = $('results'),
    card = $('film-card'), changeKey = $('change-key');

  let apiKey = store.get(KEY) || '';
  let played = []; // { id, title, year, rating, correct }
  try { played = JSON.parse(store.get(LOG)) || []; } catch {}

  const cache = new Map();
  let inflight = null;
  let debounce = 0;

  const api = {
    async get(params) {
      const query = new URLSearchParams(params).toString();
      if (cache.has(query)) return cache.get(query);
      inflight?.abort();
      inflight = new AbortController();
      const res = await fetch(`https://www.omdbapi.com/?${query}&apikey=${encodeURIComponent(apiKey)}`,
        { signal: inflight.signal });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) throw new Error(data.Error || 'OMDb rejected the API key.');
      if (!res.ok) throw new Error('OMDb is not responding. Try again.');
      if (data.Response !== 'False') cache.set(query, data);
      return data;
    },
    async search(term) {
      const data = await this.get({ s: term, type: 'movie' });
      if (data.Search) return data.Search;
      // Short titles such as "Up" are too broad to search, so ask for an exact title
      if (data.Error === 'Too many results.') {
        const one = await this.get({ t: term, type: 'movie' });
        if (one.Title) return [one];
      }
      return [];
    },
    film(id) { return this.get({ i: id }); },
  };

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  function say(text) {
    statusEl.textContent = text;
    statusEl.hidden = !text;
  }

  function showForms() {
    keyForm.hidden = !!apiKey;
    searchForm.hidden = changeKey.hidden = !apiKey;
  }

  function clearLookup() {
    clearTimeout(debounce);
    inflight?.abort();
    results.replaceChildren();
    card.replaceChildren();
    card.hidden = true;
    say('');
  }

  async function run(task) {
    try {
      await task();
    } catch (err) {
      if (err.name === 'AbortError') return;
      say(err instanceof TypeError ? 'Could not reach OMDb. Check your connection.' : err.message);
    }
  }

  function search() {
    const term = input.value.trim();
    clearLookup();
    if (term.length < 2) return;
    say('Searching…');
    run(async () => {
      const films = await api.search(term);
      say(films.length ? '' : 'No film found. Try the full title.');
      results.replaceChildren(...films.slice(0, 6).map(f => el('li', {},
        el('button', { type: 'button', onclick: () => pick(f.imdbID) },
          el('span', { textContent: f.Title }),
          el('span', { textContent: f.Year })))));
    });
  }

  function pick(id) {
    clearLookup();
    say('Loading…');
    run(async () => {
      const film = await api.film(id);
      if (!film.imdbID) return say(film.Error || 'Could not load that film.');
      say('');
      showFilm(film);
    });
  }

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

  function showFilm(film) {
    const issues = problems(film);
    const info = el('div', { className: 'film-info' },
      el('div', { className: 'film-title', textContent: `${film.Title} (${film.Year})` }),
      el('div', { className: 'film-rating', textContent: film.imdbRating }),
      el('div', { className: 'films-note', textContent: `${film.imdbVotes} votes · ${film.Runtime}` }),
      ...issues.map(text => el('div', { className: 'film-warn', textContent: text })));

    const button = (label, className, onclick, disabled = false) =>
      el('button', { type: 'button', className: `films-btn ${className}`, textContent: label, onclick, disabled });
    info.append(el('div', { className: 'film-actions' },
      button(played.length ? 'Correct · New anchor' : 'Set as anchor', 'primary', () => log(film, true), issues.length > 0),
      button('Miss · Burn film', '', () => log(film, false),
        !played.length || played.some(p => p.id === film.imdbID)),
      button('Cancel', '', () => { clearLookup(); input.focus(); })));

    const box = el('div', { className: 'film' });
    if (/^https:/.test(film.Poster)) {
      box.append(el('img', { src: film.Poster, alt: '', width: 72, height: 108, decoding: 'async',
        onerror() { this.remove(); } }));
    }
    box.append(info);
    card.replaceChildren(box);
    card.hidden = false;
  }

  function log(film, correct) {
    played.push({ id: film.imdbID, title: film.Title, year: film.Year, rating: film.imdbRating, correct });
    input.value = '';
    clearLookup();
    renderLog();
  }

  function renderLog() {
    store.set(LOG, JSON.stringify(played));
    const anchor = played.findLast(p => p.correct);
    $('anchor-title').textContent = anchor ? `Anchor: ${anchor.title} (${anchor.year})` : 'No anchor yet';
    $('anchor-rating').textContent = anchor ? anchor.rating : '–';
    $('played').hidden = !played.length;
    $('played-count').textContent = `Films played (${played.length})`;
    $('played-list').replaceChildren(...played.map(p =>
      el('li', { textContent: `${p.title} (${p.year}) · ${p.rating}${p.correct ? '' : ' · miss'}` })));
  }

  keyForm.addEventListener('submit', e => {
    e.preventDefault();
    apiKey = keyInput.value.trim();
    if (!apiKey) return;
    store.set(KEY, apiKey);
    cache.clear();
    say('');
    showForms();
    input.focus();
  });
  changeKey.addEventListener('click', () => {
    clearLookup();
    keyInput.value = apiKey;
    apiKey = '';
    showForms();
    keyInput.focus();
  });
  input.addEventListener('input', () => {
    clearTimeout(debounce);
    debounce = setTimeout(search, 400); // the free key has a daily request limit
  });
  searchForm.addEventListener('submit', e => { e.preventDefault(); search(); });
  $('undo-film').addEventListener('click', () => { played.pop(); clearLookup(); renderLog(); });
  document.addEventListener('game:reset', () => { played = []; input.value = ''; clearLookup(); renderLog(); });

  showForms();
  renderLog();
})();
