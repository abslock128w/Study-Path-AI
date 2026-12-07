/* Runs in <head> before first paint, as a classic script (the CSP allows no inline script).
   It hides the elements marked [data-intro] so the page script can animate them in without a
   flash. If the page script never gets that far (a module failed to load, an error), the timer
   shows everything anyway: the page can never stay blank. It also stops forms from being posted
   the old way before the page script is ready. */
(function () {
  var root = document.documentElement;
  root.classList.add('app-js');

  // Until the page script has wired up its forms (it sets window.__appReady), a submit must not
  // fall through to a plain form post: say what happened instead.
  document.addEventListener('submit', function (event) {
    if (window.__appReady) return;
    event.preventDefault();
    var box = event.target.querySelector('.form-alert') || document.querySelector('.form-alert');
    if (!box) return;
    box.hidden = false;
    box.setAttribute('role', 'alert');
    box.textContent = 'This page did not finish loading. Reload the page and try again.';
  }, true);

  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  root.classList.add('is-booting');
  window.__appBootTimer = setTimeout(function () {
    root.classList.remove('is-booting');
  }, 3500);
})();
