// Runs before the first paint: apply the visitor's own theme and language, and do not flash the prerendered page when
// the address opens another view. The keys match src/i18n/locale.ts.
(function () {
  var root = document.documentElement;
  var english = /\/en(\/|\.html|$)/.test(location.pathname);
  try {
    var theme = localStorage.getItem('academy:appearance') === 'light' ? 'light' : 'dark';
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
    var locale = localStorage.getItem('academy:locale');
    if (!english && locale === 'en') root.dataset.app = '';
  } catch (e) {
    // Storage can be blocked: the defaults in the page stand.
  }
  if (location.hash && location.hash !== '#/home') root.dataset.app = '';
})();
