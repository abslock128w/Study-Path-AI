/* Runs before first paint. Marks the page as JS-capable (so the preloader may
   show) and guarantees the preloader can never trap the visitor if a later
   script fails to load. */
(function () {
  var root = document.documentElement;
  root.classList.add('js');
  window.__bootTimer = setTimeout(function () {
    var pre = document.getElementById('preloader');
    if (pre) pre.classList.add('is-done');
    root.classList.add('is-ready');
  }, 9000);
})();
