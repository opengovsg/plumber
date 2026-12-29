-- Editor events carry flow_id from v1.116.0, and every one does from 8 Dec 2026.
SELECT
    flow_id,
    min(timestamp) AS first_event_at,
    max(timestamp) AS last_event_at,
    -- IMPORTANT: argMax skips NULL values, so a tuple keeps the last event's own empty step.
    argMax(tuple(event, step_app_key, step_action_key), timestamp).1 AS last_event,
    argMax(tuple(event, step_app_key, step_action_key), timestamp).2 AS last_step_app_key,
    argMax(tuple(event, step_app_key, step_action_key), timestamp).3 AS last_step_action_key,
    countIf(event = 'flow_editor:add_step_clicked') AS add_step_clicks,
    countIf(event = 'flow_step_created') AS steps_created,
    countIf(event = 'flow_step_deleted') AS steps_deleted,
    countIf(event = 'flow_step_duplicated') AS steps_duplicated,
    countIf(event = '$rageclick') AS rage_clicks,
    countIf(event = '$exception') AS exceptions,
    countIf(event = 'flow_published') AS publish_clicks
FROM (
    SELECT
        toString(properties.flow_id) AS flow_id,
        timestamp,
        event,
        -- flow_step_created names its new step in app_key and action_key. It gets no step_* because that step is not the open one.
        if(event = 'flow_step_created', toString(properties.app_key), toString(properties.step_app_key)) AS step_app_key,
        if(event = 'flow_step_created', toString(properties.action_key), toString(properties.step_action_key)) AS step_action_key
    FROM events
    WHERE timestamp >= toDateTime('2026-12-08 00:00:00', 'Asia/Singapore')
        AND properties.$host = 'plumber.gov.sg'
        AND properties.flow_id IS NOT NULL
        -- flow_created fires on the pipe list before the editor opens, so it is not editor activity.
        AND (
            startsWith(event, 'flow_editor:')
            OR event IN (
                'flow_step_created',
                'flow_step_deleted',
                'flow_step_duplicated',
                'flow_published',
                'flow_unpublished',
                'ai_builder:editing_flow',
                '$rageclick',
                '$exception'
            )
        )
)
GROUP BY flow_id
