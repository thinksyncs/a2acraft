const demo = document.querySelector('#demo');

function selectFilm() {
  const selected = location.hash === '#walkthrough' ? 'walkthrough' : 'demo';
  for (const panel of demo.querySelectorAll('[data-film]')) {
    panel.hidden = panel.dataset.film !== selected;
    if (panel.hidden) panel.querySelector('video').pause();
  }
  for (const link of demo.querySelectorAll('.film-switch a')) {
    if (link.hash === '#' + selected) link.setAttribute('aria-current', 'true');
    else link.removeAttribute('aria-current');
  }
}

selectFilm();
window.addEventListener('hashchange', () => {
  selectFilm();
  // A previously hidden fragment target could not be scrolled to by the browser.
  if (location.hash === '#walkthrough' || location.hash === '#demo') demo.scrollIntoView();
});

for (const link of document.querySelectorAll('.scene-links a[data-start]')) {
  link.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey ||
        event.shiftKey || event.altKey) return;
    event.preventDefault();
    const film = link.closest('[data-film]').querySelector('video');
    film.currentTime = Number(link.dataset.start);
    film.focus();
    film.play().catch(() => {
      // If the browser needs another gesture, leave the controls at the selected scene.
    });
  });
}
