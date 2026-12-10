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
    if (value.type === 'temporary' || value.type === 'place') {
      const oldPlace = value.type === 'temporary' && value.label === undefined && point.placeName &&
        !/^(?:임시 위치|공식 위치 후보 \d+)$/.test(point.placeName);
      return {type: oldPlace ? 'place' : value.type, ...point, roadAddress: searchTerm(value.roadAddress),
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

  function locationIdentity(point) {
    if (point.type === 'store') return 'store:' + point.customerCode;
    if (point.type === 'region') return 'region:' + (point.code || point.address);
    const coordinates = point.lat.toFixed(5) + ',' + point.lng.toFixed(5);
    if (point.type === 'place') return 'place:' + point.placeName.toLowerCase() + ':' + coordinates;
    return 'address:' + (point.roadAddress || point.jibunAddress || point.address).toLowerCase() + ':' + coordinates;
  }

  function uniqueTerms(values) {
    const seen = new Set();
    const aliases = new Set();
    const terms = [];
    const normalized = (Array.isArray(values) ? values : []).flatMap(value => {
      const term = searchTerm(typeof value === 'string' ? value : value?.term);
      if (!term) return [];
      const selected = value?.selection ? selection({...value.selection,label:value.label}) : null;
      const label = searchTerm(value?.label) || (selected?.type === 'place' ? selected.placeName : selected?.address) || term;
      if (selected) {
        for (const alias of [term, label, selected.customerCode]) if(alias) aliases.add(alias.toLowerCase());
      }
      return [{term, label, selection: selected}];
    });
    for (const entry of normalized) {
      const identity = entry.selection ? locationIdentity(entry.selection) : 'legacy:' + entry.term.toLowerCase();
      if (seen.has(identity) || (!entry.selection && aliases.has(entry.term.toLowerCase()))) continue;
      seen.add(identity);
      terms.push(entry);
      if (terms.length === limit) break;
    }
    return terms;
  }

  function mount(section, runSearch, {operatingOnly=false}={}) {
    if (!section) return null;
    const list = section.querySelector('ul');
    const clear = section.querySelector('[data-recent-search-clear]');
    let storage, terms = [], operatingStores=null;
    const allowed=entry=>!operatingOnly||entry.selection&&
      (entry.selection.type!=='store'||operatingStores?.has(entry.selection.customerCode));
    try {
      storage = window.localStorage;
      const stored = storage.getItem(storageKey);
      if (stored && stored.length <= 20000) terms = uniqueTerms(JSON.parse(stored));
    } catch {
      // Search still works and history stays in memory if storage is unavailable.
    }

    function render() {
      const visible=terms.flatMap((entry,index)=>allowed(entry)?[{...entry,index}]:[]);
      section.hidden = !visible.length;
      const rows = visible.map(({term, label, selection, index}) => {
        const row = document.createElement('li');
        const run = document.createElement('button');
        const remove = document.createElement('button');
        run.type = remove.type = 'button';
        run.className = 'recentSearchRun';
        run.textContent = label;
        run.title = label;
        run.addEventListener('click', () => runSearch(term, selection, label));
        remove.className = 'recentSearchRemove';
        remove.textContent = '×';
        remove.setAttribute('aria-label', label + ' 검색기록 삭제');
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
      if(operatingStores&&terms.some(entry=>!allowed(entry)))save(terms.filter(allowed));
      else render();
    });
    render();
    return {
      setOperatingStores(codes){
        operatingStores=codes;
        if(terms.some(entry=>!allowed(entry)))save(terms.filter(allowed));
        else render();
      },
      record(value, point, displayName) {
        const term = searchTerm(value);
        const label = searchTerm(displayName);
        const selected = selection({...point,label});
        if (!term || !label || !selected||!allowed({selection:selected})) return;
        const entry = {term, label, selection: selected};
        if (JSON.stringify(entry) === JSON.stringify(terms[0])) return;
        save(uniqueTerms([entry, ...terms]));
      }
    };
  }

  window.OpsmapRecentSearches = Object.freeze({mount});
})();
