// Shared tokens for the existing Tailwind case studies.
if (window.tailwind) {
  const family = ['Pretendard', 'Noto Sans KR', 'system-ui', 'sans-serif'];
  tailwind.config = {
    theme: {
      extend: {
        colors: {
          'bg-primary': '#fffefa', 'bg-elevated': '#edf7f3', 'bg-grid': '#f7fbfa',
          'text-primary': '#143d38', 'text-secondary': '#35554f', 'text-muted': '#526d68',
          'accent-cyan': '#007772', 'accent-amber': '#ae432f',
          'success-green': '#14634c', 'danger-red': '#aa392b',
          'hairline': '#d8e4df', 'hairline-strong': '#b0cfc4'
        },
        fontFamily: { display: family, body: family, mono: family },
        maxWidth: { '7xl': '1124px' }
      }
    }
  };
}
