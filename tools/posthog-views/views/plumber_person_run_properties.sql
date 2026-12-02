-- One row per live user who owns a pipe with a real run, for a second person-property source keyed by user_id.
-- IMPORTANT: a final export can move a day's runs to a pipe's new owner. Its source sets missing_row_behavior to remove, so a user who leaves this view loses these properties.
-- Run dates follow the owner, per the plan: a run counts for whoever owned the pipe at that day's export.
WITH
    owner_actions AS (
        SELECT
            owner_user_id AS user_id,
            arrayStringConcat(
                arraySort(groupUniqArray(concat(app_key, ':', action_key))),
                ','
            ) AS used_action_keys
        FROM plumber_execution_step_daily
        WHERE NOT test_run
            AND owner_user_id IS NOT NULL
            AND app_key IS NOT NULL AND app_key != ''
            AND action_key IS NOT NULL AND action_key != ''
        GROUP BY user_id
    )
SELECT
    f.user_id AS user_id,
    f.first_owned_real_day AS first_flowed_at,
    f.last_real_day AS last_flowed_at,
    -- Empty, not null, so a user whose last action keys move away still has them replaced.
    coalesce(a.used_action_keys, '') AS used_action_keys
FROM plumber_user_funnel AS f
LEFT JOIN owner_actions AS a ON a.user_id = f.user_id
WHERE f.first_owned_real_day IS NOT NULL
