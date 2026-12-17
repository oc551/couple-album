const { dateLabel, dateKey } = require('./format.js');

const TEXT_FIELDS = ['caption', 'note', 'place'];

function draftPatch(spread, draft) {
  const next = {};
  const changed = {};
  if (!spread || !draft) return { next: next, changed: changed };
  TEXT_FIELDS.forEach((key) => {
    if (draft[key] !== undefined) {
      next[key] = draft[key];
      changed[key] = draft[key];
    }
  });
  if (draft.takenAt !== undefined) {
    next.takenAt = draft.takenAt;
    next.dateText = dateLabel(draft.takenAt);
    next.dateValue = dateKey(draft.takenAt);
    changed.takenAt = next.takenAt;
    changed.dateText = next.dateText;
    changed.dateValue = next.dateValue;
  }
  return { next: next, changed: changed };
}

module.exports = { draftPatch, TEXT_FIELDS };
