-- One row per live pipe that never published or ran, with where in the editor its creator stopped.
WITH
    live_steps AS (
        SELECT flow_id, step_id, position, status, app_key, action_key
        FROM plumber_flow_step_current
        WHERE deleted_at IS NULL
    ),
    ever_published AS (
        SELECT toString(properties.flow_id) AS flow_id
        FROM events
        WHERE event IN ('flow_publish_succeeded', 'flow_unpublish_succeeded')
            AND properties.environment = 'prod'
            -- The server events start on 17 Nov 2026, so the bound only saves a scan of older events.
            AND timestamp >= toDateTime('2026-11-01')
        UNION ALL
        SELECT flow_id
        FROM plumber_execution_daily
        WHERE event = 'started' AND NOT test_run
    ),
    publish_events_start AS (
        SELECT min(timestamp) AS started_at
        FROM events
        WHERE event IN ('flow_publish_succeeded', 'flow_unpublish_succeeded')
            AND properties.environment = 'prod'
            AND timestamp >= toDateTime('2026-11-01')
    )
SELECT
    s.flow_id AS flow_id,
    s.creator_user_id AS creator_user_id,
    s.creation_path AS creation_path,
    s.created_by_ai AS created_by_ai,
    toDate(toTimeZone(s.created_at, 'Asia/Singapore')) AS created_day,
    -- IMPORTANT: unpublish clears published_at, so an older pipe published and unpublished before the events began also lands here. Filter this for confirmed drop-offs.
    s.created_at >= (SELECT started_at FROM publish_events_start) AS publish_history_complete,
    count(st.step_id) AS step_count,
    -- Positions start at 1, so null means every step is complete.
    nullIf(minIf(st.position, st.status = 'incomplete'), 0) AS first_incomplete_position,
    -- IMPORTANT: argMinIf skips NULL values, so a tuple keeps the first incomplete step's own empty app or action.
    argMinIf(tuple(st.app_key, st.action_key), st.position, st.status = 'incomplete').1 AS first_incomplete_app_key,
    argMinIf(tuple(st.app_key, st.action_key), st.position, st.status = 'incomplete').2 AS first_incomplete_action_key
FROM plumber_flow_stage AS s
LEFT JOIN live_steps AS st ON st.flow_id = s.flow_id
WHERE s.deleted_at IS NULL
    AND s.published_at IS NULL
    AND s.flow_id NOT IN (SELECT flow_id FROM ever_published)
GROUP BY s.flow_id, s.creator_user_id, s.creation_path, s.created_by_ai, created_day, publish_history_complete
