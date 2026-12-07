// Applies the saved theme before the page paints. "system" follows the OS setting.
// Loaded as a classic script in the head so there is no flash of the wrong theme.
(() => {
  const root = document.documentElement;
  const media = matchMedia('(prefers-color-scheme: dark)');
  const read = () => {
    try { const v = localStorage.getItem('vg-theme'); return v === 'light' || v === 'dark' ? v : 'system'; } catch { return 'system'; }
  };
  let printing = false;
  const apply = () => {
    const choice = read();
    const dark = !printing && (choice === 'dark' || (choice === 'system' && media.matches));
    const next = dark ? 'dark' : 'light';
    root.dataset.themeChoice = choice;
    if (root.dataset.theme === next) return;
    root.dataset.theme = next;
    dispatchEvent(new Event('themechange'));
  };
  media.addEventListener('change', apply);
  // Paper is light: print in the light theme whatever is on screen.
  addEventListener('beforeprint', () => { printing = true; apply(); });
  addEventListener('afterprint', () => { printing = false; apply(); });
  window.verdigrisTheme = {
    get: read,
    set(choice) {
      try { if (choice === 'system') localStorage.removeItem('vg-theme'); else localStorage.setItem('vg-theme', choice); } catch { /* storage blocked */ }
      apply();
    },
  };
  apply();
})();
