/**
 * Runs inside the web page (chrome.scripting.executeScript), so it must not use anything from outside
 * this function. Fills the code into the focused field, a one-time-code field, or a row of
 * one-character boxes. Returns "filled", "split" or "not-found".
 */
export function fillOtp(code) {
  const CODE_HINT = /otp|one.?time|code|token|verif|pin|2fa|mfa|passcode/i;
  const TEXT_TYPES = new Set(["", "text", "tel", "number", "password", "search"]);

  const isVisible = (element) => {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
  };
  const isUsable = (element) => element instanceof HTMLInputElement
    && TEXT_TYPES.has((element.getAttribute("type") || "").toLowerCase())
    && !element.disabled && !element.readOnly && isVisible(element);
  const describe = (element) => [element.name, element.id, element.placeholder, element.getAttribute("aria-label"), element.autocomplete].join(" ");

  // Uses the native setter so React, Vue and Angular notice the new value.
  const setValue = (element, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    element.focus();
    setter.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  };

  const inputs = [...document.querySelectorAll("input")].filter(isUsable);

  // A row of single-character boxes, one per digit.
  const splitBoxes = (start) => {
    const boxes = inputs.filter((input) => input.maxLength === 1);
    if (boxes.length < code.length) return null;
    const from = start ? Math.max(0, boxes.indexOf(start)) : 0;
    const row = boxes.slice(from, from + code.length);
    return row.length === code.length ? row : null;
  };

  const active = document.activeElement;
  if (isUsable(active) && active.maxLength === 1) {
    const row = splitBoxes(active);
    if (row) {
      row.forEach((box, index) => setValue(box, code[index]));
      return "split";
    }
  }
  const looksLikeCodeField = (input) => input.autocomplete === "one-time-code" || CODE_HINT.test(describe(input));
  const target = (isUsable(active) && looksLikeCodeField(active) ? active : null)
    || inputs.find((input) => input.autocomplete === "one-time-code")
    || inputs.find((input) => input.maxLength !== 1 && CODE_HINT.test(describe(input)))
    || (isUsable(active) && active.type !== "password" ? active : null);
  if (target) {
    setValue(target, code);
    return "filled";
  }

  const row = splitBoxes(null);
  if (row) {
    row.forEach((box, index) => setValue(box, code[index]));
    return "split";
  }
  return "not-found";
}
