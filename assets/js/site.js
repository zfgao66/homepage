(function () {
  var toggle = document.querySelector('[data-menu-toggle]');
  var navigation = document.querySelector('[data-nav-list]');

  if (!toggle || !navigation) {
    return;
  }

  toggle.addEventListener('click', function () {
    var isOpen = navigation.classList.toggle('is-open');
    toggle.setAttribute('aria-expanded', String(isOpen));
  });

  navigation.addEventListener('click', function (event) {
    if (event.target.tagName !== 'A') {
      return;
    }

    navigation.classList.remove('is-open');
    toggle.setAttribute('aria-expanded', 'false');
  });
}());

(function () {
  var brand = document.querySelector('.home-page .site-header .brand');
  if (!brand) {
    return;
  }

  var taps = [];
  function reset() {
    taps = [];
  }

  // Keep repeated taps on the home link from reloading the page or zooming.
  brand.style.touchAction = 'manipulation';
  brand.style.webkitUserSelect = 'none';
  brand.style.userSelect = 'none';
  document.addEventListener('visibilitychange', reset);
  window.addEventListener('pagehide', reset);
  document.addEventListener('click', function (event) {
    if (!brand.contains(event.target) || !event.target.closest('.brand-mark, .brand-title') ||
        event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
      reset();
      return;
    }

    event.preventDefault();
    var now = performance.now();
    taps = taps.filter(function (time) { return now - time < 5000; });
    taps.push(now);
    if (taps.length === 5) {
      reset();
      window.location.assign(new URL('machines/', brand.href).href);
    }
  });
}());
