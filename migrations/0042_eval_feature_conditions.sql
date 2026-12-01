-- Per-feature visible condition for the habitat eval set. When a reviewer
-- marks a feature present, they also pick its state from a short list kept
-- on the feature (plus an implicit 'unclear'). Features with an empty list
-- are presence-only. The vocabulary itself is set in 0043.
--
-- Adding or editing a condition list doesn't bump the feature's revision:
-- presence still means the same thing, so existing presence labels stay
-- valid. A photo goes back in the queue only when a 'present' label has no
-- condition, or one that's no longer in the list (see ITEM_LABELLED_SQL).

ALTER TABLE eval_features ADD COLUMN conditions TEXT NOT NULL DEFAULT '[]'; -- JSON [{id, label}]
ALTER TABLE eval_labels ADD COLUMN condition TEXT; -- a condition id or 'unclear'; NULL unless presence = 'present'
