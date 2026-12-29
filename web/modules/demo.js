// The demo on the website: the whole app with made-up people, in which nobody can enter anything.
//
// scripts/demo.py makes it: a copy of the app in which the next line says "true". Then store.js keeps the
// return as it is, closeBox() closes every box, and packet.js marks every page of a PDF. The line is here
// and not in the first page, because a browser can still have the first page of an older version.

export const demo = false;

/**
 * Closes a box, a choice or a file button, whichever page draws it. app.js hands every new element to this.
 * A choice that changes only what is shown, and nothing on the return, says so with `data-view`.
 */
export function closeBox({ type, props }) {
  if (!["input", "select", "textarea"].includes(type) || props["data-view"]) return;
  // What stands in a box for text can still be read and copied. The others have no such state.
  const text = type === "textarea" || (type === "input" && !["checkbox", "radio", "file"].includes(props.type));
  props[text ? "readonly" : "disabled"] = true;
  // Safari still offers the suggestions of a closed box, and puts the chosen one into it.
  delete props.list;
}
