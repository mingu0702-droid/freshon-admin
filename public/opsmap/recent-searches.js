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

  function uniqueTerms(values) {
    const seen = new Set();
    const terms = [];
    for (const value of Array.isArray(values) ? values : []) {
      const term = searchTerm(value);
      const identity = term.toLowerCase();
      if (!term || seen.has(identity)) continue;
      seen.add(identity);
      terms.push(term);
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
      if (stored && stored.length <= 4096) terms = uniqueTerms(JSON.parse(stored));
    } catch {
      // Search still works and history stays in memory if storage is unavailable.
    }

    function render() {
      section.hidden = !terms.length;
      const rows = terms.map((term, index) => {
        const row = document.createElement('li');
        const run = document.createElement('button');
        const remove = document.createElement('button');
        run.type = remove.type = 'button';
        run.className = 'recentSearchRun';
        run.textContent = term;
        run.title = term;
        run.addEventListener('click', () => runSearch(term));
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
      try { terms = uniqueTerms(JSON.parse(event.newValue || '[]')); }
      catch { terms = []; }
      render();
    });
    render();
    return {
      record(value) {
        const term = searchTerm(value);
        if (!term || term === terms[0]) return;
        save(uniqueTerms([term, ...terms]));
      }
    };
  }

  window.OpsmapRecentSearches = Object.freeze({mount});
})();
