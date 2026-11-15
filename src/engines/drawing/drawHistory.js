// An entry remembers the whole item list of the page it touched, before and after. That looks like a
// snapshot but is cheap: items are never mutated, so the two arrays share every untouched item and only
// the ones a gesture actually changed allocate.
export function createAnnotationHistory({ limit = 40 } = {}) {
  const max = Math.max(1, Math.trunc(limit));
  let undoStack = [];
  let redoStack = [];

  return {
    push(entry) {
      if (!entry || !Number.isFinite(entry.pageNumber)) return null;
      if (!sameList(entry.before, entry.after)) {
        undoStack.push({ ...entry, at: Date.now() });
        if (undoStack.length > max) undoStack.splice(0, undoStack.length - max);
        redoStack = [];
      }
      return entry;
    },

    // A drag that commits on every frame would fill the stack with one hundred half-moves, so a gesture
    // that continues the last entry only rewrites where that entry ended up.
    amend(pageNumber, after, kind) {
      const last = undoStack[undoStack.length - 1];
      if (!last || last.pageNumber !== pageNumber || last.kind !== kind) return false;
      last.after = after;
      redoStack = [];
      return true;
    },

    canUndo() {
      return undoStack.length > 0;
    },
    canRedo() {
      return redoStack.length > 0;
    },
    undo() {
      const entry = undoStack.pop();
      if (!entry) return null;
      redoStack.push(entry);
      return entry;
    },
    redo() {
      const entry = redoStack.pop();
      if (!entry) return null;
      undoStack.push(entry);
      return entry;
    },
    depth() {
      return { undo: undoStack.length, redo: redoStack.length };
    },
    clear() {
      undoStack = [];
      redoStack = [];
    },
  };
}

function sameList(a, b) {
  const left = Array.isArray(a) ? a : [];
  const right = Array.isArray(b) ? b : [];
  if (left.length !== right.length) return false;
  return left.every((item, index) => item === right[index]);
}

export default createAnnotationHistory;
