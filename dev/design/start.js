// Keep the original parser order and URLs of all modules, including firmware assets.
// No production entry point loads this file.
(async () => {
  const prefix = 'elmos-design-v1:';
  function scoped(storage) {
    const keys = () => Object.keys(storage).filter(key => key.startsWith(prefix));
    return {
      get length() { return keys().length; },
      key(i) { return keys()[i]?.slice(prefix.length) ?? null; },
      getItem(key) { return storage.getItem(prefix + key); },
      setItem(key, value) { storage.setItem(prefix + key, value); },
      removeItem(key) { storage.removeItem(prefix + key); },
      clear() { keys().forEach(key => storage.removeItem(key)); }
    };
  }
  for (const name of ['localStorage', 'sessionStorage']) {
    Object.defineProperty(window, name, {value: scoped(window[name])});
  }
  const db = window.indexedDB;
  for (const method of ['open', 'deleteDatabase']) {
    const call = db[method].bind(db);
    db[method] = (name, ...args) => call(prefix + name, ...args);
  }
  const response = await fetch('./index.html', {cache:'no-store'});
  if (!response.ok) throw Error(response.status);
  const html = await response.text();
  if (!html.includes('id="newFeaturesLinks"') || !html.includes('</head>')) throw Error('Layout');
  document.open();
  // The shared design is now standard. Old preview bookmarks retain isolated storage.
  if (localStorage.getItem('chat-dark') === '1' && localStorage.getItem('elmos-ui-chat-dark-v1') === null) {
    localStorage.setItem('elmos-ui-chat-dark-v1', '1');
  }
  document.write(html.replace('E703.11 · PSSC · v', 'E703.11 · DEV · v'));
  document.close();
})().catch(() => {
  document.getElementById('loading').textContent = 'Design DEV konnte nicht geladen werden. Bitte Browser-Speicher und Verbindung prüfen und neu laden.';
});
