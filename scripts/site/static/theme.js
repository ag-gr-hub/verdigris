// Runs before the page paints: applies the saved theme so nothing flashes, and marks
// that scripts run so controls that need them can take their reserved space.
(function () {
  var root = document.documentElement;
  root.classList.add('js');
  try {
    var theme = localStorage.getItem('vg-docs-theme');
    if (theme === 'light' || theme === 'dark') root.dataset.theme = theme;
  } catch (e) { /* storage blocked: follow the system */ }
})();
