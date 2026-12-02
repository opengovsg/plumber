-- One row per time a pipe was live. Each unpublish event carries the publish it ended, so it is one whole spell.
-- Unpublish events start on 17 Nov 2026. Earlier spells are missing, except the one still live.
SELECT
    toString(properties.flow_id) AS flow_id,
    toDateTime(toString(properties.published_at)) AS published_at,
    toNullable(timestamp) AS ended_at,
    'unpublished' AS ended_by
FROM events
WHERE event = 'flow_unpublish_succeeded'
    AND properties.environment = 'prod'
    AND properties.published_at IS NOT NULL
UNION ALL
-- Deleting a pipe leaves it published, so its deletion ends the spell.
SELECT
    flow_id,
    published_at,
    deleted_at AS ended_at,
    if(deleted_at IS NULL, 'still_live', 'deleted') AS ended_by
FROM plumber_flow_stage
WHERE is_active AND published_at IS NOT NULL
