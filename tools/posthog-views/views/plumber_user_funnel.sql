WITH
    pipe_runs AS (
        SELECT
            flow_id,
            minIf(toNullable(toDate(day)), test_run) AS first_test_day,
            minIf(toNullable(toDate(day)), NOT test_run) AS first_real_day
        FROM plumber_execution_daily
        WHERE event = 'started'
        GROUP BY flow_id
    ),
    -- A real run needs a published pipe, so every date here is on or after the first publish. The earliest is closest.
    publish_days AS (
        SELECT flow_id, min(day) AS first_publish_day
        FROM (
            SELECT
                toString(properties.flow_id) AS flow_id,
                toDate(toTimeZone(timestamp, 'Asia/Singapore')) AS day
            FROM events
            WHERE event = 'flow_publish_succeeded' AND properties.environment = 'prod'
                -- The server events start on 17 Nov 2026, so the bound only saves a scan of older events.
                AND timestamp >= toDateTime('2026-11-01')
            UNION ALL
            SELECT flow_id, toDate(toTimeZone(published_at, 'Asia/Singapore')) AS day
            FROM plumber_flow_published_spell
            UNION ALL
            SELECT flow_id, first_real_day AS day
            FROM pipe_runs
            WHERE first_real_day IS NOT NULL
        )
        GROUP BY flow_id
    ),
    creator_stages AS (
        SELECT
            s.creator_user_id AS user_id,
            min(toDate(toTimeZone(s.created_at, 'Asia/Singapore'))) AS first_created_day,
            min(r.first_test_day) AS first_tested_day,
            min(p.first_publish_day) AS first_published_day,
            min(r.first_real_day) AS first_flowed_day
        FROM plumber_flow_stage AS s
        LEFT JOIN pipe_runs AS r ON r.flow_id = s.flow_id
        LEFT JOIN publish_days AS p ON p.flow_id = s.flow_id
        WHERE s.creator_user_id IS NOT NULL
        GROUP BY user_id
    ),
    -- Active and lapsed follow the owner at each day's export, as the plan's definitions say.
    owner_runs AS (
        SELECT
            owner_user_id AS user_id,
            min(toDate(day)) AS first_owned_real_day,
            max(toDate(day)) AS last_real_day
        FROM plumber_execution_daily
        WHERE event = 'started' AND NOT test_run AND owner_user_id IS NOT NULL
        GROUP BY user_id
    )
SELECT
    u.user_id AS user_id,
    u.agency AS agency,
    u.agency_name AS agency_name,
    u.agency_category AS agency_category,
    u.is_internal AS is_internal,
    toDate(toTimeZone(u.signup_at, 'Asia/Singapore')) AS signup_day,
    c.first_created_day AS first_created_day,
    c.first_tested_day AS first_tested_day,
    c.first_published_day AS first_published_day,
    c.first_flowed_day AS first_flowed_day,
    o.first_owned_real_day AS first_owned_real_day,
    o.last_real_day AS last_real_day,
    multiIf(
        o.last_real_day >= toStartOfQuarter(toDate(now('Asia/Singapore'))), 'active',
        o.last_real_day IS NOT NULL, 'lapsed',
        c.first_published_day IS NOT NULL, 'published_never_ran',
        c.first_created_day IS NOT NULL, 'created_not_published',
        'never_created'
    ) AS lifecycle_stage
FROM plumber_dim_user AS u
LEFT JOIN creator_stages AS c ON c.user_id = u.user_id
LEFT JOIN owner_runs AS o ON o.user_id = u.user_id
WHERE u.deleted_at IS NULL
