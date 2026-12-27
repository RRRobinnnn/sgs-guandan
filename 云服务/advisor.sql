CREATE TABLE IF NOT EXISTS sgs_advisor_usage (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  minute_bucket INTEGER NOT NULL,
  minute_count INTEGER NOT NULL CHECK (minute_count BETWEEN 1 AND 4),
  day_bucket INTEGER NOT NULL,
  day_count INTEGER NOT NULL CHECK (day_count BETWEEN 1 AND 60)
);
