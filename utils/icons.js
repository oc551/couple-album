function svg(body, color, width) {
  const raw =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="' +
    color +
    '" stroke-width="' +
    (width || 1.8) +
    '" stroke-linecap="round" stroke-linejoin="round">' +
    body +
    '</svg>';
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(raw);
}

const paths = {
  rope: '<path d="M3.5 6c5 4 12 4 17 0"/><path d="M12 7.8v1.6"/><rect x="7.6" y="9.4" width="8.8" height="9.6" rx="1.8"/><path d="M9.6 12.6h4.8"/>',
  book: '<path d="M12 6.8C9.8 5.2 7 4.6 4 4.6v13.8c3 0 5.8.6 8 2.2 2.2-1.6 5-2.2 8-2.2V4.6c-3 0-5.8.6-8 2.2z"/><path d="M12 6.8v13.8"/>',
  grid: '<rect x="7" y="3.6" width="12" height="14" rx="2"/><path d="M4.6 7.6v9.8A2.6 2.6 0 0 0 7.2 20h8.6"/><path d="M9.6 12.4l1.7 2 1.8-2.2 2.6 3.2"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18c1.6 0 2.4-1 2.4-2.2 0-1.4-1-2-1-3.2 0-1.2 1-2.2 2.6-2.2H18a3.4 3.4 0 0 0 3-3.4C21 6 17 3 12 3z"/><circle cx="8" cy="10" r="1"/><circle cx="12" cy="7.5" r="1"/><circle cx="16" cy="10" r="1"/>',
  heart: '<path d="M12 20s-7-4.4-9-9c-1.2-3 .8-6.4 4-6.4 2 0 3.4 1.2 5 3 1.6-1.8 3-3 5-3 3.2 0 5.2 3.4 4 6.4-2 4.6-9 9-9 9z"/>',
  skullheart: '<path d="M12 20s-7-4.4-9-9c-1.2-3 .8-6.4 4-6.4 2 0 3.4 1.2 5 3 1.6-1.8 3-3 5-3 3.2 0 5.2 3.4 4 6.4-2 4.6-9 9-9 9z"/><circle cx="9.5" cy="10" r="1.1" fill="COLOR" stroke="none"/><circle cx="14.5" cy="10" r="1.1" fill="COLOR" stroke="none"/><path d="M11 13.4h2"/>',
  comment: '<path d="M4 5h16v11H9l-5 4V5z"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 10.5V17"/><path d="M12 7.2v.2"/>',
  save: '<path d="M12 4v10"/><path d="M8 10.5l4 4 4-4"/><path d="M4 19h16"/>',
  trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6.5 7l1 13h9l1-13"/>',
  close: '<path d="M6 6l12 12"/><path d="M18 6L6 18"/>',
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  search: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/>',
  soundOn: '<path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/>',
  soundOff: '<path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 9.5l5 5"/><path d="M21.5 9.5l-5 5"/>',
  pin: '<path d="M12 3v6"/><rect x="9.6" y="9" width="4.8" height="6.4" rx="1"/>',
  bow: '<path d="M12 12L5 7v10l7-5z"/><path d="M12 12l7-5v10l-7-5z"/><circle cx="12" cy="12" r="1.6"/>',
  restore: '<path d="M4 10a8 8 0 1 1 2 6"/><path d="M4 4v6h6"/>',
  clip: '<rect x="5" y="4" width="14" height="17" rx="1.5"/><path d="M9 4V2.8h6V4"/><path d="M8.5 9h7"/><path d="M8.5 13h7"/>',
  play: '<path d="M8 5.5v13l11-6.5z" fill="COLOR" stroke="none"/>'
};

const payload = Object.freeze(paths);

function icon(name, color, width) {
  const c = color || '#3A3140';
  return svg((payload[name] || '').replace(/COLOR/g, c), c, width);
}

module.exports = { icon };