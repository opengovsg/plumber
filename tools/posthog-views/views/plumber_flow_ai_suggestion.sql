-- A pipe's current list is its rows from its latest day file, which holds the whole list.
SELECT
    s.flow_id AS flow_id,
    s.position AS position,
    s.step_id AS step_id,
    s.app_key AS app_key,
    s.action_key AS action_key,
    s.ai_trace_id AS ai_trace_id,
    s.updated_at AS updated_at
FROM amazons3.plumber_prod_silver.flow_ai_suggestion AS s
INNER JOIN (
    SELECT flow_id, max(day) AS latest_day
    FROM amazons3.plumber_prod_silver.flow_ai_suggestion
    GROUP BY flow_id
) AS l ON l.flow_id = s.flow_id AND l.latest_day = s.day
