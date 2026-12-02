-- One row per live user, for the PostHog warehouse person-property source keyed by user_id.
-- PostHog skips nulls rather than clearing a property, so every column here only moves forward or changes value.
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
    -- A removed mapping leaves agency null, which PostHog would skip and keep the old agency.
    coalesce(f.agency, 'unclassified') AS agency,
    f.agency_category AS agency_category,
    f.is_internal AS is_internal,
    formatDateTime(f.signup_day, '%Y-%m') AS signup_month,
    f.first_owned_real_day AS first_flowed_at,
    f.last_real_day AS last_flowed_at,
    f.first_owned_real_day IS NOT NULL AS activated,
    f.lifecycle_stage AS lifecycle_stage,
    nullIf(a.used_action_keys, '') AS used_action_keys
FROM plumber_user_funnel AS f
LEFT JOIN owner_actions AS a ON a.user_id = f.user_id
