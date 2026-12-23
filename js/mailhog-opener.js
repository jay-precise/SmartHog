(() => {
  "use strict";

  const PARAMETER = "mailhogOpenMessage";
  const params = new URLSearchParams(window.location.search);
  const messageId = params.get(PARAMETER);
  if (!messageId) return;

  let attempts = 0;
  const maxAttempts = 100;
  const retryDelay = 150;

  function clearOpenParameter() {
    const currentParams = new URLSearchParams(window.location.search);
    currentParams.delete(PARAMETER);
    const query = currentParams.toString();
    const cleanUrl = `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`;
    window.history.replaceState(window.history.state, "", cleanUrl);
  }

  function showNotice(message) {
    if (!document.body) return;
    const notice = document.createElement("div");
    notice.textContent = message;
    notice.setAttribute("role", "status");
    Object.assign(notice.style, {
      position: "fixed",
      zIndex: "2147483647",
      right: "18px",
      bottom: "18px",
      maxWidth: "360px",
      padding: "11px 14px",
      borderRadius: "7px",
      background: "#263446",
      color: "#fff",
      boxShadow: "0 4px 18px rgba(0,0,0,.22)",
      font: "13px/1.4 Arial, sans-serif"
    });
    document.body.appendChild(notice);
    window.setTimeout(() => notice.remove(), 6500);
  }

  function openMessage(scope) {
    // MailHog's own selectMessage method fetches the full message and renders
    // it in the normal preview pane, even when it is outside the first inbox page.
    // The empty Content keeps its template from failing until the message arrives.
    const placeholder = { ID: messageId, Content: { Headers: {}, Body: "" } };

    // MailHog sizes the preview only once, before the message is loaded. The HTML frame is
    // added after that, so without a second resize it stays at the browser default of 150px.
    const stopWatching = scope.$watch("preview", (preview) => {
      if (!preview || preview === placeholder) return;
      stopWatching();
      window.setTimeout(() => {
        // The preview is gone when the user already went back to the inbox.
        if (document.querySelector(".tab-content")) scope.resizePreview?.();
      }, 0);
    });

    scope.selectMessage(placeholder);
  }

  function attemptOpen() {
    attempts += 1;

    const angular = window.angular;
    const controllerElement = document.querySelector('[ng-controller="MailCtrl"]') || document.body;
    const scope = angular?.element?.(controllerElement)?.scope?.();

    if (scope && typeof scope.selectMessage === "function") {
      clearOpenParameter();
      // $apply makes AngularJS draw the preview pane before MailHog measures it.
      scope.$apply(() => {
        try {
          openMessage(scope);
        } catch (error) {
          showNotice("MailHog could not open this email. Try refreshing the inbox.");
        }
      });
      return;
    }

    if (attempts >= maxAttempts) {
      clearOpenParameter();
      showNotice("MailHog did not finish loading, so this email could not be opened automatically.");
      return;
    }

    window.setTimeout(attemptOpen, retryDelay);
  }

  attemptOpen();
})();
