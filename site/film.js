const film = document.querySelector('#demo-player');

for (const link of document.querySelectorAll('.scene-links a[data-start]')) {
  link.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey ||
        event.shiftKey || event.altKey) return;
    event.preventDefault();
    film.currentTime = Number(link.dataset.start);
    film.focus();
    film.play().catch(() => {
      // If the browser needs another gesture, leave the controls at the selected scene.
    });
  });
}
