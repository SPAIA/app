-- How many different kinds of each group an observer saw in one count: a
-- hoverfly and a fruit fly are two kinds of fly, whether or not either was
-- named. Asked on the post-count screen, starting from 1, or from the distinct
-- taxa named by voice. A group with sightings but no row wasn't asked about.
CREATE TABLE session_group_kinds (
  session_id     TEXT NOT NULL REFERENCES sessions(id),
  insect_type_id INTEGER REFERENCES insect_types(id),
  insect_name    TEXT NOT NULL,
  kinds          INTEGER NOT NULL CHECK (kinds >= 1),
  PRIMARY KEY (session_id, insect_name)
);
