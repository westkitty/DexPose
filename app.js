const checklist = document.querySelector(".checklist");
const progress = document.querySelector(".progress");

if (checklist && progress) {
  const items = checklist.querySelectorAll('input[type="checkbox"]');

  function updateProgress() {
    const complete = Array.from(items).filter((item) => item.checked).length;
    progress.textContent = `${complete} of ${items.length} steps complete`;
  }

  checklist.addEventListener("change", updateProgress);
  window.addEventListener("pageshow", updateProgress);
  updateProgress();
}
