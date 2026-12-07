(() => {
  'use strict';

  const storageKey = 'opsmap:recent-searches:v1';
  const limit = 5;

  function searchTerm(value) {
    if (typeof value !== 'string' || /[\u0000-\u001f\u007f-\u009f]/.test(value)) return '';
    const term = value.normalize('NFKC').trim().replace(/\s+/g, ' ');
    if (!term || term.length > 200 ||
        /https?:\/\/|www\.|@|-----BEGIN|(?:^|\s)(?:bearer|basic)\s+/i.test(term) ||
        /비밀번호|비번|인증키|접근키|인증토큰|api[_ -]*키|\b(?:api[_ -]*key|(?:access|refresh|auth)[_ -]*token|password|(?:client[_ -]*)?secret)\b/i.test(term) ||
        /(?:^|\s)\+?\d(?:[ -]?\d){10,18}(?=\s|$)/.test(term) ||
        /^[A-Za-z0-9.+/_=-]{24,}$/.test(term)) return '';
    return term;
  }

  const validPoint = (lat, lng) => Number.isFinite(lat) && lat >= 33 && lat <= 39.5 &&
    Number.isFinite(lng) && lng >= 124 && lng <= 132;

  function selection(value) {
    if (value?.type === 'store' && /^[A-Z]\d{3,}$/.test(value.customerCode || '')) {
      return {type: 'store', customerCode: value.customerCode,
        ...(validPoint(value.lat, value.lng) ? {lat: value.lat, lng: value.lng} : {})};
    }
    if (!validPoint(value?.lat, value?.lng)) return null;
    const address = searchTerm(value.address);
    if (!address) return null;
    const point = {lat: value.lat, lng: value.lng, address, placeName: searchTerm(value.placeName)};
    if (value.type === 'temporary') {
      return {type: 'temporary', ...point, roadAddress: searchTerm(value.roadAddress),
        jibunAddress: searchTerm(value.jibunAddress)};
    }
    if (value.type !== 'region') return null;
    const region = {type: 'region', ...point, code: /^\d{2,10}$/.test(value.code || '') ? value.code : '',
      provider: value.provider === true};
    const bounds = value.bounds;
    if (Array.isArray(bounds) && bounds.length === 4 &&
        validPoint(bounds[1], bounds[0]) && validPoint(bounds[3], bounds[2]) &&
        bounds[0] < bounds[2] && bounds[1] < bounds[3]) region.bounds = bounds.slice();
    return region;
  }

  function uniqueTerms(values) {
    const seen = new Set();
    const terms = [];
    for (const value of Array.isArray(values) ? values : []) {
      const term = searchTerm(typeof value === 'string' ? value : value?.term);
      const identity = term.toLowerCase();
      if (!term || seen.has(identity)) continue;
      seen.add(identity);
      terms.push({term, selection: selection(value?.selection)});
      if (terms.length === limit) break;
    }
    return terms;
  }

  function mount(section, runSearch) {
    if (!section) return null;
    const list = section.querySelector('ul');
    const clear = section.querySelector('[data-recent-search-clear]');
    let storage, terms = [];
    try {
      storage = window.localStorage;
      const stored = storage.getItem(storageKey);
      if (stored && stored.length <= 20000) terms = uniqueTerms(JSON.parse(stored));
    } catch {
      // Search still works and history stays in memory if storage is unavailable.
    }

    function render() {
      section.hidden = !terms.length;
      const rows = terms.map(({term, selection}, index) => {
        const row = document.createElement('li');
        const run = document.createElement('button');
        const remove = document.createElement('button');
        run.type = remove.type = 'button';
        run.className = 'recentSearchRun';
        run.textContent = term;
        run.title = term;
        run.addEventListener('click', () => runSearch(term, selection));
        remove.className = 'recentSearchRemove';
        remove.textContent = '×';
        remove.setAttribute('aria-label', term + ' 검색기록 삭제');
        remove.addEventListener('click', () => {
          save(terms.filter((_, i) => i !== index));
          (list.children[Math.min(index, terms.length - 1)]?.querySelector('.recentSearchRemove') ||
            document.querySelector('#query'))?.focus();
        });
        row.append(run, remove);
        return row;
      });
      list.replaceChildren(...rows);
    }

    function save(next) {
      terms = next;
      try {
        if (terms.length) storage?.setItem(storageKey, JSON.stringify(terms));
        else storage?.removeItem(storageKey);
      } catch {
        // A storage restriction must not interrupt search.
      }
      render();
    }

    clear.addEventListener('click', () => {
      save([]);
      document.querySelector('#query')?.focus();
    });
    window.addEventListener('storage', event => {
      if (!storage || event.storageArea !== storage || (event.key !== storageKey && event.key !== null)) return;
      try { terms = (event.newValue?.length || 0) <= 20000 ? uniqueTerms(JSON.parse(event.newValue || '[]')) : []; }
      catch { terms = []; }
      render();
    });
    render();
    return {
      record(value, point) {
        const term = searchTerm(value);
        const selected = selection(point);
        if (!term || !selected) return;
        if (term === terms[0]?.term && JSON.stringify(selected) === JSON.stringify(terms[0].selection)) return;
        save(uniqueTerms([{term, selection: selected}, ...terms]));
      }
    };
  }

  window.OpsmapRecentSearches = Object.freeze({mount});
})();
