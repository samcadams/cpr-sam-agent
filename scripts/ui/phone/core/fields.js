/*
 * Keeping what the user is doing in a page's fields across redraws. Installed onto AgentPhone (core/pages.js).
 *
 * A redraw of the same page puts back what the user typed, ticked or picked in its plain fields, and the
 * focus and caret. Plain fields are the ones no page tracks itself (no `input`/`change` handler in a page's
 * `inputs`): the message box, searches and the like keep their own drafts and draw them. A click on an
 * action (other than a dropdown's) submits or cancels what's typed, so it forgets them. A <details> the
 * user opened or closed stays that way too (pages that keep their sections' state draw it the same anyway).
 */

const CONTROLS = "input, textarea, select";
const ROW_ID = /^(id|key)$|(Id|Key)$/;

/**
 * A field's identity across redraws: its own name and data-*, and its row's (the nearest element above
 * it with a data-*-id or data-key). A radio button is also its value.
 */
function fieldKey(el) {
  const own = [...el.attributes]
    .filter(a => a.name === "name" || a.name.startsWith("data-") || (a.name === "value" && el.type === "radio"))
    .map(a => `${a.name}=${a.value}`);
  return `${el.localName}|${own.join()}|${rowId(el)}`;
}

/** The ids of the row an element is in: the nearest element above it with a data-*-id or data-key. */
export function rowId(el) {
  let row = el.parentElement;
  while (row && !row.classList.contains("window-content") && !Object.keys(row.dataset).some(k => ROW_ID.test(k))) row = row.parentElement;
  return row?.classList.contains("window-content") ? "" : Object.entries(row?.dataset ?? {}).filter(([k]) => ROW_ID.test(k)).join();
}

/** The page's fields (or <details>) by identity, with a count for ones that share one. */
function fieldsOf(root, selector = CONTROLS) {
  const seen = new Map();
  return [...root.querySelectorAll(selector)].map(el => {
    const key = fieldKey(el);
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    return { el, id: `${key}#${n}` };
  });
}

export const methods = {
  /** A field the user changed that no page tracks (see activateListeners). */
  _fieldTouched(el) {
    if (!this._ownFields.has(el)) this._touched.add(el);
  },

  /** Typed, ticked and picked values, and the focus, from the page about to be replaced (see _replaceHTML). */
  _keepFields() {
    const root = this.element?.[0];
    if (!root) return null;
    const active = document.activeElement;
    const kept = { key: this._shownKey, values: new Map(), focus: null, open: new Map() };
    for (const { el, id } of fieldsOf(root)) {
      if (this._touched.has(el)) kept.values.set(id, el.type === "checkbox" || el.type === "radio" ? { checked: el.checked } : { value: el.value });
      if (el === active) kept.focus = { id, start: el.selectionStart, end: el.selectionEnd, scroll: el.scrollTop };
    }
    for (const { el, id } of fieldsOf(root, "details")) if (this._toggled.has(el)) kept.open.set(id, el.open);
    return kept;
  },

  /** Put the kept values back in the new draw of the same page; another page starts clean. */
  _restoreFields(kept) {
    this._touched = new Set();
    this._toggled = new Set();
    const root = this.element?.[0];
    if (!root || kept?.key !== this._pageKey) {
      this._keptFocus = null;
      return;
    }
    for (const { el, id } of fieldsOf(root)) {
      const was = kept.values.get(id);
      if (!was || this._ownFields.has(el)) continue;
      if ("checked" in was) el.checked = was.checked;
      else if (el.type !== "file") el.value = was.value;
      this._touched.add(el);
    }
    for (const { el, id } of fieldsOf(root, "details")) {
      if (!kept.open.has(id)) continue;
      el.open = kept.open.get(id);
      this._toggled.add(el);
    }
    this._keptFocus = kept.focus;
  },

  /** Focus the field that had it, with its caret where it was (unless the user has moved on). */
  _refocusField(html) {
    const was = this._keptFocus;
    this._keptFocus = null;
    const active = document.activeElement;
    if (!was || (active && active !== document.body && !html.contains(active))) return;
    const el = fieldsOf(html).find(f => f.id === was.id)?.el;
    if (!el || el.disabled) return;
    el.focus({ preventScroll: true });
    if (was.start != null && el.selectionStart != null) el.setSelectionRange(was.start, was.end);
    el.scrollTop = was.scroll;
  }
};
