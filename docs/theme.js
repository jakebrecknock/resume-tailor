// Applies the saved light/dark choice before the page paints. With no choice saved, follows the device.
try {
  var t = localStorage.getItem("rt-theme");
  if (t !== "light" && t !== "dark") t = window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  document.documentElement.dataset.theme = t;
} catch (e) {}
