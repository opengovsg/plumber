-- One row per pipe, deleted pipes included, with the days it first published and ran.
WITH
    pipe_runs AS (
        SELECT
            flow_id,
            minIf(toNullable(toDate(day)), test_run) AS first_test_day,
            minIf(toNullable(toDate(day)), NOT test_run) AS first_real_day,
            maxIf(toNullable(toDate(day)), NOT test_run) AS last_real_day
        FROM plumber_execution_daily
        WHERE event = 'started'
        GROUP BY flow_id
    ),
    -- Same rule as plumber_user_funnel: a real run needs a published pipe, so the earliest date is closest.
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
    )
SELECT
    s.flow_id AS flow_id,
    s.creator_user_id AS creator_user_id,
    s.owner_user_id AS owner_user_id,
    coalesce(u.is_internal, false) AS creator_is_internal,
    s.creation_path AS creation_path,
    s.template_id AS template_id,
    s.created_by_ai AS created_by_ai,
    toDate(toTimeZone(s.created_at, 'Asia/Singapore')) AS created_day,
    toDate(toTimeZone(s.deleted_at, 'Asia/Singapore')) AS deleted_day,
    r.first_test_day AS first_test_day,
    p.first_publish_day AS first_publish_day,
    r.first_real_day AS first_real_day,
    r.last_real_day AS last_real_day,
    dateDiff('day', r.first_real_day, r.last_real_day) + 1 AS run_span_days
FROM plumber_flow_stage AS s
LEFT JOIN pipe_runs AS r ON r.flow_id = s.flow_id
LEFT JOIN publish_days AS p ON p.flow_id = s.flow_id
LEFT JOIN plumber_dim_user AS u ON u.user_id = s.creator_user_id
