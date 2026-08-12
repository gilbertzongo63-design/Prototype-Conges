// Fondu d'entrée systématique sur chaque page statique, et aide pour une
// sortie animée avant de naviguer vers une autre page (login -> app, etc.).
document.body.classList.add('page-enter');

function leavePage(url, delay) {
  document.body.classList.add('page-leave');
  setTimeout(() => { window.location.href = url; }, delay || 300);
}
