// === 가로 스크롤 영역 드래그 지원 ===
// .h-scroll 또는 [data-h-drag] 컨테이너를 마우스 클릭+드래그로 좌우 스크롤할 수 있게 한다.
// 터치는 브라우저 기본 동작이 이미 잘 되어 있어 건드리지 않음.
(function () {
  var scrollers = document.querySelectorAll(".h-scroll, [data-h-drag]");
  if (!scrollers.length) return;

  scrollers.forEach(function (el) {
    var isDown = false;
    var startX = 0;
    var startScroll = 0;
    var moved = false;
    var wheelTarget = el.scrollLeft;
    var wheelFrame = 0;
    var DRAG_THRESHOLD = 5; // px

    el.style.cursor = "grab";
    el.style.userSelect = "auto";

    el.querySelectorAll("img").forEach(function (img) {
      img.setAttribute("draggable", "false");
    });
    el.addEventListener("dragstart", function (e) { e.preventDefault(); });

    el.addEventListener("mousedown", function (e) {
      // 링크/버튼 내부 클릭은 그대로 두기 — 단, 드래그가 시작되면 클릭 차단
      if (e.target && e.target.tagName === "IMG") {
        e.preventDefault();
      }
      isDown = true;
      moved = false;
      startX = e.pageX - el.offsetLeft;
      startScroll = el.scrollLeft;
      wheelTarget = el.scrollLeft;
      if (wheelFrame) {
        window.cancelAnimationFrame(wheelFrame);
        wheelFrame = 0;
      }
      el.style.cursor = "grabbing";
    });

    function endDrag() {
      if (!isDown) return;
      isDown = false;
      wheelTarget = el.scrollLeft;
      el.style.cursor = "grab";
    }

    el.addEventListener("mouseleave", endDrag);
    el.addEventListener("mouseup", endDrag);

    el.addEventListener("mousemove", function (e) {
      if (!isDown) return;
      var x = e.pageX - el.offsetLeft;
      var walk = x - startX;
      if (Math.abs(walk) > DRAG_THRESHOLD) {
        moved = true;
        el.style.userSelect = "none";
      }
      el.scrollLeft = startScroll - walk;
      wheelTarget = el.scrollLeft;
    });

    // 드래그로 이동한 직후의 click 은 무효화 (figure 안의 a 태그가 의도치 않게 열리는 것 방지)
    el.addEventListener("click", function (e) {
      if (moved) {
        e.preventDefault();
        e.stopPropagation();
        moved = false;
      }
    }, true);

    el.addEventListener("scroll", function () {
      if (!wheelFrame && !isDown) {
        wheelTarget = el.scrollLeft;
      }
    });

    // 휠 수직 스크롤을 수평 스크롤로 매핑 (Shift 없이도 동작) — 데스크톱 편의성
    el.addEventListener("wheel", function (e) {
      var horizontalDelta = Math.abs(e.deltaX) >= Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (!horizontalDelta) return;

      var maxScroll = el.scrollWidth - el.clientWidth;
      if (maxScroll <= 0) return;
      if ((wheelTarget <= 0 && horizontalDelta < 0) || (wheelTarget >= maxScroll && horizontalDelta > 0)) {
        return;
      }

      wheelTarget = Math.max(0, Math.min(maxScroll, wheelTarget + horizontalDelta));

      if (!wheelFrame) {
        wheelFrame = window.requestAnimationFrame(function step() {
          var distance = wheelTarget - el.scrollLeft;

          if (Math.abs(distance) < 0.5) {
            el.scrollLeft = wheelTarget;
            wheelFrame = 0;
            return;
          }

          el.scrollLeft += distance * 0.28;
          wheelFrame = window.requestAnimationFrame(step);
        });
      }

      e.preventDefault();
    }, { passive: false });
  });
})();

// === 모바일 메뉴 ===
(function () {
  var roots = document.querySelectorAll("[data-mobile-menu-root]");
  if (!roots.length) return;

  roots.forEach(function (root) {
    var toggle = root.querySelector("[data-mobile-menu-toggle]");
    var close = root.querySelector("[data-mobile-menu-close]");
    var menu = root.querySelector("[data-mobile-menu]");

    if (!toggle || !menu) return;

    function openMenu() {
      menu.classList.remove("hidden");
      document.body.classList.add("menu-open");
      toggle.setAttribute("aria-expanded", "true");
      close.focus();
    }

    function closeMenu() {
      if (menu.classList.contains("hidden")) return;
      menu.classList.add("hidden");
      document.body.classList.remove("menu-open");
      toggle.setAttribute("aria-expanded", "false");
      toggle.focus({ preventScroll: true });
    }

    function toggleMenu() {
      if (menu.classList.contains("hidden")) {
        openMenu();
        return;
      }
      closeMenu();
    }

    toggle.addEventListener("click", toggleMenu);
    if (close) {
      close.addEventListener("click", closeMenu);
    }

    menu.addEventListener("keydown", function (event) {
      if (event.key !== "Tab") return;
      var links = menu.querySelectorAll("a");
      var last = links[links.length - 1];
      if (event.shiftKey && document.activeElement === close) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        close.focus();
      }
    });

    menu.querySelectorAll("a").forEach(function (link) {
      link.addEventListener("click", closeMenu);
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") {
        closeMenu();
      }
    });

    window.addEventListener("resize", function () {
      if (window.innerWidth >= 768) {
        closeMenu();
      }
    });
  });
})();

// === 포트폴리오 방문 추적 ===
(function () {
  var endpoint = "https://semirain.synology.me/track";
  var productionHost = "darkhtk.github.io";
  var params = new URLSearchParams(window.location.search || "");
  var debug = params.get("tracker_debug") === "1";
  var force = params.get("tracker_force") === "1";

  if (!force && window.location.hostname !== productionHost) return;

  var storageKey = "portfolio_tracker_visitor_id";
  var excludeKey = "portfolio_tracker_exclude";
  var testId = params.get("tracker_test") || "";
  var trackedPath = "/portfolio";
  var sessionKey = [
    "portfolio_tracker_sent_v2",
    trackedPath,
    testId
  ].join(":");

  function log() {
    if (!debug || !window.console) return;
    console.log.apply(console, ["[portfolio-tracker]"].concat([].slice.call(arguments)));
  }

  if (params.get("tracker_exclude") === "1") {
    window.localStorage.setItem(excludeKey, "true");
    log("현재 브라우저 추적 제외");
    return;
  }

  if (params.get("tracker_exclude") === "0") {
    window.localStorage.removeItem(excludeKey);
    log("현재 브라우저 추적 재개");
  }

  if (window.localStorage.getItem(excludeKey) === "true") {
    log("건너뜀: 현재 브라우저가 제외됨");
    return;
  }

  if (window.sessionStorage.getItem(sessionKey) === "1") {
    log("건너뜀: 이 세션에서 이미 전송됨");
    return;
  }

  function getVisitorId() {
    var visitorId = window.localStorage.getItem(storageKey);
    if (visitorId) return visitorId;
    visitorId = window.crypto && window.crypto.randomUUID
      ? window.crypto.randomUUID()
      : "visitor-" + Date.now() + "-" + Math.random().toString(16).slice(2);
    window.localStorage.setItem(storageKey, visitorId);
    return visitorId;
  }

  function makePayload(reason) {
    return {
      path: trackedPath,
      title: "Portfolio",
      referrer: document.referrer || "",
      visitorId: getVisitorId(),
      screen: window.screen ? window.screen.width + "x" + window.screen.height : "",
      language: navigator.language || "",
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "",
      testId: testId,
      reason: reason || "페이지 로드",
      clientVersion: "site-v2"
    };
  }

  function markSent() {
    window.sessionStorage.setItem(sessionKey, "1");
  }

  function send(reason) {
    if (window.sessionStorage.getItem(sessionKey) === "1") return Promise.resolve();
    var payload = makePayload(reason);
    log("전송 중", payload);

    return window.fetch(endpoint, {
      method: "POST",
      mode: "cors",
      credentials: "omit",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }).then(function (response) {
      if (!response.ok) {
        throw new Error("HTTP " + response.status);
      }
      return response.json().catch(function () { return { ok: true }; });
    }).then(function (body) {
      if (!body || body.ok !== true) {
        throw new Error("추적 서버가 요청을 거부함");
      }
      markSent();
      log("기록 완료", body);
    }).catch(function (error) {
      log("기록 실패", error && error.message ? error.message : error);
    });
  }

  function schedule() {
    window.setTimeout(function () { send("페이지 로드"); }, 400);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", schedule, { once: true });
  } else {
    schedule();
  }

  window.PORTFOLIO_TRACKER = {
    send: send,
    getVisitorId: function () { return window.localStorage.getItem(storageKey); },
    excludeThisBrowser: function () { window.localStorage.setItem(excludeKey, "true"); },
    includeThisBrowser: function () { window.localStorage.removeItem(excludeKey); }
  };
})();

// === Engineering 페이지 — Overview / Deep 모드 토글 ===
// head 인라인 스크립트가 flash 방지용으로 html[data-eng-mode] 를 먼저 설정한다.
// 여기서는 버튼 표시 동기화 + 클릭 처리 + localStorage 저장만 담당.
(function () {
  var group = document.querySelector("[data-mode-toggle]");
  if (!group) return;

  var STORAGE_KEY = "eng-mode";
  var buttons = group.querySelectorAll("button[data-mode]");

  function apply(mode) {
    document.documentElement.setAttribute("data-eng-mode", mode);
    buttons.forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.getAttribute("data-mode") === mode));
    });
    try { window.localStorage.setItem(STORAGE_KEY, mode); } catch (e) {}
  }

  apply(document.documentElement.getAttribute("data-eng-mode") || "overview");

  buttons.forEach(function (b) {
    b.addEventListener("click", function () { apply(b.getAttribute("data-mode")); });
  });
})();
