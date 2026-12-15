-- One row per live user who owns a pipe with a real run start, for a person-property source keyed by user_id.
-- IMPORTANT: a final export can move a day's runs to a pipe's new owner. Its source sets missing_row_behavior to remove, so a user who leaves this view loses these properties.
-- Run dates follow the owner, per the plan: a run counts for whoever owned the pipe at that day's export.
SELECT
    user_id,
    first_owned_real_day AS first_flowed_at,
    last_real_day AS last_flowed_at
FROM plumber_user_funnel
WHERE first_owned_real_day IS NOT NULL
