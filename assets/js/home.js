(() => {
  const stories = document.querySelectorAll('[data-story]');
  const projects = document.querySelectorAll('[data-project]');
  const panels = document.querySelectorAll('[data-album-panel]');
  const platforms = document.querySelectorAll('[data-platform]');

  function selectProject(key, fromUser = false) {
    const changed = Array.from(projects).some(button =>
      button.dataset.project === key && button.getAttribute('aria-pressed') !== 'true'
    );
    projects.forEach(button => button.setAttribute('aria-pressed', button.dataset.project === key));
    panels.forEach(panel => { panel.hidden = panel.dataset.albumPanel !== key; });
    if (fromUser && changed) {
      document.dispatchEvent(new CustomEvent('portfolio:album-select', { detail: key }));
    }
  }

  function showStory() {
    const story = Array.from(stories).find(node => '#' + node.id === location.hash);
    if (story) {
      story.open = true;
      selectProject(story.dataset.story);
    }
  }

  stories.forEach(story => {
    story.addEventListener('toggle', () => {
      if (story.open) selectProject(story.dataset.story, true);
    });
  });
  projects.forEach(button => {
    button.addEventListener('click', () => selectProject(button.dataset.project, true));
  });
  document.querySelectorAll('[data-jump]').forEach(link => {
    link.addEventListener('click', () => selectProject(link.dataset.jump, true));
  });
  platforms.forEach(button => {
    button.addEventListener('click', () => {
      const key = button.dataset.platform;
      platforms.forEach(other => other.setAttribute('aria-pressed', other === button));
      button.closest('[data-album-panel]').querySelectorAll('[data-platform-panel]').forEach(panel => {
        panel.hidden = panel.dataset.platformPanel !== key;
      });
      document.querySelector('[data-store-status]').hidden = key !== '0';
    });
  });
  window.addEventListener('hashchange', showStory);
  showStory();
})();
