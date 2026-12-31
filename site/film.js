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

function plainClick(event) {
  return !event.defaultPrevented && event.button === 0 && !event.ctrlKey &&
    !event.metaKey && !event.shiftKey && !event.altKey;
}

function playFilm(film) {
  film.focus({preventScroll: true});
  film.scrollIntoView({block: 'center'});
  film.play().catch(() => {
    // Leave the controls available if the browser requires another gesture.
  });
}

document.querySelector('.play-film').addEventListener('click', event => {
  if (!plainClick(event)) return;
  event.preventDefault();
  if (location.hash !== '#demo') history.pushState(null, '', '#demo');
  selectFilm();
  playFilm(document.querySelector('#trailer-player'));
});

for (const panel of demo.querySelectorAll('[data-film]')) {
  const film = panel.querySelector('video');
  const links = Array.from(panel.querySelectorAll('.scene-links a[data-start]'));
  let active;
  film.addEventListener('timeupdate', () => {
    let current;
    for (const link of links) {
      if (Number(link.dataset.start) <= film.currentTime) current = link;
    }
    if (active === current) return;
    if (active) active.removeAttribute('aria-current');
    if (current) current.setAttribute('aria-current', 'time');
    active = current;
  });
  for (const link of links) {
    link.addEventListener('click', event => {
      if (!plainClick(event)) return;
      event.preventDefault();
      const start = Number(link.dataset.start);
      // Keep play() inside the user gesture, even before the timeline exists.
      // Repeated clicks during loading should seek only to the latest request.
      const seek = () => {
        film.onloadedmetadata = null;
        film.currentTime = start;
      };
      if (film.readyState === HTMLMediaElement.HAVE_NOTHING) film.onloadedmetadata = seek;
      else seek();
      playFilm(film);
    });
  }
}
