// Runs before the app bundle so the first paint already uses the saved appearance.
(function applySavedAppearance() {
  var root = document.documentElement;
  var saved = {};
  try {
    saved = JSON.parse(window.localStorage.getItem('prism.appearance') || '{}');
  } catch (e) {
    saved = {};
  }
  var themes = ['navy', 'ocean', 'emerald', 'violet', 'crimson', 'amber', 'contrast'];
  var mode = saved.mode || 'system';
  var dark = mode === 'dark' || (mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  root.classList.toggle('dark', dark);
  root.style.colorScheme = dark ? 'dark' : 'light';
  root.setAttribute('data-theme', themes.indexOf(saved.theme) >= 0 ? saved.theme : 'navy');
  root.setAttribute('data-density', saved.density === 'compact' ? 'compact' : 'comfortable');
  root.setAttribute('data-text', ['S', 'M', 'L'].indexOf(saved.textSize) >= 0 ? saved.textSize : 'M');
})();
