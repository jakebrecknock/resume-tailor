// Applies the saved Paper/Graphite theme before the page paints (shared with jakebrecknock.com).
try { document.documentElement.dataset.theme = localStorage.getItem("jb-theme") || "dark"; } catch (e) {}
