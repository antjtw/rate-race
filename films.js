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
  const keyForm = $('key-form'), keyInput = $('key-input'), compare = $('compare'),
    verdict = $('verdict'), actions = $('film-actions'), newAnchor = $('new-anchor'),
    changeKey = $('change-key');

  let apiKey = store.get(KEY) || '';
  let played = []; // { id, title, year, rating, votes, runtime, poster, correct }
  try { played = JSON.parse(store.get(LOG)) || []; } catch {}
  let guess = null; // the film on the right, not yet kept or promoted

  const cache = new Map();

  const api = {
    async get(params, signal) {
      const query = new URLSearchParams(params).toString();
      if (cache.has(query)) return cache.get(query);
      const res = await fetch(`https://www.omdbapi.com/?${query}&apikey=${encodeURIComponent(apiKey)}`,
        { signal });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) throw new Error(data.Error || 'OMDb rejected the API key.');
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

  function showForms() {
    keyForm.hidden = !!apiKey;
    compare.hidden = changeKey.hidden = !apiKey;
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

  const record = (film, correct) => ({
    id: film.imdbID, title: film.Title, year: film.Year, rating: film.imdbRating,
    votes: film.imdbVotes, runtime: film.Runtime, poster: film.Poster, correct,
  });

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
    played.push(record(film, true));
    guess = null;
    right.clear();
    renderFilms();
    right.input.focus({ preventScroll: true });
  });

  // Right: picking a film only shows it, ready to compare
  const right = makeSide($('side-next'), film => {
    guess = { film, issues: problems(film) };
    renderFilms();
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

    verdict.textContent = anchor && guess ? compareText(anchor.rating, guess.film.imdbRating) : '';
    verdict.hidden = !verdict.textContent;
    const rail = $('rail');
    rail.hidden = verdict.hidden;
    if (!rail.hidden) {
      rail.style.setProperty('--a', parseFloat(anchor.rating));
      rail.style.setProperty('--b', parseFloat(guess.film.imdbRating));
    }
    actions.hidden = !guess;
    newAnchor.disabled = !!guess?.issues.length;

    $('played').hidden = !played.length;
    $('played-count').textContent = `Films played (${played.length})`;
    $('played-list').replaceChildren(...played.map(p =>
      el('li', { textContent: `${p.title} (${p.year}) · ${p.rating}${p.correct ? ' · anchor' : ''}` })));
  }

  function settle(promote) {
    if (!guess) return;
    // A repeat is already on the list, so it is only cleared from the screen
    if (!played.some(p => p.id === guess.film.imdbID)) played.push(record(guess.film, promote));
    guess = null;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (promote && !still && document.startViewTransition) document.startViewTransition(renderFilms);
    else renderFilms();
  }

  function resetColumns() {
    guess = null;
    left.clear();
    right.clear();
  }

  $('keep-anchor').addEventListener('click', () => settle(false));
  newAnchor.addEventListener('click', () => settle(true));
  keyForm.addEventListener('submit', e => {
    e.preventDefault();
    apiKey = keyInput.value.trim();
    if (!apiKey) return;
    store.set(KEY, apiKey);
    cache.clear();
    showForms();
  });
  changeKey.addEventListener('click', () => {
    resetColumns();
    renderFilms();
    keyInput.value = apiKey;
    apiKey = '';
    showForms();
    keyInput.focus();
  });
  $('undo-film').addEventListener('click', () => { played.pop(); resetColumns(); renderFilms(); });
  document.addEventListener('game:reset', () => { played = []; resetColumns(); renderFilms(); });

  showForms();
  renderFilms();
})();
