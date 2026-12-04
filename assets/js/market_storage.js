(() => {
  const page = document.querySelector(".storage");
  const source = page.querySelector("#storage-source");
  const view = page.querySelector("#storage-view");
  function refresh() {
    let count = 0;
    for (const section of page.querySelectorAll("[data-section]")) {
      let visible = 0;
      for (const row of section.querySelectorAll("[data-sources]")) {
        row.hidden = (view.value && view.value !== section.dataset.section) ||
          (source.value && !row.dataset.sources.split(" ").includes(source.value));
        if (!row.hidden) visible++;
      }
      section.hidden = visible === 0;
      count += visible;
    }
    page.querySelector("#storage-count").textContent = count + (count === 1 ? " Eintrag" : " Einträge");
    page.querySelector("#storage-empty").hidden = count > 0;
  }
  source.addEventListener("change", refresh);
  view.addEventListener("change", refresh);
  page.querySelector(".storage-controls").hidden = false;
  refresh();
})();
