// Rad-Symbole für Team-Logos (Auswahl in web/views/ui.js, gespeichert als „sym:<Name>:<Farbe>“ in managers.logo)
// Linien im 24er-Raster wie im App-Logo (offener Kopf, gleiche Strichstärke); Namen nur Kleinbuchstaben (höchstens 12), wie set_team_logo sie prüft
export const SPORT_LOGOS = {
  rad: '<circle cx="5" cy="17" r="3.8"/><circle cx="19" cy="17" r="3.8"/><path d="M5 17 L9.5 11 L16.5 11 L19 17 M9.5 11 L12.5 17 L5 17 M16.5 11 L16 8.6 L18 8.2"/><circle cx="15.2" cy="3.6" r="2.1"/><path d="M9.4 9 L14.4 6.6 L17.6 8.6 M9.4 9 L13.4 12 L12.6 16.6"/>',
  anstieg: '<path d="M1 23 23 12"/><g transform="rotate(-27 12 15) translate(1 -2.4) scale(.86)"><circle cx="5" cy="17" r="3.8"/><circle cx="19" cy="17" r="3.8"/><path d="M5 17 L9.5 11 L16.5 11 L19 17 M9.5 11 L12.5 17 L5 17 M16.5 11 L16 8.6 L18 8.2"/><circle cx="15.2" cy="3.6" r="2.1"/><path d="M9.4 9 L14.4 6.6 L17.6 8.6 M9.4 9 L13.4 12 L12.6 16.6"/></g>',
  jubel: '<circle cx="5" cy="17" r="3.8"/><circle cx="19" cy="17" r="3.8"/><path d="M5 17 L9.5 11 L16.5 11 L19 17 M9.5 11 L12.5 17 L5 17 M16.5 11 L16 8.6 L18 8.2"/><circle cx="12.4" cy="4.2" r="2.1"/><path d="M10.4 10.4 L12 7 M12 7.4 L9.2 4.4 L8.8 1.6 M12 7.4 L15 4.4 L15.6 1.6 M10.4 10.4 L13.6 13 L12.6 16.6"/>',
  bergtrikot: '<path fill="currentColor" d="M8 3h8l5 4-3 3-2-1v12H8V9l-2 1-3-3z"/><g fill="#e0242b" stroke="none"><circle cx="10" cy="7.5" r="1.15"/><circle cx="14" cy="7.5" r="1.15"/><circle cx="12" cy="10.5" r="1.15"/><circle cx="9.5" cy="13.5" r="1.15"/><circle cx="14.5" cy="13.5" r="1.15"/><circle cx="12" cy="16.5" r="1.15"/><circle cx="9.5" cy="19" r="1.15"/><circle cx="14.5" cy="19" r="1.15"/><circle cx="5.5" cy="7.2" r="1.15"/><circle cx="18.5" cy="7.2" r="1.15"/></g>',   // Bergtrikot: weiß mit roten Punkten
  trikot: '<path d="M8 3h8l5 4-3 3-2-1v12H8V9l-2 1-3-3z"/><path d="M8 13h8"/>',
  helm: '<path d="M3 16a9 8 0 0 1 18 0z"/><path d="M3 16h18M9 9l1.5 7M14.5 8.5 15 16"/>',
  zahnrad: '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>',
  flasche: '<path d="M10 2h4M10.5 2v3L9 8v13h6V8l-1.5-3V2M9 12h6M9 16h6"/>',
  pass: '<path d="M2 20 8 10l4 5 3-4 7 9z"/><path d="M8 10V4l4 2-4 2"/>',
  sprint: '<circle cx="6.5" cy="17" r="3.8"/><circle cx="20.5" cy="17" r="3.8"/><path d="M6.5 17 L11.0 11 L18.0 11 L20.5 17 M11.0 11 L14.0 17 L6.5 17 M18.0 11 L17.5 8.6 L19.5 8.2"/><circle cx="17.6" cy="6.6" r="2.1"/><path d="M10.6 9.6 L16 8.4 L19.2 9.6 M10.6 9.6 L14.6 12.6 L13.8 16.6"/><path d="M0.8 9h4M0.8 12.5h3"/>',
  stoppuhr: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M10 2h4M12 2v3"/>',
  zielflagge: '<path d="M4 22V3"/><path d="M4 3h16v10H4M4 8h16M8 3v10M12 3v10M16 3v10"/>',
};
