(function () {
  "use strict";
  var roots = Array.from(document.querySelectorAll("[data-case-gallery]"));
  if (!roots.length) return;
  var ko = document.documentElement.lang === "ko";
  var labels = ko ? {
    previous: "이전 화면", next: "다음 화면", close: "닫기",
    zoom: "원본 크기로 확대", fit: "화면에 맞추기", original: "원본 이미지 열기",
    viewer: "프로젝트 화면 확대", select: "화면 선택"
  } : {
    previous: "Previous screen", next: "Next screen", close: "Close",
    zoom: "Zoom to original size", fit: "Fit to screen", original: "Open original image",
    viewer: "Project screenshot viewer", select: "Select a screen"
  };
  var reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var groups = [];
  var viewer = null;
  var selectedGroup = null;
  var selectedIndex = 0;
  var returnFocus = null;

  function iconButton(symbol, label) {
    var button = document.createElement("button");
    button.type = "button";
    button.className = "case-icon";
    button.title = label;
    button.setAttribute("aria-label", label);
    var icon = document.createElement("span");
    icon.className = "material-symbols-outlined";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = symbol;
    button.appendChild(icon);
    return button;
  }

  function moveTo(group, index) {
    index = Math.max(0, Math.min(index, group.items.length - 1));
    var target = group.items[index].figure;
    group.track.scrollTo({
      left: target.offsetLeft - group.items[0].figure.offsetLeft,
      behavior: reduced ? "auto" : "smooth"
    });
  }

  roots.forEach(function (root) {
    var track = root.querySelector("[data-gallery-track]");
    if (!track) return;
    var figures = Array.from(track.querySelectorAll("figure"));
    var items = figures.map(function (figure) {
      var link = figure.querySelector("a[data-capture-open]");
      var image = link && link.querySelector("img");
      var heading = figure.querySelector("h3");
      var caption = figure.querySelector("figcaption p");
      if (!link || !image) return null;
      return { figure: figure, link: link, image: image,
        title: heading ? heading.textContent.trim() : image.alt,
        caption: caption ? caption.textContent.trim() : image.alt };
    }).filter(Boolean);
    if (!items.length) return;
    var group = { root: root, track: track, items: items, index: 0, thumbs: [] };
    groups.push(group);
    var toolbar = document.createElement("div");
    toolbar.className = "case-gallery__toolbar";
    var count = document.createElement("span");
    count.className = "case-gallery__count";
    count.setAttribute("aria-live", "polite");
    var buttons = document.createElement("div");
    buttons.className = "case-gallery__buttons";
    var previous = iconButton("chevron_left", labels.previous);
    var next = iconButton("chevron_right", labels.next);
    previous.addEventListener("click", function () { moveTo(group, group.index - 1); });
    next.addEventListener("click", function () { moveTo(group, group.index + 1); });
    buttons.append(previous, next);
    toolbar.append(count, buttons);
    var thumbs = document.createElement("div");
    thumbs.className = "case-gallery__thumbs";
    thumbs.setAttribute("role", "group");
    thumbs.setAttribute("aria-label", labels.select);
    items.forEach(function (item, index) {
      var thumb = document.createElement("button");
      thumb.type = "button";
      thumb.className = "case-gallery__thumb";
      thumb.title = item.title;
      thumb.setAttribute("aria-label", item.title);
      var image = document.createElement("img");
      image.src = item.image.src;
      image.alt = "";
      image.loading = "lazy";
      var text = document.createElement("span");
      text.textContent = item.title;
      thumb.append(image, text);
      thumb.addEventListener("click", function () { moveTo(group, index); });
      thumbs.appendChild(thumb);
      group.thumbs.push(thumb);
      item.link.addEventListener("click", function (event) {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        if (typeof HTMLDialogElement === "undefined" || typeof HTMLDialogElement.prototype.showModal !== "function") return;
        event.preventDefault();
        openViewer(group, index, item.link);
      });
    });
    if (items.length > 1) root.append(toolbar, thumbs);
    function update() {
      var start = items[0].figure.offsetLeft;
      var distances = items.map(function (item) {
        return Math.abs(item.figure.offsetLeft - start - track.scrollLeft);
      });
      group.index = distances.indexOf(Math.min.apply(Math, distances));
      count.textContent = (group.index + 1) + " / " + items.length;
      previous.disabled = group.index === 0;
      next.disabled = group.index === items.length - 1;
      group.thumbs.forEach(function (thumb, index) {
        thumb.setAttribute("aria-current", String(index === group.index));
      });
    }
    var frame = 0;
    track.addEventListener("scroll", function () {
      if (frame) return;
      frame = window.requestAnimationFrame(function () { frame = 0; update(); });
    }, { passive: true });
    function resize() {
      var index = group.index;
      if (root.classList.contains("case-gallery--mobile")) {
        var gap = parseFloat(window.getComputedStyle(track).columnGap) || 0;
        var space = Math.max(0, track.clientWidth - items[items.length - 1].figure.getBoundingClientRect().width - gap);
        track.style.setProperty("--gallery-end-space", space + "px");
      }
      track.scrollLeft = items[index].figure.offsetLeft - items[0].figure.offsetLeft;
      update();
    }
    window.addEventListener("resize", resize);
    resize();
  });

  function ensureViewer() {
    if (viewer) return;
    var dialog = document.createElement("dialog");
    dialog.className = "capture-viewer";
    dialog.setAttribute("aria-label", labels.viewer);
    var toolbar = document.createElement("div");
    toolbar.className = "capture-viewer__toolbar";
    var title = document.createElement("h2");
    title.className = "capture-viewer__title";
    var tools = document.createElement("div");
    tools.className = "capture-viewer__tools";
    var zoom = iconButton("zoom_in", labels.zoom);
    zoom.setAttribute("aria-pressed", "false");
    var original = document.createElement("a");
    original.className = "case-icon";
    original.title = labels.original;
    original.setAttribute("aria-label", labels.original);
    original.target = "_blank";
    original.rel = "noopener noreferrer";
    var originalIcon = document.createElement("span");
    originalIcon.className = "material-symbols-outlined";
    originalIcon.setAttribute("aria-hidden", "true");
    originalIcon.textContent = "open_in_new";
    original.appendChild(originalIcon);
    var close = iconButton("close", labels.close);
    close.addEventListener("click", function () { dialog.close(); });
    tools.append(zoom, original, close);
    toolbar.append(title, tools);
    var stage = document.createElement("div");
    stage.className = "capture-viewer__stage";
    var image = document.createElement("img");
    stage.appendChild(image);
    var footer = document.createElement("div");
    footer.className = "capture-viewer__footer";
    var previous = iconButton("chevron_left", labels.previous);
    var next = iconButton("chevron_right", labels.next);
    var caption = document.createElement("p");
    caption.className = "capture-viewer__caption";
    footer.append(previous, caption, next);
    dialog.append(toolbar, stage, footer);
    document.body.appendChild(dialog);
    viewer = { dialog: dialog, title: title, stage: stage, image: image,
      caption: caption, previous: previous, next: next, original: original, zoom: zoom, close: close };
    previous.addEventListener("click", function () { selectImage(selectedIndex - 1); });
    next.addEventListener("click", function () { selectImage(selectedIndex + 1); });
    zoom.addEventListener("click", function () {
      var expanded = stage.classList.toggle("is-zoomed");
      zoom.setAttribute("aria-pressed", String(expanded));
      zoom.title = expanded ? labels.fit : labels.zoom;
      zoom.setAttribute("aria-label", zoom.title);
      zoom.firstElementChild.textContent = expanded ? "fit_screen" : "zoom_in";
    });
    dialog.addEventListener("keydown", function (event) {
      if (event.key === "ArrowLeft") { event.preventDefault(); selectImage(selectedIndex - 1); }
      if (event.key === "ArrowRight") { event.preventDefault(); selectImage(selectedIndex + 1); }
    });
    dialog.addEventListener("click", function (event) {
      if (event.target !== dialog) return;
      var rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
    });
    dialog.addEventListener("close", function () {
      document.documentElement.classList.remove("capture-viewer-open");
      if (selectedGroup) {
        var item = selectedGroup.items[selectedIndex];
        selectedGroup.track.scrollLeft = item.figure.offsetLeft - selectedGroup.items[0].figure.offsetLeft;
        returnFocus = item.link;
      }
      if (returnFocus && returnFocus.isConnected) returnFocus.focus({ preventScroll: true });
    });
  }

  function selectImage(index) {
    if (!selectedGroup || index < 0 || index >= selectedGroup.items.length) return;
    selectedIndex = index;
    var item = selectedGroup.items[index];
    viewer.title.textContent = item.title + " (" + (index + 1) + " / " + selectedGroup.items.length + ")";
    viewer.image.src = item.link.href;
    viewer.image.alt = item.image.alt;
    viewer.caption.textContent = item.caption;
    viewer.original.href = item.link.href;
    viewer.previous.disabled = index === 0;
    viewer.next.disabled = index === selectedGroup.items.length - 1;
    viewer.stage.classList.remove("is-zoomed");
    viewer.stage.scrollTo(0, 0);
    viewer.zoom.setAttribute("aria-pressed", "false");
    viewer.zoom.title = labels.zoom;
    viewer.zoom.setAttribute("aria-label", labels.zoom);
    viewer.zoom.firstElementChild.textContent = "zoom_in";
  }

  function openViewer(group, index, trigger) {
    ensureViewer();
    selectedGroup = group;
    returnFocus = trigger;
    selectImage(index);
    viewer.dialog.showModal();
    document.documentElement.classList.add("capture-viewer-open");
    viewer.close.focus();
  }
})();
