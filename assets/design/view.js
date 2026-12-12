(() => {
  const brand = document.querySelector('.brand .eyebrow');
  const paths = {
    acTile:"M3 18a10 10 0 1 1 18 0H3Zm7-11v8l6-4Z",
    clTile:"M9 14V5a3 3 0 1 1 6 0v9a5 5 0 1 1-6 0Zm3-5v9m6-12h3m-3 4h2",
    autoVerifyHome:"M4 4v16h16M7 14l4-4 3 3 6-7",
    autoLoggingHome:"M2 12h5l3-8 4 16 3-8h5",
    calibration:'M3 18a10 10 0 1 1 18 0H3Zm9-4 5-6M7 12H6m6-5v1',
    output:'M3 18h5V6h8v12h5',
    alarms:'M5 17h14l-2-4V9a5 5 0 0 0-10 0v4Zm5 3h4M12 4V2',
    'ao-launch':'M3 19h18M3 15C9 15 6 5 12 5s3 10 9 10',
    verification:'M4 4v16h16M7 14l4-4 3 3 6-7',
    testlog:'M2 12h5l3-8 4 16 3-8h5',
    archive:'M3 4h18v5H3Zm2 5v11h14V9m-10 4h6',
    nvm:'M12 2 2 12l10 10 10-10ZM2 12h20M12 2v20',
    inspect:'M5 5h14v14H5ZM9 9h6v6H9ZM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
    compare:'M3 8h17l-4-4M21 16H4l4 4',
    recovery:'M4 5v6h6M4 11a8 8 0 1 1 2 7'
  };
  function refreshTasks() {
    // Beta modules insert their buttons next to related actions. Move the
    // original nodes once per insertion so tab order follows the visible list.
    for (const grid of document.querySelectorAll('#gwPage0 .gw-task-grid')) {
      const beta = grid.querySelectorAll(':scope > .automation-marked');
      if (grid.querySelector(':scope > .automation-marked ~ .gw-choice:not(.automation-marked)')) {
        grid.append(...beta);
      }
    }
    for (const icon of document.querySelectorAll('.gw-task-grid .gw-choice-icon:not([data-drawn])')) {
      const button = icon.closest('button');
      if (button.classList.contains('gw-recovery-available')) continue;
      const path = paths[button.dataset.gwTask || (button.hasAttribute('data-sensor-compare') ? 'compare' : button.hasAttribute('data-ssc-recovery') ? 'recovery' : button.id)];
      if (!path) continue;
      icon.dataset.drawn = '1';
      icon.innerHTML = '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="'+path+'"/></svg>';
    }
  }
  window.addEventListener('load', () => {
    // The application handles chart colours and storage through its native dark
    // preset. Track the additional neutral palette independently.
    const picker = document.getElementById('settingsTheme');
    const key = 'chat-dark';
    const preference = 'elmos-ui-chat-dark-v1';
    const url = new URL(location.href);
    const requested = url.searchParams.get('theme') === key;
    let stored = false;
    try { stored = localStorage.getItem(preference) === '1' && picker.value === 'dark'; } catch {}
    const caption = brand.textContent;
    picker.add(new Option('ChatGPT Dark', key), picker.querySelector('option[value="dark"]'));
    let neutral = false;
    picker.addEventListener('change', () => {
      neutral = picker.value === key;
      if (neutral) picker.value = 'dark';
      document.documentElement.toggleAttribute('data-chat-dark', neutral);
    }, true);
    picker.addEventListener('change', () => {
      if (neutral) picker.value = key;
      brand.textContent = neutral ? caption + ' · ChatGPT Dark' : caption;
      try { localStorage.setItem(preference, neutral ? '1' : '0'); } catch {}
    });
    if (requested || stored) {
      picker.value = key;
      picker.dispatchEvent(new Event('change', {bubbles:true}));
      if (requested) {
        url.searchParams.delete('theme');
        history.replaceState(history.state, '', url);
      }
    }

    refreshTasks();
    const tasks = document.querySelector('.gw-task-groups');
    if (tasks) new MutationObserver(refreshTasks).observe(tasks,{childList:true,subtree:true});
  });
})();
