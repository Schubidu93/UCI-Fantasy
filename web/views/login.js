// Anmeldung per E-Mail-Link oder Passwort (Supabase Auth).
import { html, useRef, useState } from '../vendor/preact-htm.js';
import { Msg, sb, useAction } from '../lib.js';
import { SPORT } from '../sport/index.js';

export function Login() {
  const dialog = useRef(null);
  const invited = !!sessionStorage.getItem('joinAfterLogin');
  const [mode, setMode] = useState('login');   // login | signup | magic
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const a = useAction();
  const redirect = location.origin + location.pathname;

  const submit = (e) => {
    e.preventDefault();
    a.run(async () => {
      if (mode === 'login') {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw new Error(error.message === 'Invalid login credentials' ? 'E-Mail oder Passwort falsch.' : error.message);
      } else if (mode === 'signup') {
        const { data, error } = await sb.auth.signUp({
          email, password, options: { data: { display_name: name || email.split('@')[0] }, emailRedirectTo: redirect },
        });
        if (error) throw new Error(error.message);
        if (!data.session) a.setMsg({ ok: true, text: 'Fast geschafft: Bitte bestätige die E-Mail, die wir dir geschickt haben.' });
      } else {
        const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: redirect } });
        if (error) throw new Error(error.message);
        a.setMsg({ ok: true, text: 'Link verschickt – schau in dein Postfach.' });
      }
    });
  };

  const open = (next) => {
    setMode(next);
    a.setMsg(null);
    if (!dialog.current.open) dialog.current.showModal();
  };

  if (location.hash === '#/impressum' || location.hash === '#/agb') {
    const legal = location.hash === '#/impressum';
    return html`<main class="welcome legal-page">
      <header><a class="brand" href="#/"><img src="logo.svg" alt="" class="logo-img" /> ${SPORT.app}</a><a href="#/">Zur Startseite</a></header>
      <article class="card legal-card"><h1>${legal ? 'Impressum' : 'AGB'}</h1>
        <p>Diese Angaben müssen vor dem öffentlichen Start ergänzt werden.</p>
        <p class="muted">${legal ? 'Betreiber, ladungsfähige Anschrift und Kontaktmöglichkeit eintragen.' : 'Verbindliche Nutzungsbedingungen für Liga, Draft, Transfers und Wertung eintragen.'}</p>
      </article>
    </main>`;
  }

  return html`<main class="landing"><div class="welcome">
    <header>
      <div class="brand"><img src="logo.svg" alt="" class="logo-img" /> ${SPORT.app}</div>
      <button class="ghost" onClick=${() => open('login')}>Anmelden</button>
    </header>
    <section>
      <h1>${SPORT.welcomeTitle}<br /><span>${SPORT.welcomeAccent}</span></h1>
      <p>${invited ? 'Du wurdest in eine Liga eingeladen. Melde dich an oder erstelle ein Konto, um beizutreten.' : SPORT.welcomeText}</p>
      <button class="primary" onClick=${() => open('signup')}>Registrieren
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 12h17m-7-7 7 7-7 7"/></svg>
      </button>
    </section>
    <dialog ref=${dialog} aria-labelledby="auth-title">
      <div class="row between">
        <h2 id="auth-title">${mode === 'signup' ? 'Registrieren' : mode === 'magic' ? 'Magic Link' : 'Anmelden'}</h2>
        <button class="ghost" aria-label="Schließen" onClick=${() => dialog.current.close()}>×</button>
      </div>
      <button type="button" class="google" disabled=${a.busy}
        onClick=${() => a.run(async () => {
          const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: redirect } });
          if (error) throw new Error(error.message);
        })}>
        <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
        Mit Google anmelden</button>
      <div class="divider"><span>oder mit E-Mail</span></div>
      <form onSubmit=${submit} class="stack">
        ${mode === 'signup' && html`<label>Name<input value=${name} onInput=${(e) => setName(e.target.value)} autocomplete="nickname" /></label>`}
        <label>E-Mail<input type="email" required value=${email} onInput=${(e) => setEmail(e.target.value)} autocomplete="email" /></label>
        ${mode !== 'magic' && html`<label>Passwort<input type="password" required minlength="6" value=${password}
            onInput=${(e) => setPassword(e.target.value)} autocomplete=${mode === 'signup' ? 'new-password' : 'current-password'} /></label>`}
        <button class="primary" disabled=${a.busy}>
          ${mode === 'login' ? 'Anmelden' : mode === 'signup' ? 'Konto anlegen' : 'Link schicken'}
        </button>
        <${Msg} msg=${a.msg} />
      </form>
      <div class="auth-options">
        ${mode === 'login' && html`<button onClick=${() => open('magic')}>Ohne Passwort per Magic Link</button>`}
        <button onClick=${() => open(mode === 'login' ? 'signup' : 'login')}>
          ${mode === 'login' ? 'Neues Konto erstellen' : 'Zur Anmeldung'}
        </button>
      </div>
    </dialog>
    </div>
    <section class="welcome-details" aria-labelledby="unique-title">
      <h2 id="unique-title">Jeder Profi fährt<br /><span>für genau ein Team.</span></h2>
      <p>Ihr wollt beide denselben Sprinter? Wer ihn im Draft holt, hat ihn in eurer Liga exklusiv. Brauchst du vor der Tour noch einen Kletterer, kannst du einen freien Fahrer verpflichten oder einen Tausch anbieten.</p>
    </section>
    <section class="welcome-details welcome-guide" aria-labelledby="guide-title">
      <h2 id="guide-title">So spielt <span>ihr.</span></h2>
      <ol class="welcome-steps">
        <li><h3>Liga gründen</h3><p>Lade Freunde ein oder tritt per Link bei. Ihr legt fest, welche Rennen zu euren Spieltagen gehören.</p></li>
        <li><h3>Team aufbauen</h3><p>Beim Draft wählt ihr reihum eure Profis aus oder bietet bei einer Auktion um die Wette.</p></li>
        <li><h3>Punkte sammeln</h3><p>Die UCI-Punkte aus den Rennen zählen für eure Tabelle. Je nach Liga punktet dein ganzer Kader oder deine Aufstellung.</p></li>
      </ol>
    </section>
    <footer class="welcome-footer"><nav aria-label="Rechtliches"><a href="#/impressum">Impressum</a><a href="#/agb">AGB</a></nav></footer>
  </main>`;
}
