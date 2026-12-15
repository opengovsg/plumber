-- One row per time a pipe was live. Each unpublish event carries the publish it ended, so it is one whole spell.
-- Unpublish events start on 17 Nov 2026. Earlier spells are missing, except the one still live.
WITH
    unpublished AS (
        SELECT
            toString(properties.flow_id) AS flow_id,
            toDateTime(toString(properties.published_at)) AS published_at,
            timestamp AS ended_at
        FROM events
        WHERE event = 'flow_unpublish_succeeded'
            AND properties.environment = 'prod'
            AND properties.published_at IS NOT NULL
            -- The server events start on 17 Nov 2026, so the bound only saves a scan of older events.
            AND timestamp >= toDateTime('2026-11-01')
    ),
    last_unpublish AS (
        SELECT flow_id, max(ended_at) AS last_unpublished_at
        FROM unpublished
        GROUP BY flow_id
    )
SELECT
    flow_id,
    published_at,
    toNullable(ended_at) AS ended_at,
    'unpublished' AS ended_by
FROM unpublished
UNION ALL
-- Deleting a pipe leaves it published, so its deletion ends the spell.
SELECT
    s.flow_id AS flow_id,
    s.published_at AS published_at,
    s.deleted_at AS ended_at,
    if(s.deleted_at IS NULL, 'still_live', 'deleted') AS ended_by
FROM plumber_flow_stage AS s
LEFT JOIN last_unpublish AS u ON u.flow_id = s.flow_id
WHERE s.is_active
    AND s.published_at IS NOT NULL
    -- The daily snapshot can still show a publish the event stream has already ended. A later republish has a later published_at.
    AND (u.last_unpublished_at IS NULL OR u.last_unpublished_at < s.published_at)
