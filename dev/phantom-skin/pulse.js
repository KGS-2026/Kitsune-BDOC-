// Pass a positioned container, or give a static wrapper .bd-host.
function pulseBrackets(el) {
  const previous = el.querySelector(':scope > .bd-brackets');
  if (previous) previous.remove();
  const corners = document.createElement('span');
  corners.className = 'bd-brackets';
  corners.setAttribute('aria-hidden', 'true');
  el.append(corners);
  // CSS handles live changes to prefers-reduced-motion.
  return () => corners.remove();
}
