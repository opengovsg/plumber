-- One row per live user who owns a real run's step, for a person-property source keyed by user_id.
-- Separate from the run dates, because a run started before a transfer records its start under the old owner and its later steps under the new one.
-- IMPORTANT: its source sets missing_row_behavior to remove, so a user whose last owned step moves away loses the property.
SELECT
    s.owner_user_id AS user_id,
    arrayStringConcat(
        arraySort(groupUniqArray(concat(s.app_key, ':', s.action_key))),
        ','
    ) AS used_action_keys
FROM plumber_execution_step_daily AS s
INNER JOIN plumber_dim_user AS u ON u.user_id = s.owner_user_id
WHERE NOT s.test_run
    AND u.deleted_at IS NULL
    AND s.app_key IS NOT NULL AND s.app_key != ''
    AND s.action_key IS NOT NULL AND s.action_key != ''
GROUP BY s.owner_user_id
